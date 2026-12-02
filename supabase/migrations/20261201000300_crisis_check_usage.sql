-- 7.0 AI crisis check (supabase/functions/crisis-check): a small model reads a short text a person just submitted and
-- says whether it may be an emergency. This only counts how often each person's checks run, per day and per minute,
-- so a stuck client or a script can't run up the bill. No text is stored, here or anywhere else.
-- File only: Matt applies it (before deploying the function, which answers "busy" until it exists; the app then keeps
-- its word check alone).
create table if not exists public.crisis_check_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null default current_date,
  count int not null default 0,
  minute_at timestamptz not null default date_trunc('minute', now()),
  minute_count int not null default 0,
  primary key (user_id, day)
);
-- No policies: only the function below (security definer) reads or writes it.
alter table public.crisis_check_usage enable row level security;

-- True while the caller is under 300 checks today and 20 in the current minute. Every call counts, allowed or not.
create or replace function public.bump_crisis_check()
returns boolean language plpgsql security definer set search_path = public as $$
declare
  n int;
  m int;
  this_minute timestamptz := date_trunc('minute', now());
begin
  if auth.uid() is null then return false; end if;
  -- Yesterday's and older rows are no use to the limit: keep the table small.
  delete from crisis_check_usage where user_id = auth.uid() and day < current_date - 1;
  insert into crisis_check_usage(user_id, day, count, minute_at, minute_count)
  values (auth.uid(), current_date, 1, this_minute, 1)
  on conflict (user_id, day) do update set
    count = crisis_check_usage.count + 1,
    minute_count = case when crisis_check_usage.minute_at = this_minute then crisis_check_usage.minute_count + 1 else 1 end,
    minute_at = this_minute
  returning count, minute_count into n, m;
  return n <= 300 and m <= 20;
end $$;
revoke all on function public.bump_crisis_check() from public, anon;
grant execute on function public.bump_crisis_check() to authenticated;

-- Server only, like the other 7.0 tables: no grants for the app's roles (RLS with no policy already blocks them).
revoke all on public.crisis_check_usage from anon, authenticated;
