-- Every incoming operation must be tied to the professional who generated its code.
-- Reject legacy payloads. Never upgrade an unverified grant to a verified one.
begin;
delete from fb_starter.drafts;
delete from fb_starter.progress;

create table fb_starter.accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  rf_subject text not null unique check (rf_subject ~ '^[0-9a-f]{64}$'),
  linked_at timestamptz not null default now()
);
alter table fb_starter.accounts enable row level security;
revoke all on fb_starter.accounts from public,anon,authenticated,service_role;

-- Resolve pgcrypto at migration time, whether installed in extensions or public.
set local search_path = pg_catalog, extensions, public;
create function fb_starter.email_tag(address text, token text) returns text
language sql immutable strict set search_path=''
return encode(hmac(convert_to(lower(btrim(address)), 'UTF8'),convert_to(token,'UTF8'),'sha256'),'hex');
set local search_path = '';

create function fb_starter.verified_address(uid uuid) returns text
language sql stable set search_path='' as $$
  select nullif(btrim(u.email),'') from auth.users u
  where u.id=uid and u.email_confirmed_at is not null and u.deleted_at is null
    and (u.banned_until is null or u.banned_until<=now()) and u.is_anonymous is not true
$$;

-- Keep the original scope, topic, expiry and locking checks private.
alter function public.family_starter(uuid,text) set schema fb_starter;
alter function public.manage_rf_progress(uuid,text,boolean) set schema fb_starter;
alter function public.receive_family_starter(text,text[]) set schema fb_starter;
alter function public.exchange_rf_progress(text,text) set schema fb_starter;

create function fb_starter.require_provider(p_link uuid) returns void
language plpgsql set search_path='' as $$
declare uid uuid:=auth.uid(); org uuid;
begin
  select l.org_id into org from public.family_links l
    join public.org_staff s on s.org_id=l.org_id
   where l.id=p_link and s.user_id=uid and s.status='active' for share of l,s;
  if not found or public.org_plan_active(org) is not true or fb_starter.verified_address(uid) is null then
    raise exception 'Verify your email, active staff membership and Provider plan.' using errcode='42501';
  end if;
end $$;

create function public.family_starter(p_link uuid,p_action text) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if p_action is distinct from 'clear' then perform fb_starter.require_provider(p_link); end if;
  return fb_starter.family_starter(p_link,p_action);
end $$;

create function public.manage_rf_progress(p_link uuid,p_action text,p_authorized boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if p_action is distinct from 'stop' then perform fb_starter.require_provider(p_link); end if;
  return fb_starter.manage_rf_progress(p_link,p_action,p_authorized);
end $$;

-- A code can establish a link only for matching verified logins. Later transfers
-- must also agree with both immutable account IDs. Never link on a failed request.
create function fb_starter.matches_provider(uid uuid,org uuid,subject text,proof text,token text,operation text)
returns boolean language plpgsql set search_path='' as $$
begin
  if uid is null or subject is null or subject !~ '^[0-9a-f]{64}$' then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('rf-account-'||uid, 0));
  if operation is distinct from 'stop' and (
    public.org_plan_active(org) is not true or proof is null or
    fb_starter.email_tag(fb_starter.verified_address(uid),token) is distinct from proof
  ) then return false; end if;
  if operation in ('read','stop') then
    return exists(select from fb_starter.accounts where user_id=uid and rf_subject=subject);
  end if;
  return not exists(select from fb_starter.accounts
    where (user_id=uid and rf_subject<>subject) or (user_id<>uid and rf_subject=subject));
end $$;

create function fb_starter.bind_provider(uid uuid,subject text) returns void
language plpgsql set search_path='' as $$
begin
  insert into fb_starter.accounts(user_id,rf_subject) values(uid,subject) on conflict do nothing;
  if not exists(select from fb_starter.accounts where user_id=uid and rf_subject=subject) then
    raise exception 'Account link changed. Retry.' using errcode='42501';
  end if;
end $$;

create function public.receive_family_starter(p_code text,p_topics text[],p_subject text,p_proof text)
returns boolean language plpgsql security definer set search_path='' as $$
declare uid uuid; org uuid;
begin
  select s.user_id,s.org_id into uid,org from fb_starter.drafts d
    join public.org_staff s on s.id=d.staff_id and s.status='active'
    where d.code_hash=sha256(convert_to(p_code,'UTF8')) and d.expires>now()
    for share of s;
  if not found or not fb_starter.matches_provider(uid,org,p_subject,p_proof,p_code,'draft') then return false; end if;
  if not fb_starter.receive_family_starter(p_code,p_topics) then return false; end if;
  perform fb_starter.bind_provider(uid,p_subject);
  return true;
end $$;

create function public.exchange_rf_progress(p_action text,p_token text,p_subject text,p_proof text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid; org uuid; result jsonb; digest bytea:=sha256(convert_to(p_token,'UTF8'));
begin
  select s.user_id,s.org_id into uid,org from fb_starter.progress p
    join public.org_staff s on s.id=p.staff_id and s.status='active'
    where p.expires>now() and ((p_action='pair' and p.code_hash=digest)
      or (p_action in ('read','stop') and p.key_hash=digest)) for share of s;
  if not found or not fb_starter.matches_provider(uid,org,p_subject,p_proof,p_token,p_action) then return null; end if;
  result:=fb_starter.exchange_rf_progress(p_action,p_token);
  if p_action='pair' and result is not null then perform fb_starter.bind_provider(uid,p_subject); end if;
  return result;
end $$;

-- Unlinking works even when a plan has lapsed. Clear all of this user's
-- handoff credentials before allowing a different account to be associated.
create function public.unlink_referralfit() returns boolean
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();
begin
  if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('rf-account-'||uid, 0));
  delete from fb_starter.drafts where staff_id in (select id from public.org_staff where user_id=uid);
  delete from fb_starter.progress where staff_id in (select id from public.org_staff where user_id=uid);
  delete from fb_starter.accounts where user_id=uid;
  return true;
end $$;

revoke all on all functions in schema fb_starter from public,anon,authenticated,service_role;
revoke all on function public.family_starter(uuid,text),public.manage_rf_progress(uuid,text,boolean),
  public.unlink_referralfit() from public,anon,authenticated,service_role;
grant execute on function public.family_starter(uuid,text),public.manage_rf_progress(uuid,text,boolean),
  public.unlink_referralfit() to authenticated;
revoke all on function public.receive_family_starter(text,text[],text,text),
  public.exchange_rf_progress(text,text,text,text) from public,anon,authenticated;
grant execute on function public.receive_family_starter(text,text[],text,text),
  public.exchange_rf_progress(text,text,text,text) to service_role;
commit;
