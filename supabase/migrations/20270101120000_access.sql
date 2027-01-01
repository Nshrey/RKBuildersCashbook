-- What each person may see, and what they may do without approval.
--
--   * hidden: the sections switched off for this person. The server doesn't send the
--     records behind them, so this is more than hiding a menu item.
--   * own_limit_paise: their own entries up to this amount don't need approval.
--   * approve_limit_paise: they can approve, change and delete other people's entries up
--     to this amount, in the projects they can see.
--     0 = none, empty = any amount.
--   * The admin always sees and may do everything in the firm.

alter table public.users
  add column hidden text[] not null default '{}' check (hidden <@ array['overview', 'payments',
    'reports', 'vendors', 'labour', 'materials', 'sources', 'team', 'tools']),
  add column own_limit_paise bigint default 0 check (own_limit_paise >= 0),
  add column approve_limit_paise bigint default 0 check (approve_limit_paise >= 0);

-- People who are already here keep exactly what they could see and do before.
alter table public.users disable trigger a_audit;
update public.users set own_limit_paise = null, approve_limit_paise = null
where role in ('admin', 'accountant');
alter table public.users enable trigger a_audit;

-- A new person, or one whose role changes, starts with what is usual for the role. New
-- staff don't see project totals, other people's entries or reports until it's switched on.
create function private.role_defaults() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.role = old.role then return new; end if;
  new.hidden := case new.role when 'staff' then array['overview', 'reports'] else '{}' end;
  new.own_limit_paise := case when new.role in ('admin', 'accountant') then null else 0 end;
  new.approve_limit_paise := new.own_limit_paise;
  return new;
end $$;
revoke execute on function private.role_defaults from public;
create trigger role_defaults before insert or update of role on public.users
  for each row execute function private.role_defaults();

-- People can change their own record (their name), so this has to guard the new columns too.
create or replace function private.guard_user() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is null then return new; end if;
  if new.phone <> old.phone then
    -- The phone number is also the login, so the "team" function changes both together.
    raise exception 'A phone number can''t be changed here.';
  end if;
  if not private.is_admin() and (new.role, new.active, new.hidden, new.own_limit_paise, new.approve_limit_paise)
    is distinct from (old.role, old.active, old.hidden, old.own_limit_paise, old.approve_limit_paise) then
    raise exception 'Only the admin can change a role, access or limits, or deactivate someone.';
  end if;
  return new;
end $$;

-- ===================== who is asking =====================

create function private.can_see(section text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select u.role = 'admin' or section <> all (u.hidden) from public.users u
    where u.id = auth.uid() and private.my_role() is not null), false)
$$;

-- In paise; 0 for someone who may not use the app, the highest number for no limit.
create function private.own_limit() returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce((select case when u.role = 'admin' then 9223372036854775807
      else coalesce(u.own_limit_paise, 9223372036854775807) end
    from public.users u where u.id = auth.uid() and private.my_role() is not null), 0)
$$;
create function private.approve_limit() returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce((select case when u.role = 'admin' then 9223372036854775807
      else coalesce(u.approve_limit_paise, 9223372036854775807) end
    from public.users u where u.id = auth.uid() and private.my_role() is not null), 0)
$$;

-- Nobody can approve what they can't see, so approvers see every entry in their projects.
create function private.sees_all_entries() returns boolean
language sql stable set search_path = '' as $$
  select private.can_see('overview') or private.approve_limit() > 0
$$;

-- A change request counts at the higher of the old and the new amount. Someone's own
-- request, or a request about their own entry, falls under the limit for their own entries.
create function private.may_decide_request(entry_id uuid, asked_by uuid, proposed jsonb) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.transactions t
    where t.id = entry_id and t.firm = private.my_firm()
      and greatest(t.amount_paise, coalesce((proposed ->> 'amount_paise')::bigint, 0))
        <= case when auth.uid() in (asked_by, t.created_by) then private.own_limit() else private.approve_limit() end
      and (private.is_approver() or (
        t.project in (select private.my_projects())
        and coalesce((proposed ->> 'project')::uuid, t.project) in (select private.my_projects()))))
$$;

revoke execute on function private.can_see, private.own_limit, private.approve_limit,
  private.sees_all_entries, private.may_decide_request from public;
grant execute on function private.can_see, private.own_limit, private.approve_limit,
  private.sees_all_entries, private.may_decide_request to authenticated;

-- ===================== entries =====================

drop policy "read" on public.transactions;
drop policy "add" on public.transactions;
drop policy "change" on public.transactions;
drop policy "delete" on public.transactions;

create policy "read" on public.transactions for select to authenticated
  using (((select private.is_approver()) or project in (select private.my_projects()))
    and ((select private.sees_all_entries()) or created_by = (select auth.uid())));
create policy "add" on public.transactions for insert to authenticated
  with check (created_by = (select auth.uid())
    and ((select private.is_approver()) or project in (select private.my_projects()))
    and (status = 'pending' or amount_paise <= (select private.own_limit())));
-- "using" looks at the entry as it was and "with check" at the entry as it will be.
-- Everyone else asks for a change through change_requests.
create policy "change" on public.transactions for update to authenticated
  using (((select private.is_approver()) or project in (select private.my_projects()))
    and amount_paise <= case when created_by = (select auth.uid())
      then (select private.own_limit()) else (select private.approve_limit()) end)
  with check (((select private.is_approver()) or project in (select private.my_projects()))
    and amount_paise <= case when created_by = (select auth.uid())
      then (select private.own_limit()) else (select private.approve_limit()) end);
create policy "delete" on public.transactions for delete to authenticated
  using (((select private.is_approver()) or project in (select private.my_projects()))
    and amount_paise <= case when created_by = (select auth.uid())
      then (select private.own_limit()) else (select private.approve_limit()) end);

-- ===================== change requests =====================

drop policy "read" on public.change_requests;
drop policy "change" on public.change_requests;
create policy "read" on public.change_requests for select to authenticated
  using ((requested_by = (select auth.uid()) and (select private.is_active()))
    or ((select private.approve_limit()) > 0
      and exists (select 1 from public.transactions t where t.id = transaction)));
create policy "change" on public.change_requests for update to authenticated
  using (private.may_decide_request(transaction, requested_by, proposed));

-- ===================== sections =====================
-- On top of the rules for roles and projects. The remaining sections (payments, reports,
-- team, tools) only show records the person can already see elsewhere, so the app hides them.

do $$
declare link text[];
begin
  foreach link slice 1 in array array[
    ['parties', 'vendors'], ['bills', 'vendors'],
    ['workers', 'labour'], ['attendance', 'labour'],
    ['materials', 'materials'], ['stock_moves', 'materials'],
    ['sources', 'sources']
  ] loop
    execute format('create policy "section" on public.%I as restrictive for all to authenticated using ((select private.can_see(%L))) with check ((select private.can_see(%L)))',
      link[1], link[2], link[2]);
  end loop;
end $$;
