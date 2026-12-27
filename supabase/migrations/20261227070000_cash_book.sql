-- RK Builders Cash Book: tables, permissions and approval rules.
--
--   * Money is whole paise in *_paise columns (Rs 1,250.50 = 125050).
--   * Manager and staff entries are saved as "pending" and need approval.
--   * Admin and Accountant can edit approved entries directly; the audit log records it.
--   * The browser talks to these tables directly, so every rule has to be enforced here.
--     Hiding a button in the app is not a permission.

-- ===================== tables =====================

-- One row per person. The login itself is in auth.users, with the same id.
create table public.users (
  id uuid primary key references auth.users (id) on delete restrict,
  phone text not null unique check (phone ~ '^[0-9]{10,12}$'),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  role text not null check (role in ('admin', 'accountant', 'manager', 'staff')),
  active boolean not null default true,
  created timestamptz not null default now(),
  updated timestamptz not null default now()
);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  kind text not null default 'site' check (kind in ('site', 'other')),
  status text not null default 'active' check (status in ('active', 'closed')),
  members uuid[] not null default '{}', -- ids from public.users
  created timestamptz not null default now(),
  updated timestamptz not null default now()
);

create table public.parties (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  type text not null check (type in ('Contractor', 'Supplier', 'Other')),
  phone text not null default '' check (char_length(phone) <= 20),
  created timestamptz not null default now(),
  updated timestamptz not null default now()
);

create table public.sources (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  created timestamptz not null default now(),
  updated timestamptz not null default now()
);

create table public.materials (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  unit text not null check (char_length(btrim(unit)) between 1 and 30),
  created timestamptz not null default now(),
  updated timestamptz not null default now()
);

create table public.workers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  daily_wage_paise bigint not null check (daily_wage_paise > 0),
  project uuid references public.projects (id) on delete set null,
  active boolean not null default true,
  created timestamptz not null default now(),
  updated timestamptz not null default now()
);

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  project uuid not null references public.projects (id) on delete restrict,
  type text not null check (type in ('in', 'out')),
  amount_paise bigint not null check (amount_paise > 0),
  date date not null,
  time text not null default '' check (time ~ '^(([01][0-9]|2[0-3]):[0-5][0-9])?$'),
  note text not null default '' check (char_length(note) <= 500),
  category text not null default '' check (char_length(category) <= 120),
  mode text not null default '' check (mode in ('', 'Cash', 'UPI', 'Bank', 'Cheque')),
  party uuid references public.parties (id) on delete set null,
  source uuid references public.sources (id) on delete set null,
  bill_photo text unique, -- file path in the private "bills" bucket
  status text not null check (status in ('pending', 'approved', 'rejected')),
  created_by uuid not null references public.users (id) on delete restrict,
  decided_by uuid references public.users (id) on delete restrict,
  decided_at timestamptz,
  created timestamptz not null default now(),
  updated timestamptz not null default now()
);
create index on public.transactions (project, date);
create index on public.transactions (party);
create index on public.transactions (source);

create table public.change_requests (
  id uuid primary key default gen_random_uuid(),
  transaction uuid not null references public.transactions (id) on delete cascade,
  action text not null check (action in ('edit', 'delete')),
  proposed jsonb,
  requested_by uuid not null references public.users (id) on delete restrict,
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  decided_by uuid references public.users (id) on delete restrict,
  decided_at timestamptz,
  created timestamptz not null default now(),
  updated timestamptz not null default now()
);
create index on public.change_requests (transaction);

create table public.bills (
  id uuid primary key default gen_random_uuid(),
  party uuid not null references public.parties (id) on delete restrict,
  project uuid not null references public.projects (id) on delete restrict,
  amount_paise bigint not null check (amount_paise > 0),
  note text not null default '' check (char_length(note) <= 500),
  date date not null,
  created_by uuid not null references public.users (id) on delete restrict,
  created timestamptz not null default now(),
  updated timestamptz not null default now()
);
create index on public.bills (party);
create index on public.bills (project);

create table public.attendance (
  id uuid primary key default gen_random_uuid(),
  worker uuid not null references public.workers (id) on delete cascade,
  date date not null,
  mark text not null check (mark in ('P', 'A', 'H', 'OT')),
  marked_by uuid not null references public.users (id) on delete restrict,
  created timestamptz not null default now(),
  updated timestamptz not null default now(),
  unique (worker, date)
);

create table public.stock_moves (
  id uuid primary key default gen_random_uuid(),
  material uuid not null references public.materials (id) on delete cascade,
  project uuid references public.projects (id) on delete set null,
  kind text not null check (kind in ('in', 'out')),
  qty numeric(14, 3) not null check (qty > 0),
  note text not null default '' check (char_length(note) <= 500),
  date date not null,
  created_by uuid not null references public.users (id) on delete restrict,
  created timestamptz not null default now(),
  updated timestamptz not null default now()
);
create index on public.stock_moves (material);
create index on public.stock_moves (project);

create table public.settings (
  id integer primary key default 1 check (id = 1), -- one row only
  business_name text not null check (char_length(btrim(business_name)) between 1 and 120),
  currency text not null default 'INR' check (char_length(currency) = 3),
  created timestamptz not null default now(),
  updated timestamptz not null default now()
);
insert into public.settings (business_name) values ('RK Builders');

-- Written only by triggers. "user" is empty for changes made in the Supabase dashboard.
create table public.audit_log (
  id bigint generated always as identity primary key,
  "user" uuid references public.users (id) on delete restrict,
  collection_name text not null,
  record_id text not null,
  action text not null check (action in ('create', 'update', 'delete')),
  before jsonb,
  after jsonb,
  created timestamptz not null default now()
);
create index on public.audit_log (collection_name, record_id);

-- ===================== who is asking =====================
-- These functions are in a schema the API doesn't expose. "security definer" lets them
-- read the tables without going through the policies that call them.

create schema private;
grant usage on schema private to authenticated, service_role;

-- The role of the person asking, or null if they are deactivated or their session was
-- ended (for example because the admin set a new password).
create function private.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select u.role
  from public.users u
  join auth.sessions s on s.user_id = u.id
  where u.id = auth.uid() and u.active
    and s.id = (auth.jwt() ->> 'session_id')::uuid
$$;

create function private.is_active() returns boolean
language sql stable set search_path = '' as $$
  select private.my_role() is not null
$$;

create function private.is_admin() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(private.my_role() = 'admin', false)
$$;

create function private.is_approver() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(private.my_role() in ('admin', 'accountant'), false)
$$;

create function private.is_manager_up() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(private.my_role() in ('admin', 'accountant', 'manager'), false)
$$;

-- The projects this person was put on. Admin and Accountant see every project anyway.
create function private.my_projects() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select p.id from public.projects p
  where auth.uid() = any (p.members) and private.my_role() is not null
$$;

-- ===================== permissions =====================

revoke all on all tables in schema public from anon, authenticated;
grant select on all tables in schema public to authenticated;
grant insert, update, delete on
  public.projects, public.parties, public.sources, public.materials, public.workers,
  public.transactions, public.change_requests, public.bills, public.attendance,
  public.stock_moves
  to authenticated;
grant update on public.users, public.settings to authenticated;
grant all on all tables in schema public to service_role;

alter table public.users enable row level security;
alter table public.projects enable row level security;
alter table public.parties enable row level security;
alter table public.sources enable row level security;
alter table public.materials enable row level security;
alter table public.workers enable row level security;
alter table public.transactions enable row level security;
alter table public.change_requests enable row level security;
alter table public.bills enable row level security;
alter table public.attendance enable row level security;
alter table public.stock_moves enable row level security;
alter table public.settings enable row level security;
alter table public.audit_log enable row level security;

-- "(select f())" makes Postgres call the function once per query instead of once per row.

-- People are added by the "team" Edge Function and never deleted, only deactivated, so
-- that history keeps their name. guard_user() below limits what each person can change.
create policy "read" on public.users for select to authenticated
  using ((select private.is_active()));
create policy "change" on public.users for update to authenticated
  using ((select private.is_admin()) or (id = (select auth.uid()) and (select private.is_active())));

create policy "read" on public.projects for select to authenticated
  using ((select private.is_approver())
    or ((select auth.uid()) = any (members) and (select private.is_active())));
-- A manager has to be on the projects they create, or they couldn't see them.
create policy "add" on public.projects for insert to authenticated
  with check ((select private.is_approver())
    or ((select private.is_manager_up()) and (select auth.uid()) = any (members)));
create policy "change" on public.projects for update to authenticated
  using ((select private.is_admin()));
create policy "delete" on public.projects for delete to authenticated
  using ((select private.is_admin()));

do $$
declare t text;
begin
  foreach t in array array['parties', 'sources', 'materials', 'workers'] loop
    execute format('create policy "read" on public.%I for select to authenticated using ((select private.is_active()))', t);
    execute format('create policy "add" on public.%I for insert to authenticated with check ((select private.is_manager_up()))', t);
    execute format('create policy "change" on public.%I for update to authenticated using ((select private.is_manager_up()))', t);
    execute format('create policy "delete" on public.%I for delete to authenticated using ((select private.is_admin()))', t);
  end loop;
end $$;

create policy "read" on public.transactions for select to authenticated
  using ((select private.is_approver()) or project in (select private.my_projects()));
create policy "add" on public.transactions for insert to authenticated
  with check (created_by = (select auth.uid())
    and ((select private.is_approver())
      or (status = 'pending' and project in (select private.my_projects()))));
-- Everyone else asks for a change through change_requests.
create policy "change" on public.transactions for update to authenticated
  using ((select private.is_approver()));
create policy "delete" on public.transactions for delete to authenticated
  using ((select private.is_approver()));

create policy "read" on public.change_requests for select to authenticated
  using ((select private.is_approver())
    or (requested_by = (select auth.uid()) and (select private.is_active())));
create policy "add" on public.change_requests for insert to authenticated
  with check (requested_by = (select auth.uid()) and status = 'pending'
    -- This only finds entries the person is allowed to see.
    and exists (select 1 from public.transactions t where t.id = transaction));
create policy "change" on public.change_requests for update to authenticated
  using ((select private.is_approver()));
create policy "delete" on public.change_requests for delete to authenticated
  using ((select private.is_admin()));

create policy "read" on public.bills for select to authenticated
  using ((select private.is_approver()) or project in (select private.my_projects()));
create policy "add" on public.bills for insert to authenticated
  with check (created_by = (select auth.uid()) and (select private.is_manager_up())
    and ((select private.is_approver()) or project in (select private.my_projects())));
create policy "change" on public.bills for update to authenticated
  using ((select private.is_approver()));
create policy "delete" on public.bills for delete to authenticated
  using ((select private.is_admin()));

create policy "read" on public.attendance for select to authenticated
  using ((select private.is_active()));
create policy "add" on public.attendance for insert to authenticated
  with check (marked_by = (select auth.uid()) and (select private.is_manager_up()));
create policy "change" on public.attendance for update to authenticated
  using ((select private.is_manager_up()))
  with check (marked_by = (select auth.uid()));
create policy "delete" on public.attendance for delete to authenticated
  using ((select private.is_manager_up()));

create policy "read" on public.stock_moves for select to authenticated
  using ((select private.is_approver())
    or (project is null and (select private.is_active()))
    or project in (select private.my_projects()));
create policy "add" on public.stock_moves for insert to authenticated
  with check (created_by = (select auth.uid()) and (select private.is_manager_up())
    and ((select private.is_approver()) or project is null
      or project in (select private.my_projects())));
create policy "change" on public.stock_moves for update to authenticated
  using ((select private.is_approver()));
create policy "delete" on public.stock_moves for delete to authenticated
  using ((select private.is_admin()));

create policy "read" on public.settings for select to authenticated
  using ((select private.is_active()));
create policy "change" on public.settings for update to authenticated
  using ((select private.is_admin()));

create policy "read" on public.audit_log for select to authenticated
  using ((select private.is_admin()));

-- ===================== checks before saving =====================
-- auth.uid() is empty for the dashboard, the import script and the Edge Function. Those
-- keep the values they send, so old approvals can be imported as they were.

-- "created" and who made a record never change, and "updated" is always the real time.
create function private.touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated := now();
  if auth.uid() is not null then
    new.id := old.id;
    new.created := old.created;
  end if;
  return new;
end $$;

create function private.keep_creator() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is not null then new.created_by := old.created_by; end if;
  return new;
end $$;

create function private.guard_user() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is null then return new; end if;
  if new.phone <> old.phone then
    -- The phone number is also the login, so the "team" function changes both together.
    raise exception 'A phone number can''t be changed here.';
  end if;
  if not private.is_admin() and (new.role <> old.role or new.active <> old.active) then
    raise exception 'Only the admin can change a role or deactivate someone.';
  end if;
  return new;
end $$;

create function private.check_members() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from unnest(new.members) m
    where not exists (select 1 from public.users u where u.id = m)
  ) then
    raise exception 'A project member doesn''t exist.';
  end if;
  return new;
end $$;

-- Fills in decided_by and decided_at from the login, ignoring what the app sent.
create function private.stamp_decision() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'UPDATE' and new.status = old.status then
    new.decided_by := old.decided_by;
    new.decided_at := old.decided_at;
  elsif new.status = 'pending' then
    new.decided_by := null;
    new.decided_at := null;
  else
    new.decided_by := auth.uid();
    new.decided_at := now();
  end if;
  return new;
end $$;

-- People can only attach photos they uploaded themselves.
create function private.check_photo() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is not null and new.bill_photo is not null
    and (tg_op = 'INSERT' or new.bill_photo is distinct from old.bill_photo)
    and new.bill_photo not like auth.uid() || '/%' then
    raise exception 'That bill photo can''t be used.';
  end if;
  return new;
end $$;

-- Only the decision can be changed on a request, and only once.
create function private.check_decision() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is null then return new; end if;
  if old.status <> 'pending' then
    raise exception 'This change request has already been decided.';
  end if;
  new.transaction := old.transaction;
  new.action := old.action;
  new.proposed := old.proposed;
  new.requested_by := old.requested_by;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['users', 'projects', 'parties', 'sources', 'materials', 'workers',
    'transactions', 'change_requests', 'bills', 'attendance', 'stock_moves', 'settings'] loop
    execute format('create trigger touch before update on public.%I for each row execute function private.touch()', t);
  end loop;
  foreach t in array array['transactions', 'bills', 'stock_moves'] loop
    execute format('create trigger keep_creator before update on public.%I for each row execute function private.keep_creator()', t);
  end loop;
end $$;
create trigger guard_user before update on public.users
  for each row execute function private.guard_user();
create trigger check_members before insert or update of members on public.projects
  for each row execute function private.check_members();
create trigger stamp_decision before insert or update on public.transactions
  for each row execute function private.stamp_decision();
create trigger stamp_decision before insert or update on public.change_requests
  for each row execute function private.stamp_decision();
create trigger check_photo before insert or update of bill_photo on public.transactions
  for each row execute function private.check_photo();
create trigger check_decision before update on public.change_requests
  for each row execute function private.check_decision();

-- ===================== audit log =====================
-- Triggers run in the same database transaction as the change, so either both are saved
-- or neither is. This also covers changes the database makes itself, such as deleting
-- the stock movements of a deleted material.

create function private.audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  was jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  is_now jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
begin
  insert into public.audit_log ("user", collection_name, record_id, action, before, after)
  values (
    -- The "team" function acts for an admin and names them in app.actor.
    coalesce(auth.uid(), nullif(current_setting('app.actor', true), '')::uuid),
    tg_table_name,
    coalesce(is_now, was) ->> 'id',
    case tg_op when 'INSERT' then 'create' when 'UPDATE' then 'update' else 'delete' end,
    was, is_now
  );
  return null;
end $$;

-- "after" triggers run in alphabetical order, so the audit row comes before its effects.
do $$
declare t text;
begin
  foreach t in array array['users', 'projects', 'parties', 'sources', 'materials', 'workers',
    'transactions', 'change_requests', 'bills', 'attendance', 'stock_moves', 'settings'] loop
    execute format('create trigger a_audit after insert or update or delete on public.%I for each row execute function private.audit()', t);
  end loop;
end $$;

-- ===================== change requests =====================

-- Fills a requested edit into its entry and saves it.
create function private.apply_edit(entry_id uuid, proposed jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  entry public.transactions;
  not_allowed text;
begin
  if proposed is null or jsonb_typeof(proposed) <> 'object' or proposed = '{}' then
    raise exception 'The change request doesn''t say what to change.';
  end if;
  select string_agg(k, ', ') into not_allowed from jsonb_object_keys(proposed) k
  where k not in ('project', 'type', 'amount_paise', 'date', 'time', 'note', 'category',
    'mode', 'party', 'source');
  if not_allowed is not null then
    raise exception 'A change request can''t change: %.', not_allowed;
  end if;
  select * into entry from public.transactions where id = entry_id for update;
  if not found then raise exception 'This entry no longer exists.'; end if;
  begin
    entry := jsonb_populate_record(entry, proposed);
    update public.transactions set
      project = entry.project, type = entry.type, amount_paise = entry.amount_paise,
      date = entry.date, time = entry.time, note = entry.note, category = entry.category,
      mode = entry.mode, party = entry.party, source = entry.source
    where id = entry_id;
  exception when data_exception or integrity_constraint_violation then
    raise exception 'The requested change can''t be saved: %', sqlerrm;
  end;
end $$;

-- Refuses an edit that could never be saved while the person asking can still fix it:
-- makes the edit, then undoes it.
create function private.check_new_request() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.action = 'edit' then
    begin
      perform private.apply_edit(new.transaction, new.proposed);
      raise exception using errcode = 'CB000', message = 'undo';
    exception when sqlstate 'CB000' then null;
    end;
  end if;
  return null;
end $$;

create function private.apply_request() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.action = 'delete' then
    -- This also removes the request itself; the audit log keeps both.
    delete from public.transactions where id = new.transaction;
  else
    perform private.apply_edit(new.transaction, new.proposed);
  end if;
  return null;
end $$;

create trigger check_new_request after insert on public.change_requests
  for each row when (new.status = 'pending')
  execute function private.check_new_request();
create trigger apply_request after update on public.change_requests
  for each row when (old.status = 'pending' and new.status = 'approved')
  execute function private.apply_request();

-- ===================== stock can't go below zero =====================
-- Stock is counted per material across all sites.

create function private.guard_stock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  m record;
  change numeric;
  stock numeric;
begin
  -- Locking the material makes people who use the last stock at the same moment take
  -- turns. A material that is itself being deleted is no longer found here.
  for m in
    select id, name, unit from public.materials
    where id in (case when tg_op <> 'INSERT' then old.material end,
                 case when tg_op <> 'DELETE' then new.material end)
    order by id for no key update
  loop
    change := 0;
    if tg_op <> 'DELETE' and new.material = m.id then
      change := change + case new.kind when 'in' then new.qty else -new.qty end;
    end if;
    if tg_op <> 'INSERT' and old.material = m.id then
      change := change - case old.kind when 'in' then old.qty else -old.qty end;
    end if;
    select coalesce(sum(case kind when 'in' then qty else -qty end), 0) into stock
    from public.stock_moves where material = m.id;
    -- Adding stock stays possible even if a material is already below zero.
    if stock < 0 and change < 0 then
      raise exception 'Not enough stock: only % % of % available.',
        trim_scale(stock - change), m.unit, m.name;
    end if;
  end loop;
  return null;
end $$;

create trigger guard_stock after insert or update or delete on public.stock_moves
  for each row execute function private.guard_stock();

-- ===================== functions the app calls =====================

-- Adds and removes members in one step, so two people editing a team at the same time
-- don't undo each other. The projects policy decides who may do it.
create function public.change_project_members(project_id uuid, add_ids uuid[], remove_ids uuid[])
returns setof public.projects
language sql set search_path = '' as $$
  update public.projects p
  set members = array(
    select distinct m from unnest(p.members || add_ids) m where m <> all (remove_ids)
  )
  where p.id = project_id
  returning p.*
$$;

-- Tells the "team" function whether the person calling it is an active admin.
create function public.i_am_admin() returns boolean
language sql stable set search_path = '' as $$
  select private.is_admin()
$$;

-- The next three are only for the "team" function. They record the admin it acts for.
create function public.team_add(actor uuid, person uuid, new_name text, new_phone text, new_role text)
returns setof public.users
language plpgsql set search_path = '' as $$
begin
  perform set_config('app.actor', actor::text, true);
  return query insert into public.users (id, name, phone, role)
    values (person, new_name, new_phone, new_role) returning *;
end $$;

create function public.team_set_phone(actor uuid, person uuid, new_phone text)
returns void
language plpgsql set search_path = '' as $$
begin
  perform set_config('app.actor', actor::text, true);
  update public.users set phone = new_phone where id = person;
end $$;

-- After an admin sets a new password: log it, and end the person's open sessions.
create function public.team_password_was_reset(actor uuid, person uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_log ("user", collection_name, record_id, action, before, after)
  select actor, 'users', u.id, 'update', to_jsonb(u), to_jsonb(u) || '{"password_changed": true}'
  from public.users u where u.id = person;
  delete from auth.sessions where user_id = person;
end $$;

-- Makes the first admin. Run it once in the SQL editor, after adding the login there.
create function private.make_first_admin(new_phone text, new_name text) returns void
language plpgsql set search_path = '' as $$
declare login uuid;
begin
  if exists (select 1 from public.users) then
    raise exception 'There are already people in the app. Add more from the Team screen.';
  end if;
  select id into login from auth.users where email = new_phone || '@cashbook.invalid';
  if login is null then
    raise exception 'First add a login with the email %@cashbook.invalid under Authentication > Users.', new_phone;
  end if;
  insert into public.users (id, name, phone, role) values (login, new_name, new_phone, 'admin');
end $$;

-- Functions can be called by everyone unless that is taken away.
revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema private from public;
grant execute on function public.change_project_members, public.i_am_admin to authenticated;
grant execute on function public.team_add, public.team_set_phone, public.team_password_was_reset
  to service_role;
grant execute on function private.my_role, private.is_active, private.is_admin,
  private.is_approver, private.is_manager_up, private.my_projects to authenticated;

-- ===================== bill photos =====================
-- Private files at <uploader's id>/<random name>. The app uploads a photo first, then
-- saves the entry with its path.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bills', 'bills', false, 3 * 1024 * 1024, array['image/jpeg', 'image/png', 'image/webp']);

create function private.photo_in_use(path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.transactions where bill_photo = path)
$$;
revoke execute on function private.photo_in_use from public;
grant execute on function private.photo_in_use to authenticated;

create policy "add own bill photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'bills' and (select private.is_active())
    and (storage.foldername(name))[1] = (select auth.uid())::text);
-- A photo can be seen by whoever can see its entry. Unused ones can be cleaned up by
-- their owner or an approver, which needs read access too.
create policy "see bill photos" on storage.objects for select to authenticated
  using (bucket_id = 'bills' and (
    exists (select 1 from public.transactions t where t.bill_photo = name)
    or (not private.photo_in_use(name) and ((select private.is_approver())
      or ((storage.foldername(name))[1] = (select auth.uid())::text and (select private.is_active()))))));
create policy "delete unused bill photos" on storage.objects for delete to authenticated
  using (bucket_id = 'bills' and not private.photo_in_use(name)
    and ((select private.is_approver())
      or ((storage.foldername(name))[1] = (select auth.uid())::text and (select private.is_active()))));

-- ===================== live updates =====================
alter publication supabase_realtime add table
  public.users, public.projects, public.sources, public.parties, public.transactions,
  public.change_requests, public.bills, public.workers, public.attendance,
  public.materials, public.stock_moves, public.settings;
