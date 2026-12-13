-- Keep the old visit for history. The INSERT and the guarded status change commit together.
alter table public.appointments add column if not exists replaces_id uuid references public.appointments(id) on delete set null;
create unique index if not exists one_replacement on public.appointments(replaces_id) where replaces_id is not null;

create or replace function public.link_replacement_visit() returns trigger
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if tg_op = 'UPDATE' then
    if new.replaces_id is distinct from old.replaces_id and new.replaces_id is not null then
      raise exception 'Cannot relink an existing appointment';
    end if;
    return new;
  end if;
  if new.replaces_id is null then return new; end if;
  if new.status <> 'upcoming' or new.id = new.replaces_id then raise exception 'Invalid replacement'; end if;
  -- Run as the caller so the same membership and check-in rules apply to both visits.
  update public.appointments set status = 'rescheduled'
    where id = new.replaces_id and family_id = new.family_id and member_id = new.member_id
      and status = 'upcoming' and at <> new.at;
  if not found then raise exception 'Appointment changed or unavailable'; end if;
  return new;
end $$;
drop trigger if exists link_replacement_visit on public.appointments;
create trigger link_replacement_visit after insert or update of replaces_id on public.appointments
for each row execute function public.link_replacement_visit();

-- The token, not the family, owns this setting. Claim it and set privacy in the same transaction.
alter table public.push_tokens add column if not exists private_previews boolean not null default false;
create or replace function public.claim_push_with_privacy(p_token text, p_platform text, p_locale text, p_private boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.claim_push_token(p_token, p_platform, p_locale);
  update public.push_tokens set private_previews = p_private where token = p_token and user_id = auth.uid();
end $$;
revoke all on function public.claim_push_with_privacy(text,text,text,boolean) from public, anon;
grant execute on function public.claim_push_with_privacy(text,text,text,boolean) to authenticated;
