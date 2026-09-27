-- When a medication was added, so adherence doesn't count days before it existed.
alter table public.medications add column if not exists created_at timestamptz not null default now();
-- Existing medications: start from their first logged dose (else today).
update public.medications m set created_at = coalesce(
  (select min(d.day)::timestamptz from public.dose_logs d where d.med_id = m.id), m.created_at);
