-- Server-side alerts (fire from the database, independent of the sender's phone),
-- crisis session reports (summary + full transcript), and a scheduler to produce them.
-- Needs two Vault secrets created out-of-band (never committed): fb_project_url, fb_internal_secret.

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

insert into public.app_config(key, value) values ('crisis_report_email', '"matt@freedominterventions.com"') on conflict (key) do nothing;

create table if not exists public.crisis_session_reports (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null unique references public.crisis_sessions(id) on delete cascade,
  family_id uuid not null references public.families(id) on delete cascade,
  org_id uuid references public.organizations(id) on delete set null,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  message_count int not null default 0,
  summary text,
  transcript jsonb not null default '[]',
  emailed_to text,
  emailed_at timestamptz,
  email_error text,
  created_at timestamptz not null default now()
);
alter table public.crisis_session_reports enable row level security;
drop policy if exists reports_read on public.crisis_session_reports;
create policy reports_read on public.crisis_session_reports for select using (org_id is not null and is_org_staff(org_id));
-- Written only by the crisis-close edge function (service role).

-- Call an edge function from the database with the internal secret.
create or replace function public.call_edge(fn text, payload jsonb)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare
  base text;
  secret text;
begin
  select decrypted_secret into base from vault.decrypted_secrets where name = 'fb_project_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'fb_internal_secret';
  if base is null or secret is null then return; end if;
  perform net.http_post(
    url := base || '/functions/v1/' || fn,
    body := payload,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-internal-secret', secret),
    timeout_milliseconds := 10000
  );
end $$;
revoke all on function public.call_edge(text, jsonb) from public, anon, authenticated;

create or replace function public.alert_from_db()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'care_messages' then
    perform call_edge('notify', jsonb_build_object('event', 'care_message', 'id', new.id, 'internal', true));
  elsif tg_table_name = 'care_tasks' then
    perform call_edge('notify', jsonb_build_object('event', 'care_task', 'id', new.id, 'internal', true));
  elsif tg_table_name = 'crisis_sessions' then
    perform call_edge('notify', jsonb_build_object('event', 'crisis_started', 'id', new.link_id, 'internal', true));
  end if;
  return new;
end $$;

drop trigger if exists alert_care_message on public.care_messages;
create trigger alert_care_message after insert on public.care_messages for each row execute function public.alert_from_db();
drop trigger if exists alert_care_task on public.care_tasks;
create trigger alert_care_task after insert on public.care_tasks for each row execute function public.alert_from_db();
drop trigger if exists alert_crisis_session on public.crisis_sessions;
create trigger alert_crisis_session after insert on public.crisis_sessions for each row execute function public.alert_from_db();

-- Every 10 minutes: write reports for ended crisis sessions and retry unsent emails.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'crisis-close') then perform cron.unschedule('crisis-close'); end if;
  perform cron.schedule('crisis-close', '*/10 * * * *', $cron$ select public.call_edge('crisis-close', '{}'::jsonb) $cron$);
end $$;
