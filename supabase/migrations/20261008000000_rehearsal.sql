-- Practice a conversation: a family helper rehearses a hard conversation with an AI playing their loved one.
-- Sessions are private to the person who practiced (not the family, not professionals, never the person in recovery).
-- Written only by the `rehearse` edge function (service role); readable by their owner.
create table if not exists public.rehearsal_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  family_id uuid not null references public.families(id) on delete cascade,
  topic text not null default '' check (char_length(topic) <= 600),
  temperament text not null check (temperament in ('guarded', 'defensive', 'volatile', 'tearful')),
  language text not null default 'en' check (language in ('en', 'es')),
  -- Snapshot of what the AI was told: loved one's first name, relationships, a few agreed boundaries.
  context jsonb not null default '{}',
  -- [{ role: 'user' | 'partner', text }]
  transcript jsonb not null default '[]',
  turns integer not null default 0,
  debrief jsonb,
  broke_character boolean not null default false,
  created_at timestamptz not null default now(),
  ended_at timestamptz
);
create index if not exists rehearsal_user_time on public.rehearsal_sessions (user_id, created_at desc);
alter table public.rehearsal_sessions enable row level security;

drop policy if exists rehearsal_own_read on public.rehearsal_sessions;
create policy rehearsal_own_read on public.rehearsal_sessions for select using (user_id = auth.uid());
drop policy if exists rehearsal_own_delete on public.rehearsal_sessions;
create policy rehearsal_own_delete on public.rehearsal_sessions for delete using (user_id = auth.uid());
