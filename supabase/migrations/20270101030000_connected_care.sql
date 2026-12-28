begin;
-- Only return a public practice connection code. No family lookup, staff
-- invitation, binding or grant is created by preparing a family invitation.
create function public.rf_invitation(p_nonce text,p_subject text,p_proof text,p_practice text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare match record;
begin
 if p_nonce is null or p_nonce !~ '^[0-9a-f]{32}$' or p_subject is null or p_subject !~ '^[0-9a-f]{64}$'
    or p_proof is null or p_proof !~ '^[0-9a-f]{64}$' then return null; end if;
 begin
  select o.id,o.connect_code,s.user_id into strict match from public.org_staff s
   join public.organizations o on o.id=s.org_id
   where s.status='active' and (p_practice is null or o.connect_code=p_practice)
   and public.org_plan_active(o.id)
   and fb_starter.email_tag(fb_starter.verified_address(s.user_id),p_nonce)=p_proof
   for share of o,s;
 exception when no_data_found or too_many_rows then return null;
 end;
 if not fb_starter.matches_provider(match.user_id,match.id,p_subject,p_proof,p_nonce,'invite')
    or public.org_at_capacity(match.id) then return null; end if;
 return jsonb_build_object('code',match.connect_code);
end $$;
revoke all on function public.rf_invitation(text,text,text,text) from public,anon,authenticated;
grant execute on function public.rf_invitation(text,text,text,text) to service_role;

-- Extend the same private, single-use, provider-verified draft path. One
-- stage at most per update. Existing link retirement and expiry still apply.
create or replace function fb_starter.receive_family_starter(p_code text,p_topics text[]) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if p_code is null or p_code !~ '^[0-9a-f]{32}$' or p_topics is null or array_ndims(p_topics) is distinct from 1
    or cardinality(p_topics) not between 1 and 15
    or (select count(*) from unnest(p_topics) t where t in ('acceptance','admission','transition','aftercare'))>1
    or (select count(distinct t) from unnest(p_topics) t)<>cardinality(p_topics)
    or not p_topics <@ array['alignment','boundaries','money','support','home','conversation','continuity','enabling','communication','preparation','expectations','discharge','personal','accountability','acceptance','admission','transition','aftercare']
    then return false; end if;
  update fb_starter.drafts d set topics=p_topics,code_hash=null,received_at=clock_timestamp(),
    expires=clock_timestamp()+interval '24 hours'
  from public.family_links l, public.org_staff s
  where d.code_hash=sha256(convert_to(p_code,'UTF8')) and d.expires>clock_timestamp()
    and d.link_id=l.id and d.staff_id=s.id and s.org_id=l.org_id and s.status='active'
    and l.status='active' and l.kind='ongoing' and l.scopes @> '{"plan":true}'
    and (l.expires_at is null or l.expires_at>clock_timestamp());
  return found;
end $$;
revoke all on function fb_starter.receive_family_starter(text,text[]) from public,anon,authenticated,service_role;
commit;
