-- A private staging area, never a family task. One outstanding code/draft per
-- professional and ongoing link. No originating case ID or assessment content.
begin;
create schema if not exists fb_starter;
revoke all on schema fb_starter from public,anon,authenticated,service_role;
create table fb_starter.drafts (
  link_id uuid not null references public.family_links(id) on delete cascade,
  staff_id uuid not null references public.org_staff(id) on delete cascade,
  code_hash bytea unique, expires timestamptz not null,
  topics text[], received_at timestamptz,
  primary key(link_id,staff_id),
  check ((topics is null) = (code_hash is not null))
);
create index starter_expiry on fb_starter.drafts(expires);
create index starter_staff on fb_starter.drafts(staff_id);
alter table fb_starter.drafts enable row level security;

create function fb_starter.retire() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='family_links' then delete from fb_starter.drafts where link_id=old.id;
  else delete from fb_starter.drafts where staff_id=old.id; end if;
  return new;
end $$;
revoke all on function fb_starter.retire() from public,anon,authenticated;
create trigger retire_starter after update on public.family_links for each row
  when ((old.status,old.kind,old.connected_at,old.org_id,old.family_id,old.expires_at,old.scopes->'plan') is distinct from
        (new.status,new.kind,new.connected_at,new.org_id,new.family_id,new.expires_at,new.scopes->'plan'))
  execute function fb_starter.retire();
create trigger retire_starter_staff after update on public.org_staff for each row
  when ((old.user_id,old.org_id,old.status) is distinct from (new.user_id,new.org_id,new.status))
  execute function fb_starter.retire();

create function public.family_starter(p_link uuid,p_action text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  org uuid; staff uuid; token text; result jsonb;
begin
  select org_id into strict org from public.family_links where id=p_link and status='active'
    and kind='ongoing' and (expires_at is null or expires_at>clock_timestamp())
    and scopes @> '{"plan":true}' for share;
  select id into strict staff from public.org_staff where org_id=org and user_id=auth.uid() and status='active' for share;
  delete from fb_starter.drafts where expires<=clock_timestamp();
  if p_action='clear' then
    delete from fb_starter.drafts where link_id=p_link and staff_id=staff;
    return '{}'::jsonb;
  elsif p_action='issue' then
    token:=replace(gen_random_uuid()::text,'-','');
    insert into fb_starter.drafts(link_id,staff_id,code_hash,expires)
      values(p_link,staff,sha256(convert_to(token,'UTF8')),clock_timestamp()+interval '10 minutes')
      on conflict(link_id,staff_id) do update set code_hash=excluded.code_hash, expires=excluded.expires
      where fb_starter.drafts.topics is null;
    if not found then raise exception 'Review the existing draft first'; end if;
    return jsonb_build_object('code',token);
  elsif p_action='read' then
    select jsonb_build_object('topics',topics,'expires',expires) into result from fb_starter.drafts
      where link_id=p_link and staff_id=staff and expires>clock_timestamp();
    return coalesce(result,'{}'::jsonb);
  end if;
  raise exception 'Unknown operation';
end $$;
revoke all on function public.family_starter(uuid,text) from public,anon,authenticated;
grant execute on function public.family_starter(uuid,text) to authenticated;

create function public.receive_family_starter(p_code text,p_topics text[]) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if p_code is null or p_code !~ '^[0-9a-f]{32}$' or p_topics is null or array_ndims(p_topics) is distinct from 1
    or cardinality(p_topics) not between 1 and 7
    or (select count(distinct t) from unnest(p_topics) t)<>cardinality(p_topics)
    or not p_topics <@ array['alignment','boundaries','money','support','home','conversation','continuity']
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
commit;
