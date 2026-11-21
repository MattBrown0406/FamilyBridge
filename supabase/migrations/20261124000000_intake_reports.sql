-- Intake package and progress reports (Matt, November 20).
--
-- Intake: a practice sets up its intake once (questions from a template library plus its own, its service agreement
-- and cancellation policy). When a family connects, each family helper answers the intake and signs the agreement with
-- a typed name. What they submit goes to that practice only (and stays readable by the one who submitted it).
--
-- Reports: a practice can make a progress report about a family (meetings, drug tests, appointments, sessions,
-- check-ins, plan follow-through) for a court, an employer, an insurer or a referring program, only under a signed
-- authorization from the person in recovery naming that recipient, what may be shared and until when. The practice
-- asks for the authorization in the app; the person in recovery signs or declines it on their own phone and can revoke
-- it. Every report made is logged and shows in the family's access log.

/* ---------- Intake ---------- */
create table if not exists public.intake_templates (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  -- [{ "id": "q1", "key": "substances" } | { "id": "c1", "text": "Your own question" }], at most 30.
  questions jsonb not null default '[]'::jsonb check (jsonb_typeof(questions) = 'array' and jsonb_array_length(questions) <= 30 and pg_column_size(questions) <= 20000),
  agreement text not null default '' check (char_length(agreement) <= 20000),
  policy text not null default '' check (char_length(policy) <= 5000),
  version int not null default 1,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
alter table public.intake_templates enable row level security;
drop policy if exists intake_templates_read on public.intake_templates;
-- The practice's staff, and members of families connected to it.
create policy intake_templates_read on public.intake_templates for select to authenticated using (
  public.is_org_staff(org_id) or public.my_family_linked_to(org_id));
revoke all on public.intake_templates from anon;
revoke insert, update, delete, truncate on public.intake_templates from authenticated;
grant select on public.intake_templates to authenticated;
grant all on public.intake_templates to service_role;

-- The practice owner sets the intake; any change is a new version (families who already submitted keep theirs).
create or replace function public.save_intake_template(p_questions jsonb, p_agreement text, p_policy text)
returns int language plpgsql security definer set search_path = public as $$
declare s org_staff; v int; q jsonb;
begin
  select * into s from org_staff where user_id = auth.uid() and status = 'active' and role = 'owner' order by created_at limit 1;
  if s.id is null then raise exception 'only the practice owner sets up the intake'; end if;
  if jsonb_typeof(coalesce(p_questions, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_questions, '[]'::jsonb)) > 30 then
    raise exception 'an intake has at most 30 questions';
  end if;
  if (select count(distinct x->>'id') from jsonb_array_elements(coalesce(p_questions, '[]'::jsonb)) x) <> jsonb_array_length(coalesce(p_questions, '[]'::jsonb)) then
    raise exception 'each intake question needs its own id';
  end if;
  for q in select * from jsonb_array_elements(coalesce(p_questions, '[]'::jsonb)) loop
    if jsonb_typeof(q) <> 'object' or coalesce(q->>'id', '') = '' or char_length(q->>'id') > 40
       or (q->>'key' is null and btrim(coalesce(q->>'text', '')) = '') or char_length(coalesce(q->>'text', '')) > 300 then
      raise exception 'each intake question needs an id and either a template key or its own text (up to 300 characters)';
    end if;
  end loop;
  if chat_is_abusive(coalesce(p_agreement, '') || ' ' || coalesce(p_policy, '')) then raise exception 'blocked by the family respect filter'; end if;
  insert into intake_templates (org_id, questions, agreement, policy, version, updated_at, updated_by)
  values (s.org_id, coalesce(p_questions, '[]'::jsonb), left(coalesce(p_agreement, ''), 20000), left(coalesce(p_policy, ''), 5000), 1, now(), auth.uid())
  on conflict (org_id) do update set questions = excluded.questions, agreement = excluded.agreement, policy = excluded.policy,
    version = intake_templates.version + 1, updated_at = now(), updated_by = auth.uid()
  returning version into v;
  return v;
end $$;
revoke all on function public.save_intake_template(jsonb, text, text) from public, anon;
grant execute on function public.save_intake_template(jsonb, text, text) to authenticated;

create table if not exists public.intake_responses (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  family_id uuid not null references public.families(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  version int not null,
  -- The questions as they were asked (the template can change later) and the answers, by question id.
  questions jsonb not null default '[]'::jsonb check (pg_column_size(questions) <= 20000),
  answers jsonb not null default '{}'::jsonb check (jsonb_typeof(answers) = 'object' and pg_column_size(answers) <= 40000),
  agreement text not null default '',
  policy text not null default '',
  signed_name text not null check (char_length(btrim(signed_name)) between 2 and 120),
  signed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (org_id, member_id)
);
create index if not exists intake_responses_family on public.intake_responses (family_id);
alter table public.intake_responses enable row level security;
drop policy if exists intake_responses_read on public.intake_responses;
-- The one who submitted it, and the practice it was given to.
create policy intake_responses_read on public.intake_responses for select to authenticated using (
  member_id = public.my_member_id(family_id) or public.is_org_staff(org_id));
revoke all on public.intake_responses from anon;
revoke insert, update, delete, truncate on public.intake_responses from authenticated;
grant select on public.intake_responses to authenticated;
grant all on public.intake_responses to service_role;

-- A family helper submits (or updates) their intake and signs the agreement as it stands now (p_version must match).
create or replace function public.submit_intake(p_family uuid, p_org uuid, p_answers jsonb, p_signed_name text, p_version int)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid; t intake_templates; rid uuid; a jsonb := '{}'::jsonb; q jsonb;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  me := my_member_id(p_family);
  if me is null or not is_family_helper(p_family) or i_am_family_professional(p_family) then raise exception 'only family helpers fill in the intake'; end if;
  if not exists (select 1 from family_links where family_id = p_family and org_id = p_org and coalesce(kind, 'ongoing') = 'ongoing'
                   and status = 'active' and (expires_at is null or expires_at > now())) then
    raise exception 'your family is not connected with this practice';
  end if;
  select * into t from intake_templates where org_id = p_org;
  if t.org_id is null then raise exception 'this practice has no intake'; end if;
  if p_version is distinct from t.version then raise exception 'the intake changed while you were filling it in; look it over again'; end if;
  if btrim(coalesce(p_signed_name, '')) = '' or char_length(btrim(p_signed_name)) < 2 then raise exception 'type your full name to sign'; end if;
  -- Only answers to this intake's questions, as text up to 2,000 characters each.
  for q in select * from jsonb_array_elements(t.questions) loop
    if jsonb_typeof(p_answers -> (q->>'id')) = 'string' and btrim(p_answers ->> (q->>'id')) <> '' then
      a := a || jsonb_build_object(q->>'id', left(btrim(p_answers ->> (q->>'id')), 2000));
    end if;
  end loop;
  if chat_is_abusive(a::text) then raise exception 'blocked by the family respect filter'; end if;
  insert into intake_responses (org_id, family_id, member_id, version, questions, answers, agreement, policy, signed_name)
  values (p_org, p_family, me, t.version, t.questions, a, t.agreement, t.policy, left(btrim(p_signed_name), 120))
  on conflict (org_id, member_id) do update set version = excluded.version, questions = excluded.questions, answers = excluded.answers,
    agreement = excluded.agreement, policy = excluded.policy, signed_name = excluded.signed_name, signed_at = now()
  returning id into rid;
  return rid;
end $$;
revoke all on function public.submit_intake(uuid, uuid, jsonb, text, int) from public, anon;
grant execute on function public.submit_intake(uuid, uuid, jsonb, text, int) to authenticated;

/* ---------- Report authorizations ---------- */
create table if not exists public.report_authorizations (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  -- The person in recovery whose authorization it is.
  member_id uuid not null references public.family_members(id) on delete cascade,
  requested_by uuid references public.org_staff(id) on delete set null,
  recipient text not null check (char_length(btrim(recipient)) between 2 and 160),
  purpose text not null default '' check (char_length(purpose) <= 300),
  -- 'summary': the professional's own written summary, authorized like any other part.
  sections text[] not null check (cardinality(sections) between 1 and 7
    and sections <@ array['meetings', 'tests', 'appointments', 'sessions', 'checkins', 'plan', 'summary']),
  expires_on date not null,
  status text not null default 'requested' check (status in ('requested', 'signed', 'declined', 'revoked')),
  signed_name text check (signed_name is null or char_length(btrim(signed_name)) between 2 and 120),
  signed_at timestamptz,
  answered_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists report_authorizations_family on public.report_authorizations (family_id);
create index if not exists report_authorizations_org on public.report_authorizations (org_id);
-- One open request per person and recipient, even when two are sent at the same moment.
create unique index if not exists report_authorizations_one_open on public.report_authorizations (org_id, member_id, lower(btrim(recipient))) where status = 'requested';
alter table public.report_authorizations enable row level security;
drop policy if exists report_authorizations_read on public.report_authorizations;
-- The person in recovery it belongs to, and the practice that asked.
create policy report_authorizations_read on public.report_authorizations for select to authenticated using (
  member_id = public.my_member_id(family_id) or public.is_org_staff(org_id));
revoke all on public.report_authorizations from anon;
revoke insert, update, delete, truncate on public.report_authorizations from authenticated;
grant select on public.report_authorizations to authenticated;
grant all on public.report_authorizations to service_role;
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'report_authorizations') then
    alter publication supabase_realtime add table public.report_authorizations;
  end if;
end $$;

-- Someone at a practice connected to the family asks the person in recovery for an authorization.
create or replace function public.request_report_authorization(p_family uuid, p_member uuid, p_recipient text, p_purpose text, p_sections text[], p_expires_on date)
returns uuid language plpgsql security definer set search_path = public as $$
declare s org_staff; rid uuid;
begin
  select * into s from org_staff where user_id = auth.uid() and status = 'active' order by created_at limit 1;
  if s.id is null or not exists (select 1 from family_links where family_id = p_family and org_id = s.org_id and status = 'active'
                                   and coalesce(kind, 'ongoing') = 'ongoing' and (expires_at is null or expires_at > now())) then
    raise exception 'not your family';
  end if;
  -- One open request per person and recipient (each one is a notification on their phone).
  if exists (select 1 from report_authorizations where family_id = p_family and org_id = s.org_id and member_id = p_member
               and status = 'requested' and lower(btrim(recipient)) = lower(btrim(coalesce(p_recipient, '')))) then
    raise exception 'a request for this recipient is already waiting for an answer';
  end if;
  if not exists (select 1 from family_members where id = p_member and family_id = p_family and role = 'recovery' and status = 'active'
                   and left_at is null and user_id is not null) then
    raise exception 'only the person in recovery, with their own account, can authorize a report';
  end if;
  -- current_date is UTC: a day of slack so "tomorrow" on a phone in the Americas isn't refused in the evening.
  if p_expires_on is null or p_expires_on < current_date or p_expires_on > current_date + 367 then
    raise exception 'an authorization lasts from tomorrow up to a year';
  end if;
  if chat_is_abusive(coalesce(p_recipient, '') || ' ' || coalesce(p_purpose, '')) then raise exception 'blocked by the family respect filter'; end if;
  insert into report_authorizations (family_id, org_id, member_id, requested_by, recipient, purpose, sections, expires_on)
  values (p_family, s.org_id, p_member, s.id, left(btrim(coalesce(p_recipient, '')), 160), left(btrim(coalesce(p_purpose, '')), 300), p_sections, p_expires_on)
  returning id into rid;
  perform call_edge('notify', jsonb_build_object('event', 'report_authorization', 'id', rid, 'internal', true));
  return rid;
end $$;
revoke all on function public.request_report_authorization(uuid, uuid, text, text, text[], date) from public, anon;
grant execute on function public.request_report_authorization(uuid, uuid, text, text, text[], date) to authenticated;

-- The person in recovery signs (typed name) or declines; later they can revoke a signed one.
create or replace function public.answer_report_authorization(p_id uuid, p_sign boolean, p_signed_name text)
returns void language plpgsql security definer set search_path = public as $$
declare r report_authorizations;
begin
  select * into r from report_authorizations where id = p_id for update;
  if r.id is null or r.member_id is distinct from my_member_id(r.family_id) then raise exception 'only the person it asks can answer it'; end if;
  if r.status <> 'requested' then raise exception 'this was already answered'; end if;
  if p_sign and r.expires_on < current_date - 1 then raise exception 'this request has ended; the practice can ask again'; end if;
  if p_sign and char_length(btrim(coalesce(p_signed_name, ''))) < 2 then raise exception 'type your full name to sign'; end if;
  update report_authorizations set status = case when p_sign then 'signed' else 'declined' end,
         signed_name = case when p_sign then left(btrim(p_signed_name), 120) end,
         signed_at = case when p_sign then now() end, answered_at = now()
   where id = p_id;
end $$;
revoke all on function public.answer_report_authorization(uuid, boolean, text) from public, anon;
grant execute on function public.answer_report_authorization(uuid, boolean, text) to authenticated;

create or replace function public.revoke_report_authorization(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update report_authorizations set status = 'revoked', answered_at = now()
   where id = p_id and status = 'signed' and member_id = my_member_id(family_id);
  if not found then raise exception 'nothing to revoke'; end if;
end $$;
revoke all on function public.revoke_report_authorization(uuid) from public, anon;
grant execute on function public.revoke_report_authorization(uuid) to authenticated;

/* ---------- Reports made ---------- */
create table if not exists public.report_log (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  authorization_id uuid not null references public.report_authorizations(id) on delete cascade,
  staff_id uuid references public.org_staff(id) on delete set null,
  recipient text not null,
  sections text[] not null,
  from_day date not null,
  to_day date not null,
  created_at timestamptz not null default now()
);
create index if not exists report_log_family on public.report_log (family_id);
alter table public.report_log enable row level security;
drop policy if exists report_log_read on public.report_log;
-- The person in recovery (it's their authorization) and the practice.
create policy report_log_read on public.report_log for select to authenticated using (
  exists (select 1 from report_authorizations a where a.id = authorization_id and a.member_id = public.my_member_id(a.family_id))
  or public.is_org_staff(org_id));
revoke all on public.report_log from anon;
revoke insert, update, delete, truncate on public.report_log from authenticated;
grant select on public.report_log to authenticated;
grant all on public.report_log to service_role;

-- Before a report is made: a standing signed authorization from this family to this practice, still in date, that
-- covers the sections asked for; the caller works at the practice and the family is still connected. Logged, and
-- shown in the family's access log.
create or replace function public.log_report(p_authorization uuid, p_sections text[], p_from date, p_to date)
returns uuid language plpgsql security definer set search_path = public as $$
declare a report_authorizations; s org_staff; rid uuid;
begin
  select * into a from report_authorizations where id = p_authorization;
  if a.id is null then raise exception 'no such authorization'; end if;
  select * into s from org_staff where user_id = auth.uid() and org_id = a.org_id and status = 'active';
  if s.id is null or not exists (select 1 from family_links where family_id = a.family_id and org_id = a.org_id and status = 'active'
                                   and coalesce(kind, 'ongoing') = 'ongoing' and (expires_at is null or expires_at > now())) then
    raise exception 'not your family';
  end if;
  -- current_date is UTC: the last day still counts on a phone in the Americas that evening.
  if a.status <> 'signed' or a.expires_on < current_date - 1 then raise exception 'this authorization is not signed or has ended'; end if;
  -- The person who signed it is still in the family with their account (someone who left can't revoke it any more).
  if not exists (select 1 from family_members where id = a.member_id and status = 'active' and left_at is null and user_id is not null) then
    raise exception 'this authorization is not signed or has ended';
  end if;
  if p_sections is null or cardinality(p_sections) = 0 or not (p_sections <@ a.sections) then
    raise exception 'the report may only include what the authorization allows';
  end if;
  -- And only what the practice can see of the family (sessions and its own summary are the practice's).
  if exists (select 1 from unnest(p_sections) x where x not in ('sessions', 'summary') and not pro_can_view(a.family_id, x)) then
    raise exception 'the report may only include what the authorization allows';
  end if;
  -- current_date is UTC: a day of slack for a phone east of UTC in the morning.
  if p_from is null or p_to is null or p_from > p_to or p_to > current_date + 1 then raise exception 'choose a date range that has already happened'; end if;
  insert into report_log (family_id, org_id, authorization_id, staff_id, recipient, sections, from_day, to_day)
  values (a.family_id, a.org_id, a.id, s.id, a.recipient, p_sections, p_from, p_to)
  returning id into rid;
  insert into access_log (family_id, org_id, staff_id, action) values (a.family_id, a.org_id, s.id, 'made_report');
  return rid;
end $$;
revoke all on function public.log_report(uuid, text[], date, date) from public, anon;
grant execute on function public.log_report(uuid, text[], date, date) to authenticated;
