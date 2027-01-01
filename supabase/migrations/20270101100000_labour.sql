-- Labour: overtime is typed in by hand, and money can be paid to a worker.
--
--   * Overtime is hours and an amount next to the day's mark (P, H or A). Nothing is
--     calculated from the hours. The old mark "OT" (a full day at 1.5x) becomes a full day
--     with the extra half day's wage as its overtime amount, so no total changes.
--   * A payment to a worker is a normal cash book entry that names the worker, so it goes
--     through the same approval and is counted once in the project's cash.

-- ===================== overtime =====================

alter table public.attendance
  add column ot_hours numeric(4, 2) not null default 0 check (ot_hours between 0 and 24),
  add column ot_paise bigint not null default 0 check (ot_paise >= 0);

-- Nobody made this change by hand, so it stays out of the activity history.
alter table public.attendance disable trigger a_audit;
update public.attendance a
set mark = 'P', ot_paise = round(w.daily_wage_paise * 0.5)
from public.workers w
where w.id = a.worker and a.mark = 'OT';
alter table public.attendance enable trigger a_audit;

alter table public.attendance
  drop constraint attendance_mark_check,
  add constraint attendance_mark_check check (mark in ('P', 'A', 'H')),
  add constraint attendance_no_overtime_when_absent
    check (mark <> 'A' or (ot_hours = 0 and ot_paise = 0));

-- ===================== payments to a worker =====================

-- A worker who has been paid can't be deleted, so the payment always says who got it.
-- The app only switches workers off.
alter table public.transactions
  add column worker uuid,
  add constraint transactions_worker_fkey foreign key (firm, worker)
    references public.workers (firm, id) on delete restrict,
  add constraint transactions_one_payee check (party is null or worker is null);
create index on public.transactions (worker);

-- Same as before, and a change request can now also change the worker.
create or replace function private.apply_edit(entry_id uuid, proposed jsonb) returns void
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
    'mode', 'party', 'worker', 'source');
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
      mode = entry.mode, party = entry.party, worker = entry.worker, source = entry.source
    where id = entry_id;
  exception when data_exception or integrity_constraint_violation then
    raise exception 'The requested change can''t be saved: %', sqlerrm;
  end;
end $$;
