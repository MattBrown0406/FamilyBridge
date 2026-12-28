begin;
-- Private preparation before the first family member joins. A reference is
-- a display label, never a credential. No case IDs or participant information.
create table fb_starter.pending_groups (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.org_staff(id) on delete cascade,
  provider uuid not null references fb_starter.accounts(user_id) on delete cascade,
  case_tag text not null check (case_tag ~ '^[0-9a-f]{64}$'),
  topics text[] not null, expires timestamptz not null default now()+interval '7 days',
  unique(provider,case_tag)
);
alter table fb_starter.pending_groups enable row level security;
revoke all on fb_starter.pending_groups from public,anon,authenticated,service_role;
create function fb_starter.retire_groups() returns trigger language plpgsql security definer set search_path='' as $$
begin
 delete from fb_starter.pending_groups where staff_id=old.id;
 return new;
end $$;
revoke all on function fb_starter.retire_groups() from public,anon,authenticated,service_role;
create trigger retire_rf_groups after update on public.org_staff for each row
 when ((old.user_id,old.org_id,old.status) is distinct from (new.user_id,new.org_id,new.status))
 execute function fb_starter.retire_groups();

create function public.start_rf_group(p_nonce text,p_subject text,p_proof text,p_practice text,p_tag text,p_topics text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare person record; g fb_starter.pending_groups;
begin
 if p_nonce is null or p_nonce !~ '^[0-9a-f]{32}$' or p_tag is null or p_tag !~ '^[0-9a-f]{64}$'
    or p_proof is null or p_proof !~ '^[0-9a-f]{64}$' or p_topics is null or array_ndims(p_topics) is distinct from 1
    or cardinality(p_topics) not between 1 and 14 or (select count(distinct v) from unnest(p_topics) v)<>cardinality(p_topics)
    or not p_topics <@ array['alignment','boundaries','money','support','home','conversation','continuity','enabling','communication','preparation','expectations','discharge','personal','accountability']
   then return null; end if;
 begin
   select o.id,o.connect_code,s.user_id,s.id as staff into strict person
   from public.org_staff s join public.organizations o on o.id=s.org_id
   where s.status='active' and (p_practice is null or o.connect_code=p_practice) and public.org_plan_active(o.id)
    and fb_starter.email_tag(fb_starter.verified_address(s.user_id),p_nonce)=p_proof for share of o,s;
 exception when no_data_found or too_many_rows then return null;
 end;
 if not fb_starter.matches_provider(person.user_id,person.id,p_subject,p_proof,p_nonce,'group') then return null; end if;
 perform fb_starter.bind_provider(person.user_id,p_subject);
 delete from fb_starter.pending_groups where expires<=clock_timestamp();
 insert into fb_starter.pending_groups(staff_id,provider,case_tag,topics)
 values(person.staff,person.user_id,p_tag,p_topics) on conflict(provider,case_tag) do nothing;
 select * into g from fb_starter.pending_groups where provider=person.user_id and case_tag=p_tag and staff_id=person.staff;
 if not found then return null; end if;
 return jsonb_build_object('reference',upper(left(g.id::text,8)), 'expires',g.expires,
   'code',case when not public.org_at_capacity(person.id) then person.connect_code end,
   'unchanged',g.topics is distinct from p_topics);
end $$;
revoke all on function public.start_rf_group(text,text,text,text,text,text[]) from public,anon,authenticated;
grant execute on function public.start_rf_group(text,text,text,text,text,text[]) to service_role;

create function public.rf_groups(p_org uuid,p_action text,p_group uuid default null,p_link uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); staff uuid; g fb_starter.pending_groups;
begin
 select id into strict staff from public.org_staff where org_id=p_org and user_id=uid and status='active' for share;
 if p_action='discard' then
   delete from fb_starter.pending_groups where id=p_group and provider=uid and staff_id=staff;
   return jsonb_build_object('ok',found);
 end if;
 if public.org_plan_active(p_org) is not true or fb_starter.verified_address(uid) is null then return null; end if;
 if p_action='list' then
   return coalesce((select jsonb_agg(jsonb_build_object('id',id,'reference',upper(left(id::text,8)),
    'expires',expires,'topics',topics) order by expires)
     from fb_starter.pending_groups where staff_id=staff and provider=uid and expires>now()),'[]'::jsonb);
 end if;
 if p_action is distinct from 'attach' then return null; end if;
 perform fb_starter.require_provider(p_link);
 perform 1 from public.family_links where id=p_link and org_id=p_org and kind='ongoing' and status='active'
   and scopes @> '{"plan":true}' and (expires_at is null or expires_at>clock_timestamp()) for share;
 if not found then return null; end if;
 select * into g from fb_starter.pending_groups where id=p_group and provider=uid and staff_id=staff
   and expires>clock_timestamp() for update;
 if not found then return null; end if;
 insert into fb_starter.drafts(link_id,staff_id,topics,received_at,expires)
 values(p_link,staff,g.topics,clock_timestamp(),clock_timestamp()+interval '24 hours')
 on conflict(link_id,staff_id) do update set code_hash=null,topics=excluded.topics,
    received_at=excluded.received_at,expires=excluded.expires where fb_starter.drafts.expires<=clock_timestamp();
 if not found then return null; end if;
 delete from fb_starter.pending_groups where id=g.id;
 return jsonb_build_object('ok',true);
end $$;
revoke all on function public.rf_groups(uuid,text,uuid,uuid) from public,anon,service_role;
grant execute on function public.rf_groups(uuid,text,uuid,uuid) to authenticated;
commit;
