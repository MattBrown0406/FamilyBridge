-- Optional, disabled by default. The operator records external legal and identity
-- verification. An app release alone never turns on an integration.
create table public.clinical_clearances (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations on delete cascade,
  baa_evidence uuid not null,
  part2_review uuid not null,
  privacy_approval uuid not null,
  approved_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null check (isfinite(expires_at) and expires_at > approved_at),
  revoked_at timestamptz
);
create unique index clinical_active_org on public.clinical_clearances(org_id) where revoked_at is null;

-- One externally verified identity and consent revision per recipient and topic.
-- The binding ID is a random surrogate shared only with the approved verifier.
create table public.clinical_bindings (
  id uuid primary key default gen_random_uuid(),
  clearance_id uuid not null references public.clinical_clearances on delete cascade,
  release_id uuid not null references public.info_releases on delete cascade,
  link_id uuid not null references public.family_links on delete cascade,
  signer_user uuid not null,
  recipient_id uuid not null references public.family_members on delete cascade,
  recipient_user uuid not null check (recipient_user <> signer_user),
  identity_evidence uuid not null,
  consent_revision uuid not null,
  topic text not null check (topic in ('attendance','progress','appointments','discharge','tests')),
  verified_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null check (isfinite(expires_at) and expires_at > verified_at),
  revoked_at timestamptz
);
create unique index clinical_active_recipient on public.clinical_bindings(release_id,recipient_user,topic) where revoked_at is null;
create index clinical_by_clearance on public.clinical_bindings(clearance_id);
create index clinical_by_link on public.clinical_bindings(link_id);
create index clinical_by_member on public.clinical_bindings(recipient_id);

-- Append-only for application and service roles. No chart contents, names or raw payloads.
-- No cascading FKs here: retained identifiers are sensitive and need a retention policy.
create table public.clinical_audit (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default clock_timestamp(),
  action text not null,
  request_id uuid,
  org_id uuid,
  clearance_id uuid,
  binding_id uuid,
  release_id uuid,
  revision uuid,
  recipient_user uuid,
  actor_user uuid,
  topic text,
  source_event uuid,
  reviewer_id uuid,
  code text
);
create unique index clinical_request_once on public.clinical_audit(request_id) where request_id is not null;
create unique index clinical_signal_once on public.clinical_audit(binding_id,source_event)
  where action='notification_authorized';
create index clinical_by_release on public.clinical_audit(release_id,at);
create index clinical_by_org on public.clinical_audit(org_id,at);
alter table public.clinical_clearances enable row level security;
alter table public.clinical_bindings enable row level security;
alter table public.clinical_audit enable row level security;
revoke all on public.clinical_clearances, public.clinical_bindings, public.clinical_audit
  from public,anon,authenticated,service_role;

-- Nothing in a verified record can be edited in place, only retired.
create function public.clinical_lifecycle() returns trigger
language plpgsql security definer set search_path=public as $$
declare
  row_data jsonb;
  b boolean := tg_table_name='clinical_bindings';
begin
  if tg_op='UPDATE' and (old.revoked_at is not null or new.revoked_at is null or
    (to_jsonb(new)-'revoked_at') is distinct from (to_jsonb(old)-'revoked_at')) then
    raise exception 'new verification required';
  end if;
  -- Expired records still occupy the partial unique indexes until retired.
  -- Only retire the matching expired record, never replace a current approval.
  if tg_op='INSERT' and new.revoked_at is null then
    if b then
      perform 1 from clinical_clearances where id=new.clearance_id and revoked_at is null
        and expires_at>clock_timestamp() for share;
      if not found then raise exception 'current organization approval required'; end if;
      update clinical_bindings set revoked_at=clock_timestamp()
        where release_id=new.release_id and recipient_user=new.recipient_user and topic=new.topic
          and revoked_at is null and expires_at<=clock_timestamp();
    else
      update clinical_clearances set revoked_at=clock_timestamp()
        where org_id=new.org_id and revoked_at is null and expires_at<=clock_timestamp();
    end if;
  elsif tg_op='UPDATE' then
    new.revoked_at:=clock_timestamp();
    if not b then
      update clinical_bindings set revoked_at=new.revoked_at where clearance_id=old.id and revoked_at is null;
    end if;
  end if;
  row_data:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
  insert into clinical_audit(action,org_id,clearance_id,binding_id,release_id,revision,recipient_user,actor_user,topic)
  values ((case when b then 'binding_' else 'clearance_' end)||
    (case tg_op when 'INSERT' then 'recorded' when 'UPDATE' then 'revoked' else 'deleted' end),
    (row_data->>'org_id')::uuid,
    (row_data->>case when b then 'clearance_id' else 'id' end)::uuid,
    case when b then (row_data->>'id')::uuid end,(row_data->>'release_id')::uuid,
    (row_data->>'consent_revision')::uuid,(row_data->>'recipient_user')::uuid,auth.uid(),row_data->>'topic');
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
revoke all on function public.clinical_lifecycle() from public,anon,authenticated,service_role;
create trigger clinical_lifecycle before insert or update or delete on public.clinical_clearances
  for each row execute function public.clinical_lifecycle();
create trigger clinical_lifecycle before insert or update or delete on public.clinical_bindings
  for each row execute function public.clinical_lifecycle();

-- Retire even if the same family later reconnects or an account is reassigned.
create function public.retire_clinical_bindings() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  if tg_table_name='family_links' then
    update clinical_bindings set revoked_at=clock_timestamp() where link_id=old.id and revoked_at is null;
  elsif tg_table_name='info_releases' then
    update clinical_bindings set revoked_at=clock_timestamp() where release_id=old.id and revoked_at is null;
  else
    update clinical_bindings set revoked_at=clock_timestamp() where revoked_at is null and
      (recipient_id=old.id or release_id in (select id from info_releases where signer_id=old.id));
  end if;
  return new;
end $$;
revoke all on function public.retire_clinical_bindings() from public,anon,authenticated,service_role;
create trigger clinical_link_change after update on public.family_links for each row
  when ((old.status,old.kind,old.connected_at,old.family_id,old.org_id,old.expires_at)
    is distinct from (new.status,new.kind,new.connected_at,new.family_id,new.org_id,new.expires_at))
  execute function public.retire_clinical_bindings();
create trigger clinical_release_change after update on public.info_releases for each row
  when (old is distinct from new) execute function public.retire_clinical_bindings();
create trigger clinical_member_change after update on public.family_members for each row
  when ((old.user_id,old.family_id,old.status,old.left_at) is distinct from
    (new.user_id,new.family_id,new.status,new.left_at)) execute function public.retire_clinical_bindings();

-- Re-evaluated after the external check. No family role, paid plan or alumni status
-- substitutes for the verified signer, recipient, exact topic and active care episode.
create function public.clinical_context(p_release uuid,p_user uuid,p_topic text)
returns jsonb language sql volatile security definer set search_path=public as $$
  select jsonb_build_object('binding',b.id,'revision',b.consent_revision,'org',r.org_id,
    'clearance',c.id,'end',least(b.expires_at,c.expires_at,l.expires_at,
      (r.expires_on+1)::timestamp at time zone 'UTC'))
  from clinical_bindings b join clinical_clearances c on c.id=b.clearance_id
    join info_releases r on r.id=b.release_id and r.org_id=c.org_id
    join family_links l on l.id=b.link_id and l.org_id=c.org_id and l.family_id=r.family_id
    join family_members m on m.id=b.recipient_id and m.family_id=r.family_id and m.user_id=b.recipient_user
    join family_members s on s.id=r.signer_id and s.family_id=r.family_id and s.user_id=b.signer_user
  where b.release_id=p_release and b.recipient_user=p_user and b.topic=p_topic
    and m.status='active' and m.left_at is null and s.status='active' and s.left_at is null
    and m.id=any(r.recipients) and p_topic=any(r.info) and nullif(trim(r.purpose),'') is not null
    and l.kind='ongoing' and l.status='active' and (l.expires_at is null or l.expires_at>clock_timestamp())
    and r.revoked_at is null and c.revoked_at is null and b.revoked_at is null
    and c.approved_at<=b.verified_at and b.verified_at<=clock_timestamp()
    and r.signed_at<=b.verified_at and l.connected_at<=r.signed_at
    and r.expires_on>=(clock_timestamp() at time zone 'UTC')::date
    and b.expires_at>clock_timestamp() and c.expires_at>clock_timestamp()
    and feature_on('clinical_updates',null,false) and feature_on('clinical_updates',r.family_id,false)
  for share of b,c,r,l,m,s;
$$;
revoke all on function public.clinical_context(uuid,uuid,text) from public,anon,authenticated,service_role;

-- Only the Edge Function can request a check. p_user comes from a validated Auth
-- session for opens, or the verified internal sender for generic notifications.
create function public.begin_clinical_check(p_release uuid,p_user uuid,p_topic text,p_notify boolean)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  ctx jsonb;
  ticket uuid;
begin
  if p_topic in ('attendance','progress','appointments','discharge','tests') then
    ctx:=clinical_context(p_release,p_user,p_topic);
  else p_topic:=null; end if;
  insert into clinical_audit(action,org_id,clearance_id,binding_id,release_id,revision,recipient_user,topic)
    values(case when ctx is null then 'denied' when p_notify then 'check_notification' else 'check_open' end,
      (ctx->>'org')::uuid,(ctx->>'clearance')::uuid,(ctx->>'binding')::uuid,p_release,
      (ctx->>'revision')::uuid,p_user,p_topic) returning id into ticket;
  if ctx is null then return null; end if;
  return jsonb_build_object('request',ticket,'binding',ctx->'binding','revision',ctx->'revision','topic',p_topic);
end $$;
revoke all on function public.begin_clinical_check(uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.begin_clinical_check(uuid,uuid,text,boolean) to service_role;

create function public.finish_clinical_check(p_request uuid,p_result text,p_event uuid,p_reviewer uuid,p_code text,p_until timestamptz)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  a clinical_audit;
  ctx jsonb;
  decision text:='denied';
  notify_only boolean;
  audit_id uuid;
begin
  select * into a from clinical_audit where id=p_request and action in ('check_open','check_notification');
  if not found then return null; end if;
  notify_only:=a.action='check_notification';
  if p_result='verified' then
    ctx:=clinical_context(a.release_id,a.recipient_user,a.topic);
  end if;
  if p_result='verified' and a.at>clock_timestamp()-interval '15 seconds'
    and (ctx->>'binding')::uuid=a.binding_id and (ctx->>'revision')::uuid=a.revision
    and isfinite(p_until) and p_until>clock_timestamp() and p_event is not null and p_code=(case a.topic when 'attendance' then 'attendance_confirmed'
      when 'progress' then 'phase_completed' when 'appointments' then 'appointment_scheduled'
      when 'discharge' then 'discharge_planned' when 'tests' then 'results_ready' end)
    and exists(select 1 from org_staff where id=p_reviewer and org_id=a.org_id
      and status='active' and user_id is not null)
  then decision:=case when notify_only then 'notification_authorized' else 'disclosed' end;
  elsif p_result='unavailable' then decision:='unavailable';
  elsif p_result='revoked' then decision:='source_revoked';
  end if;
  insert into clinical_audit(action,request_id,org_id,clearance_id,binding_id,release_id,revision,
    recipient_user,topic,source_event,reviewer_id,code)
    values(decision,a.id,a.org_id,a.clearance_id,a.binding_id,a.release_id,a.revision,a.recipient_user,
      a.topic,p_event,p_reviewer,case when decision in ('notification_authorized','disclosed') then p_code end)
    on conflict do nothing returning id into audit_id;
  if audit_id is null then
    -- The same source event may be signalled more than once. Close the later
    -- check without sending again. Reusing a ticket never changes its outcome.
    if decision='notification_authorized' then
      insert into clinical_audit(action,request_id,org_id,clearance_id,binding_id,release_id,revision,
        recipient_user,topic,source_event)
      values('duplicate_notification',a.id,a.org_id,a.clearance_id,a.binding_id,a.release_id,a.revision,
        a.recipient_user,a.topic,p_event) on conflict do nothing;
    end if;
    return null;
  end if;
  if decision='source_revoked' then
    update clinical_bindings set revoked_at=clock_timestamp() where consent_revision=a.revision
      and clearance_id=a.clearance_id and revoked_at is null;
  end if;
  if decision not in ('notification_authorized','disclosed') then return null; end if;
  if notify_only then return jsonb_build_object('mode',decision,'end',ctx->'end'); end if;
  return jsonb_build_object('end',ctx->'end','mode',decision,
    'scope',(select jsonb_build_object('signer',r.signed_name,'provider',r.provider,
      'recipient','you','topic',a.topic,'purpose',r.purpose) from info_releases r where r.id=a.release_id),
    'notice','42 CFR part 2 prohibits unauthorized use or disclosure of these records.');
end $$;
revoke all on function public.finish_clinical_check(uuid,text,uuid,uuid,text,timestamptz) from public,anon,authenticated;
grant execute on function public.finish_clinical_check(uuid,text,uuid,uuid,text,timestamptz) to service_role;
