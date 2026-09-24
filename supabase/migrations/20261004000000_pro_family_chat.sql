-- Professionals in family chat: a practice the family shares "Family chat" with can read it (already)
-- and now post and reply in it. Their messages are labeled with the professional and practice,
-- go through the same respect filter, and are announced to the family.

alter table public.chat_messages add column if not exists sender_staff_id uuid references public.org_staff(id) on delete set null;
alter table public.chat_messages add column if not exists org_id uuid references public.organizations(id) on delete set null;
alter table public.chat_messages add column if not exists reply_to uuid references public.chat_messages(id) on delete set null;

create or replace function public.guard_chat_message()
returns trigger language plpgsql security definer set search_path = public as $$
declare so uuid;
begin
  if new.sender_staff_id is not null then
    -- A professional posting as themselves, in a family that shares chat with their practice.
    select org_id into so from org_staff where id = new.sender_staff_id and user_id = auth.uid() and status = 'active';
    if so is null then raise exception 'you can only post as yourself'; end if;
    if not exists (select 1 from family_links l where l.family_id = new.family_id and l.org_id = so and l.status = 'active'
                   and (l.expires_at is null or l.expires_at > now()) and coalesce((l.scopes ->> 'chat')::boolean, false)) then
      raise exception 'this family has not shared chat with your practice';
    end if;
    new.org_id := so;
    new.member_id := null;
    new.kind := 'message';
  elsif new.member_id is null then
    if new.kind <> 'pause' then raise exception 'system messages are pause notices only'; end if;
    new.org_id := null;
  elsif new.member_id <> my_member_id(new.family_id) then
    raise exception 'you can only post as yourself';
  else
    new.org_id := null;
  end if;
  if new.reply_to is not null and not exists (select 1 from chat_messages m where m.id = new.reply_to and m.family_id = new.family_id) then
    new.reply_to := null;
  end if;
  if new.kind = 'message' and chat_is_abusive(new.text) then
    raise exception 'blocked by the family respect filter';
  end if;
  new.at := now();
  return new;
end $$;

drop policy if exists chat_pro_insert on public.chat_messages;
create policy chat_pro_insert on public.chat_messages for insert with check (
  sender_staff_id is not null and member_id is null and public.pro_can_view(family_id, 'chat'));

-- Tell the family when their professional posts in the chat.
create or replace function public.alert_pro_chat()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.sender_staff_id is not null then
    perform call_edge('notify', jsonb_build_object('event', 'pro_chat', 'id', new.id, 'internal', true));
  end if;
  return new;
end $$;
drop trigger if exists alert_pro_chat on public.chat_messages;
create trigger alert_pro_chat after insert on public.chat_messages for each row execute function public.alert_pro_chat();
