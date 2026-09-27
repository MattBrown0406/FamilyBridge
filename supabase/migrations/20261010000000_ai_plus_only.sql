-- AI features are part of Family Plus (own subscription, or included by a practice on a paid plan).
-- The professional AI Assistant is for practices on a paid plan.

-- True if the signed-in person belongs to at least one family with Family Plus.
create or replace function public.user_has_plus()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(bool_or(family_is_premium(family_id)), false)
  from family_members where user_id = auth.uid() and status = 'active';
$$;
revoke all on function public.user_has_plus() from public, anon;
grant execute on function public.user_has_plus() to authenticated;

-- Daily Family Insights only for Plus families (it's an AI feature).
create or replace function public.families_needing_insights(p_limit int default 40)
returns table (family_id uuid) language sql stable security definer set search_path = public as $$
  with last as (select f.id, coalesce(max(i.created_at), 'epoch'::timestamptz) at from families f
                left join family_insights i on i.family_id = f.id
                where f.insights_enabled
                group by f.id)
  select l.id from last l
  where l.at < now() - interval '20 hours'
    and family_is_premium(l.id)
    and (exists (select 1 from chat_messages c where c.family_id = l.id and c.at > l.at)
      or exists (select 1 from conversation_logs v where v.family_id = l.id and v.created_at > l.at)
      or exists (select 1 from check_ins k where k.family_id = l.id and k.day > (l.at)::date)
      or exists (select 1 from drug_tests d where d.family_id = l.id and d.created_at > l.at))
    and exists (select 1 from family_members m where m.family_id = l.id and m.status = 'active' and m.role <> 'recovery' and m.user_id is not null)
  order by l.at
  limit p_limit;
$$;
revoke all on function public.families_needing_insights(int) from public, anon, authenticated;
