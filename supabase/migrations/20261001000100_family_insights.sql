-- Family Insights (the FIIS engine, rebuilt): AI pattern analysis of how the family communicates
-- with their loved one, drift from agreed boundaries and goals, readiness "windows" when the loved
-- one may be open to help, and which family member they're most likely to listen to.
-- Insights are for the family's helpers — the person in recovery never sees them.

/* ---------- Conversation logs: what happened when a family member talked with their loved one ---------- */
create table if not exists public.conversation_logs (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  day date not null default current_date,
  channel text not null default 'in_person' check (channel in ('in_person', 'phone', 'text', 'other')),
  their_mood text not null default 'calm' check (their_mood in ('calm', 'receptive', 'remorseful', 'defensive', 'angry', 'intoxicated', 'withdrawn')),
  help_mentioned boolean not null default false,
  summary text not null check (char_length(summary) between 1 and 4000),
  source text not null default 'manual' check (source in ('manual', 'live_coach')),
  created_at timestamptz not null default now()
);
create index if not exists convo_family_day on public.conversation_logs(family_id, day desc);
alter table public.conversation_logs enable row level security;

create policy convo_read on public.conversation_logs for select using (
  (public.is_family_member(family_id) and not public.i_am_recovery(family_id))
  or public.pro_can_view(family_id, 'chat'));
create policy convo_insert on public.conversation_logs for insert
  with check (member_id = public.my_member_id(family_id) and not public.i_am_recovery(family_id));
create policy convo_update on public.conversation_logs for update
  using (member_id = public.my_member_id(family_id)) with check (member_id = public.my_member_id(family_id));
create policy convo_delete on public.conversation_logs for delete
  using (member_id = public.my_member_id(family_id));

/* ---------- Insights: written only by the insights function (service role) ---------- */
create table if not exists public.family_insights (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  created_at timestamptz not null default now(),
  trigger text not null default 'manual' check (trigger in ('manual', 'daily')),
  window_state text not null default 'closed' check (window_state in ('closed', 'opening', 'open')),
  data jsonb not null
);
create index if not exists insights_family_time on public.family_insights(family_id, created_at desc);
alter table public.family_insights enable row level security;

create policy insights_read on public.family_insights for select using (
  (public.is_family_member(family_id) and not public.i_am_recovery(family_id))
  or public.pro_can_view(family_id, 'chat'));

-- Families with something new to analyze since their last insight (for the daily run).
create or replace function public.families_needing_insights(p_limit int default 40)
returns table (family_id uuid) language sql stable security definer set search_path = public as $$
  with last as (select f.id, coalesce(max(i.created_at), 'epoch'::timestamptz) at from families f
                left join family_insights i on i.family_id = f.id group by f.id)
  select l.id from last l
  where l.at < now() - interval '20 hours'
    and (exists (select 1 from chat_messages c where c.family_id = l.id and c.at > l.at)
      or exists (select 1 from conversation_logs v where v.family_id = l.id and v.created_at > l.at)
      or exists (select 1 from check_ins k where k.family_id = l.id and k.day > (l.at)::date)
      or exists (select 1 from drug_tests d where d.family_id = l.id and d.created_at > l.at))
    and exists (select 1 from family_members m where m.family_id = l.id and m.status = 'active' and m.role <> 'recovery' and m.user_id is not null)
  order by l.at
  limit p_limit;
$$;
revoke all on function public.families_needing_insights(int) from public, anon, authenticated;

-- One call per family (each runs in the background on the function side). Daily, early evening US time: a family gets a heads-up while there's still time to act today.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'family-insights') then perform cron.unschedule('family-insights'); end if;
  perform cron.schedule('family-insights', '0 22 * * *', $cron$ select public.call_edge('insights', jsonb_build_object('familyId', family_id, 'trigger', 'daily')) from public.families_needing_insights(40) $cron$);
end $$;

do $$
declare t text;
begin
  foreach t in array array['conversation_logs', 'family_insights'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
