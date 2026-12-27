-- Many firms in one app: firm > projects > team members.
--
--   * Every record belongs to one firm, and so does every person.
--   * People only ever reach records of their own firm. That is one extra rule per table,
--     on top of the rules that were already there for roles and projects.
--   * The data that was here before becomes the first firm, under its old business name.
--   * New firms are made in the SQL editor with private.create_firm(), at the end.

-- ===================== firms =====================

create table public.firms (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  active boolean not null default true, -- false shuts everyone in the firm out
  created timestamptz not null default now(),
  updated timestamptz not null default now()
);

-- ===================== a firm on every record =====================

do $$
declare
  t text;
  first_firm uuid;
begin
  if exists (select 1 from public.users) or exists (select 1 from public.projects)
    or exists (select 1 from public.audit_log) then
    insert into public.firms (name) select business_name from public.settings
      returning id into first_firm;
  end if;

  foreach t in array array['users', 'projects', 'parties', 'sources', 'materials', 'workers',
    'transactions', 'change_requests', 'bills', 'attendance', 'stock_moves', 'audit_log'] loop
    -- Filling the column through its default leaves "updated" and the audit log alone.
    execute format('alter table public.%I add column firm uuid not null %s references public.firms (id) on delete restrict',
      t, case when first_firm is not null then format('default %L::uuid', first_firm) else '' end);
    execute format('alter table public.%I alter column firm drop default', t);
    -- Also the index for loading one firm's records in order of id.
    execute format('alter table public.%I add unique (firm, id)', t);
  end loop;
end $$;

-- Same as before, and also null when the whole firm is switched off.
create or replace function private.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select u.role
  from public.users u
  join public.firms f on f.id = u.firm
  join auth.sessions s on s.user_id = u.id
  where u.id = auth.uid() and u.active and f.active
    and s.id = (auth.jwt() ->> 'session_id')::uuid
$$;

-- The firm of the person asking, or null if they may not use the app.
create function private.my_firm() returns uuid
language sql stable security definer set search_path = '' as $$
  select u.firm from public.users u
  where u.id = auth.uid() and private.my_role() is not null
$$;
revoke execute on function private.my_firm from public;
grant execute on function private.my_firm to authenticated, service_role;

-- The app doesn't send the firm; it comes from the login.
do $$
declare t text;
begin
  foreach t in array array['projects', 'parties', 'sources', 'materials', 'workers',
    'transactions', 'change_requests', 'bills', 'attendance', 'stock_moves'] loop
    execute format('alter table public.%I alter column firm set default private.my_firm()', t);
  end loop;
end $$;

-- A record can only point to records of the same firm. These replace the links that
-- checked the id alone, and they hold for the server and the dashboard as well.
do $$
declare
  link text[];
begin
  foreach link slice 1 in array array[
    ['workers', 'project', 'projects', 'set null (project)'],
    ['transactions', 'project', 'projects', 'restrict'],
    ['transactions', 'party', 'parties', 'set null (party)'],
    ['transactions', 'source', 'sources', 'set null (source)'],
    ['transactions', 'created_by', 'users', 'restrict'],
    ['transactions', 'decided_by', 'users', 'restrict'],
    ['change_requests', 'transaction', 'transactions', 'cascade'],
    ['change_requests', 'requested_by', 'users', 'restrict'],
    ['change_requests', 'decided_by', 'users', 'restrict'],
    ['bills', 'party', 'parties', 'restrict'],
    ['bills', 'project', 'projects', 'restrict'],
    ['bills', 'created_by', 'users', 'restrict'],
    ['attendance', 'worker', 'workers', 'cascade'],
    ['attendance', 'marked_by', 'users', 'restrict'],
    ['stock_moves', 'material', 'materials', 'cascade'],
    ['stock_moves', 'project', 'projects', 'set null (project)'],
    ['stock_moves', 'created_by', 'users', 'restrict']
  ] loop
    execute format('alter table public.%I drop constraint %I, add constraint %I foreign key (firm, %I) references public.%I (firm, id) on delete %s',
      link[1], link[1] || '_' || link[2] || '_fkey', link[1] || '_' || link[2] || '_fkey',
      link[2], link[3], link[4]);
  end loop;
end $$;

-- ===================== permissions =====================

-- "restrictive" means: whatever the other policies allow, this has to be true as well.
do $$
declare t text;
begin
  foreach t in array array['users', 'projects', 'parties', 'sources', 'materials', 'workers',
    'transactions', 'change_requests', 'bills', 'attendance', 'stock_moves', 'audit_log'] loop
    execute format('create policy "own firm only" on public.%I as restrictive for all to authenticated using (firm = (select private.my_firm())) with check (firm = (select private.my_firm()))', t);
  end loop;
end $$;

alter table public.firms enable row level security;
revoke all on public.firms from anon, authenticated;
grant select on public.firms to authenticated;
grant update (name) on public.firms to authenticated; -- not "active"
grant all on public.firms to service_role;
create policy "read" on public.firms for select to authenticated
  using (id = (select private.my_firm()));
create policy "change" on public.firms for update to authenticated
  using (id = (select private.my_firm()) and (select private.is_admin()));

-- An approver can clean up unused photos, but only ones uploaded by their own firm.
-- People can only read users of their own firm, so that is what this looks up.
drop policy "see bill photos" on storage.objects;
create policy "see bill photos" on storage.objects for select to authenticated
  using (bucket_id = 'bills' and (
    exists (select 1 from public.transactions t where t.bill_photo = objects.name)
    or (not private.photo_in_use(objects.name)
      and exists (select 1 from public.users u
        where u.id::text = (storage.foldername(objects.name))[1]
          and (u.id = (select auth.uid()) or (select private.is_approver()))))));
drop policy "delete unused bill photos" on storage.objects;
create policy "delete unused bill photos" on storage.objects for delete to authenticated
  using (bucket_id = 'bills' and not private.photo_in_use(objects.name)
    and exists (select 1 from public.users u
      where u.id::text = (storage.foldername(objects.name))[1]
        and (u.id = (select auth.uid()) or (select private.is_approver()))));

-- ===================== checks before saving =====================

create function private.keep_firm() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is not null then new.firm := old.firm; end if;
  return new;
end $$;
revoke execute on function private.keep_firm from public;

do $$
declare t text;
begin
  foreach t in array array['users', 'projects', 'parties', 'sources', 'materials', 'workers',
    'transactions', 'change_requests', 'bills', 'attendance', 'stock_moves'] loop
    execute format('create trigger keep_firm before update on public.%I for each row execute function private.keep_firm()', t);
  end loop;
end $$;

create trigger touch before update on public.firms
  for each row execute function private.touch();

create or replace function private.check_members() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from unnest(new.members) m
    where not exists (select 1 from public.users u where u.id = m and u.firm = new.firm)
  ) then
    raise exception 'A project member doesn''t exist.';
  end if;
  return new;
end $$;

create or replace function private.audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  was jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  is_now jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
begin
  insert into public.audit_log (firm, "user", collection_name, record_id, action, before, after)
  values (
    (coalesce(is_now, was) ->> case tg_table_name when 'firms' then 'id' else 'firm' end)::uuid,
    -- The "team" function acts for an admin and names them in app.actor.
    coalesce(auth.uid(), nullif(current_setting('app.actor', true), '')::uuid),
    tg_table_name,
    coalesce(is_now, was) ->> 'id',
    case tg_op when 'INSERT' then 'create' when 'UPDATE' then 'update' else 'delete' end,
    was, is_now
  );
  return null;
end $$;
create trigger a_audit after insert or update on public.firms
  for each row execute function private.audit();

-- ===================== functions for the "team" function =====================
-- An admin can only add people to their own firm, and only change people in it.

create or replace function public.team_add(actor uuid, person uuid, new_name text, new_phone text, new_role text)
returns setof public.users
language plpgsql set search_path = '' as $$
begin
  perform set_config('app.actor', actor::text, true);
  return query insert into public.users (id, firm, name, phone, role)
    select person, a.firm, new_name, new_phone, new_role from public.users a where a.id = actor
    returning *;
end $$;

create function private.check_same_firm(actor uuid, person uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if not exists (select 1 from public.users a join public.users p on p.firm = a.firm
    where a.id = actor and p.id = person) then
    raise exception 'This person no longer exists.';
  end if;
end $$;
revoke execute on function private.check_same_firm from public;
grant execute on function private.check_same_firm to service_role;

create or replace function public.team_set_phone(actor uuid, person uuid, new_phone text)
returns void
language plpgsql set search_path = '' as $$
begin
  perform private.check_same_firm(actor, person);
  perform set_config('app.actor', actor::text, true);
  update public.users set phone = new_phone where id = person;
end $$;

create or replace function public.team_password_was_reset(actor uuid, person uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.check_same_firm(actor, person);
  insert into public.audit_log (firm, "user", collection_name, record_id, action, before, after)
  select u.firm, actor, 'users', u.id, 'update', to_jsonb(u), to_jsonb(u) || '{"password_changed": true}'
  from public.users u where u.id = person;
  delete from auth.sessions where user_id = person;
end $$;

-- ===================== making a firm =====================

-- Run in the SQL editor, after adding the admin's login under Authentication > Users.
-- Everyone else in the firm is added by that admin, in the app.
create function private.create_firm(firm_name text, admin_phone text, admin_name text) returns uuid
language plpgsql set search_path = '' as $$
declare
  login uuid;
  new_firm uuid;
begin
  select id into login from auth.users where email = admin_phone || '@cashbook.invalid';
  if login is null then
    raise exception 'First add a login with the email %@cashbook.invalid under Authentication > Users.', admin_phone;
  end if;
  if exists (select 1 from public.users where id = login) then
    raise exception 'This phone number already belongs to someone in a firm.';
  end if;
  insert into public.firms (name) values (firm_name) returning id into new_firm;
  insert into public.users (id, firm, name, phone, role)
    values (login, new_firm, admin_name, admin_phone, 'admin');
  return new_firm;
end $$;
revoke execute on function private.create_firm from public;

drop function private.make_first_admin;
drop table public.settings; -- the business name is now the firm's name

alter publication supabase_realtime add table public.firms;
