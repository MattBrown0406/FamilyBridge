-- Live Coaching sends a short cue every ~20–30 seconds, so it gets its own daily budget
-- (separate from Coach questions). 150 cues ≈ an hour of live coaching per person per day.
create table if not exists public.live_coach_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null default current_date,
  count int not null default 0,
  primary key (user_id, day)
);
alter table public.live_coach_usage enable row level security;

create or replace function public.bump_live_usage()
returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is null or not exists (select 1 from family_members where user_id = auth.uid() and status = 'active') then return false; end if;
  insert into live_coach_usage(user_id, day, count) values (auth.uid(), current_date, 1)
  on conflict (user_id, day) do update set count = live_coach_usage.count + 1 returning count into n;
  return n <= 150;
end $$;
revoke all on function public.bump_live_usage() from public, anon;
grant execute on function public.bump_live_usage() to authenticated;
