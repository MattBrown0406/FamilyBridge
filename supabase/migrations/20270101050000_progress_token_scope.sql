-- A hosted staff table may also have a digest column. Keep the token hash unambiguous.
create or replace function public.exchange_rf_progress(p_action text,p_token text,p_subject text,p_proof text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid; org uuid; result jsonb; v_transfer_hash bytea:=sha256(convert_to(p_token,'UTF8'));
begin
  select s.user_id,s.org_id into uid,org from fb_starter.progress p
    join public.org_staff s on s.id=p.staff_id and s.status='active'
    where p.expires>now() and ((p_action='pair' and p.code_hash=v_transfer_hash)
      or (p_action in ('read','stop') and p.key_hash=v_transfer_hash)) for share of s;
  if not found or not fb_starter.matches_provider(uid,org,p_subject,p_proof,p_token,p_action) then return null; end if;
  result:=fb_starter.exchange_rf_progress(p_action,p_token);
  if p_action='pair' and result is not null then perform fb_starter.bind_provider(uid,p_subject); end if;
  return result;
end $$;
