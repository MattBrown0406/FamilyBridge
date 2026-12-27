begin;
create or replace function public.receive_family_starter(p_code text,p_topics text[]) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if p_code is null or p_code !~ '^[0-9a-f]{32}$' or p_topics is null or array_ndims(p_topics) is distinct from 1
    or cardinality(p_topics) not between 1 and 14
    or (select count(distinct t) from unnest(p_topics) t)<>cardinality(p_topics)
    or not p_topics <@ array['alignment','boundaries','money','support','home','conversation','continuity','enabling','communication','preparation','expectations','discharge','personal','accountability']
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
revoke all on function public.receive_family_starter(text,text[]) from public,anon,authenticated;
grant execute on function public.receive_family_starter(text,text[]) to service_role;

-- Optional return of aggregate task counts. This permission lives independently of the draft.
create table fb_starter.progress(
 link_id uuid references public.family_links(id) on delete cascade,
 staff_id uuid references public.org_staff(id) on delete cascade,
 requested_at timestamptz not null default now(), paired_at timestamptz,
 expires timestamptz not null, code_hash bytea unique, key_hash bytea unique,
 primary key(link_id,staff_id),check((code_hash is null)<>(key_hash is null))
);
revoke all on fb_starter.progress from public,anon,authenticated,service_role;
alter table fb_starter.progress enable row level security;
create or replace function fb_starter.retire() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='family_links' then
    delete from fb_starter.drafts where link_id=old.id;
    delete from fb_starter.progress where link_id=old.id;
  else
    delete from fb_starter.drafts where staff_id=old.id;
    delete from fb_starter.progress where staff_id=old.id;
  end if;
  return new;
end $$;

create function public.manage_rf_progress(p_link uuid,p_action text,p_authorized boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare org uuid; staff uuid; token text; result jsonb;
begin
 select org_id into strict org from public.family_links where id=p_link and status='active' and kind='ongoing'
  and (expires_at is null or expires_at>now()) and scopes @> '{"plan":true}' for share;
 select id into strict staff from public.org_staff where org_id=org and user_id=auth.uid() and status='active' for share;
 delete from fb_starter.progress where expires<=now();
 if p_action='stop' then
   delete from fb_starter.progress where link_id=p_link and staff_id=staff;
   return '{}'::jsonb;
 elsif p_action='issue' and p_authorized is true then
   token:=replace(gen_random_uuid()::text,'-','');
   insert into fb_starter.progress(link_id,staff_id,code_hash,expires)
    values(p_link,staff,sha256(convert_to(token,'UTF8')),now()+interval '10 minutes')
    on conflict(link_id,staff_id) do update set requested_at=now(),code_hash=excluded.code_hash,expires=excluded.expires,paired_at=null,key_hash=null;
   return jsonb_build_object('code',token,'expires',now()+interval '10 minutes');
 elsif p_action='read' then
   select jsonb_build_object('expires',expires,'paired',paired_at is not null) into result from fb_starter.progress where link_id=p_link and staff_id=staff;
   return coalesce(result,'{}');
 end if;
 raise exception 'Confirm separate permission';
end $$;
revoke all on function public.manage_rf_progress(uuid,text,boolean) from public,anon;
grant execute on function public.manage_rf_progress(uuid,text,boolean) to authenticated;

create function public.exchange_rf_progress(p_action text,p_token text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 key_digest bytea:=sha256(convert_to(p_token,'UTF8')); fresh text; rowdata fb_starter.progress; fam uuid; org uuid; result jsonb;
begin
 if p_token is null or p_token !~ '^[a-f0-9]{32}$' then return null; end if;
 select p.* into rowdata from fb_starter.progress p join public.family_links l on l.id=p.link_id
 join public.org_staff s on s.id=p.staff_id and s.org_id=l.org_id
 where p.expires>now() and s.status='active' and l.status='active' and l.kind='ongoing' and l.scopes @> '{"plan":true}'
 and (l.expires_at is null or l.expires_at>now())
 and ((p_action='pair' and p.code_hash=key_digest) or (p_action in ('read','stop') and p.key_hash=key_digest))
 for update of p;
 if not found then return null; end if;
 if p_action='stop' then delete from fb_starter.progress where key_hash=key_digest; return '{"stopped":true}'; end if;
 if p_action='pair' then
   fresh:=replace(gen_random_uuid()::text,'-','');
   update fb_starter.progress set key_hash=sha256(convert_to(fresh,'UTF8')),code_hash=null,paired_at=now(),expires=now()+interval '30 days' where code_hash=key_digest;
   return jsonb_build_object('key',fresh,'expires',now()+interval '30 days');
 end if;
 select family_id,org_id into strict fam,org from public.family_links where id=rowdata.link_id;
 select jsonb_build_object('total',count(*),'completed',count(done_at),
   'overdue',count(*) filter(where done_at is null and due_day<current_date),'expires',rowdata.expires,'asOf',now()) into result
 from public.care_tasks where org_id=org and family_id=fam and created_by_staff_id=rowdata.staff_id and created_at>=rowdata.requested_at;
 return result;
end $$;
revoke all on function public.exchange_rf_progress(text,text) from public,anon,authenticated;
grant execute on function public.exchange_rf_progress(text,text) to service_role;

create function public.dismiss_rf_task(p_link uuid,p_topic text,p_expires timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare state jsonb; staff uuid;
begin
 state:=public.family_starter(p_link,'read');
 if (state->>'expires')::timestamptz is distinct from p_expires or not coalesce((state->'topics') ? p_topic,false) then raise exception 'Refresh draft'; end if;
 select s.id into strict staff from public.org_staff s join public.family_links l on l.org_id=s.org_id where l.id=p_link and s.user_id=auth.uid() and s.status='active';
 update fb_starter.drafts set topics=array_remove(topics,p_topic) where link_id=p_link and staff_id=staff and expires=p_expires and expires>now();
 delete from fb_starter.drafts where link_id=p_link and staff_id=staff and cardinality(topics)=0;
 return public.family_starter(p_link,'read');
end $$;
revoke all on function public.dismiss_rf_task(uuid,text,timestamptz) from public,anon;
grant execute on function public.dismiss_rf_task(uuid,text,timestamptz) to authenticated;
commit;
