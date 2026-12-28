-- Super Admin: runs the app for all firms. Adds firms and their admins, renames firms and
-- switches them on or off.
--
--   * A Super Admin doesn't see a firm's projects, entries or money, only the firm's name,
--     its admins, and how many people and projects it has.
--   * It is separate from the roles inside a firm. The same login can be both, for example
--     for someone who runs the app and has their own firm.
--   * Super Admins are made in the SQL editor with private.make_super_admin(), at the end.

-- In the private schema, so the app can't read or change this list.
create table private.super_admins (
  id uuid primary key references auth.users (id) on delete cascade,
  created timestamptz not null default now()
);

create function private.is_super(person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.super_admins where id = person)
$$;

-- Whether the person asking is a Super Admin, and their session wasn't ended.
create function public.i_am_super_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_super(auth.uid()) and exists (
    select 1 from auth.sessions s
    where s.user_id = auth.uid() and s.id = (auth.jwt() ->> 'session_id')::uuid)
$$;

-- ===================== audit log =====================
-- Each firm's log names only its own people. "user" stays empty for a change made from
-- outside the firm: by a Super Admin or in the Supabase dashboard.

create function private.actor_in(firm_id uuid, actor uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select u.id from public.users u where u.id = actor and u.firm = firm_id
$$;

create or replace function private.audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  was jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  is_now jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  firm_id uuid := (coalesce(is_now, was) ->> case tg_table_name when 'firms' then 'id' else 'firm' end)::uuid;
begin
  insert into public.audit_log (firm, "user", collection_name, record_id, action, before, after)
  values (
    firm_id,
    -- The "team" function acts for someone and names them in app.actor.
    private.actor_in(firm_id, coalesce(auth.uid(), nullif(current_setting('app.actor', true), '')::uuid)),
    tg_table_name,
    coalesce(is_now, was) ->> 'id',
    case tg_op when 'INSERT' then 'create' when 'UPDATE' then 'update' else 'delete' end,
    was, is_now
  );
  return null;
end $$;

-- ===================== what a Super Admin can do from the app =====================

create function public.list_firms() returns table (
  id uuid, name text, active boolean, created timestamptz, people bigint, projects bigint, admins jsonb
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.i_am_super_admin() then
    raise exception 'Only a Super Admin can do that.';
  end if;
  return query
    select f.id, f.name, f.active, f.created,
      (select count(*) from public.users u where u.firm = f.id and u.active),
      (select count(*) from public.projects p where p.firm = f.id),
      (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'phone', u.phone) order by u.name), '[]')
        from public.users u where u.firm = f.id and u.role = 'admin' and u.active)
    from public.firms f order by lower(f.name), f.id;
end $$;

create function public.change_firm(firm_id uuid, new_name text, is_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.i_am_super_admin() then
    raise exception 'Only a Super Admin can do that.';
  end if;
  update public.firms set name = btrim(new_name), active = is_active where id = firm_id;
  if not found then raise exception 'This firm no longer exists.'; end if;
end $$;

-- ===================== functions for the "team" function =====================

create function public.team_add_firm(actor uuid, new_firm uuid, firm_name text, person uuid, admin_name text, admin_phone text)
returns void
language plpgsql set search_path = '' as $$
begin
  if not private.is_super(actor) then raise exception 'Only a Super Admin can do that.'; end if;
  perform set_config('app.actor', actor::text, true);
  insert into public.firms (id, name) values (new_firm, btrim(firm_name));
  insert into public.users (id, firm, name, phone, role)
    values (person, new_firm, admin_name, admin_phone, 'admin');
end $$;

-- Who may set someone's password or phone number: an admin of the same firm, or a Super
-- Admin if that person is a firm's admin. A Super Admin's own login can only be changed by
-- themselves; otherwise another admin in their firm could take over the whole app.
create function public.team_check(actor uuid, person uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if not exists (
    select 1 from public.users p where p.id = person and (
      exists (select 1 from public.users a where a.id = actor and a.firm = p.firm and a.role = 'admin' and a.active)
      or (private.is_super(actor) and p.role = 'admin'))
  ) then
    raise exception 'This person no longer exists.';
  end if;
  if person <> actor and private.is_super(person) then
    raise exception 'This person is a Super Admin, so only they can change their login.';
  end if;
end $$;

create or replace function public.team_set_phone(actor uuid, person uuid, new_phone text)
returns void
language plpgsql set search_path = '' as $$
begin
  perform public.team_check(actor, person);
  perform set_config('app.actor', actor::text, true);
  update public.users set phone = new_phone where id = person;
end $$;

create or replace function public.team_password_was_reset(actor uuid, person uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.team_check(actor, person);
  insert into public.audit_log (firm, "user", collection_name, record_id, action, before, after)
  select u.firm, private.actor_in(u.firm, actor), 'users', u.id, 'update',
    to_jsonb(u), to_jsonb(u) || '{"password_changed": true}'
  from public.users u where u.id = person;
  delete from auth.sessions where user_id = person;
end $$;

drop function private.check_same_firm;

-- ===================== making a Super Admin =====================

-- Run in the SQL editor. The login must exist: either someone already in the app, or one
-- added under Authentication > Users with the email <phone>@cashbook.invalid.
create function private.make_super_admin(login_phone text) returns void
language plpgsql set search_path = '' as $$
declare login uuid;
begin
  select id into login from auth.users where email = login_phone || '@cashbook.invalid';
  if login is null then
    raise exception 'First add a login with the email %@cashbook.invalid under Authentication > Users.', login_phone;
  end if;
  insert into private.super_admins (id) values (login) on conflict do nothing;
end $$;

revoke execute on function private.is_super, private.actor_in, private.make_super_admin from public;
grant execute on function private.is_super to service_role;
revoke execute on function public.i_am_super_admin, public.list_firms, public.change_firm,
  public.team_add_firm, public.team_check from public, anon, authenticated;
grant execute on function public.i_am_super_admin, public.list_firms, public.change_firm to authenticated;
grant execute on function public.team_add_firm, public.team_check to service_role;
