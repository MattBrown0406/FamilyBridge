-- Professional-side fixes from the December 2 deep audit. No new tables, columns or functions: five functions are
-- redefined with the same signatures and grants.
--
--   1) Reviews: the rule everywhere (20261123000000's header, save_review's refusal, the app's words) was "a
--      professional who has worked with your family for two weeks, or whose care has ended". The query asked for two
--      weeks of connection on ended care too, so care that ended sooner (an intervention done in nine days) could
--      never be reviewed. Ended care now counts however long it lasted, once that professional really worked with
--      the family here: a session they attended, or a message from them. Being the family's responsible person is
--      not enough for care that ended inside two weeks: a one-person practice is given that the moment a family
--      connects (fill_sole_lead), so "connect, end, review" would have opened a review seconds after connecting.
--   2) A handoff accepted without switches (an older app, or the app's own fallback) copied the sending practice's
--      switches. A practice that pays for the family is saved with every switch off (it sees the family by its
--      licence), so the next practice got a file with everything locked. From a paying sender it starts from the usual
--      defaults; the app does the same when it shows the switches (handoffStartScopes).
--   3) Intake answers went through the family respect filter: a helper answering the intake's own safety question with
--      what was said to them ("he called me a ...") had the whole form refused. Only the practice (and the helper)
--      reads an intake, and it has to be able to hold what happened, as an urgent message to a practice already does
--      (guard_care_message). Requests for help in the directory keep the filter: they are a first message to someone
--      the family doesn't work with yet, and the app now says which words before sending.
--   4) The monthly directory email went to every practice with a listing row, also one still waiting for review,
--      turned down, or on a plan that ended, each told it was "viewed 0 times". It now counts only listings families
--      can find now, or that were shown or asked for help during the month.

/* ---------- 1) Reviews once care has ended ---------- */
-- As 20261126000000, with the link rule: connected two weeks (now, or for two weeks before it ended), or care that
-- has ended sooner. Ended care is a revoked ongoing link, or the ended care an SOS row still carries (the family's
-- practice was the crisis line; start_crisis_session keeps it in care_ended_at, and how long that care lasted is no
-- longer on the row). An SOS session alone is never care to review.
-- Who "actually worked with the family": someone who held a session the family attended, or wrote to the family (a
-- care message, or in the family chat), whatever the link. The family's responsible person counts too, but only on a
-- link of two weeks: lead_staff_id is filled in by itself for a one-person practice (fill_sole_lead), so on care
-- that ended sooner it says nothing about work done.
create or replace function public.reviewable_professionals(p_family uuid)
returns table (staff_id uuid, staff_name text, staff_title text, org_id uuid, org_name text, review_id uuid, rating int, body text, state text)
language sql stable security definer set search_path = public as $$
  with me as (
    select m.* from family_members m where m.id = my_member_id(p_family) and m.role not in ('recovery', 'professional')
  ),
  links as (
    select l.*,
           coalesce(coalesce(l.kind, 'ongoing') = 'ongoing'
                    and ((l.status = 'active' and coalesce(l.connected_at, l.created_at) <= now() - interval '14 days')
                         or (l.status = 'revoked' and l.revoked_at - coalesce(l.connected_at, l.created_at) >= interval '14 days')), false) as two_weeks
      from family_links l, me
     where l.family_id = p_family
       and ((coalesce(l.kind, 'ongoing') = 'ongoing'
             and ((l.status = 'active' and coalesce(l.connected_at, l.created_at) <= now() - interval '14 days')
                  or l.status = 'revoked'))
            or (l.kind = 'crisis' and l.care_ended_at is not null))
  )
  select s.id, s.name, s.title, o.id, coalesce(nullif(trim(o.brand_name), ''), o.name), r.id, r.rating, r.body, r.state
    from links l
    join org_staff s on s.org_id = l.org_id and s.user_id is not null
    join organizations o on o.id = l.org_id
    left join pro_reviews r on r.staff_id = s.id and r.member_id = (select id from me)
   where not exists (select 1 from org_staff x where x.org_id = l.org_id and x.user_id = auth.uid())
     and ((l.two_weeks and l.lead_staff_id = s.id)
          or exists (select 1 from care_sessions c where c.family_id = p_family and c.staff_id = s.id and c.status = 'attended')
          or exists (select 1 from care_messages m where m.family_id = p_family and m.sender_staff_id = s.id)
          or exists (select 1 from chat_messages m where m.family_id = p_family and m.sender_staff_id = s.id))
$$;
revoke all on function public.reviewable_professionals(uuid) from public, anon;
grant execute on function public.reviewable_professionals(uuid) to authenticated;

-- save_review, as 20261123000000, with a refusal that says the rule as it is now. It begins as before, so every build's
-- own words for it (src/lib/errors.ts matches on the beginning) still show.
create or replace function public.save_review(p_family uuid, p_staff uuid, p_rating int, p_body text, p_state text)
returns uuid language plpgsql security definer set search_path = public as $$
declare m family_members; s org_staff; rid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if not exists (select 1 from reviewable_professionals(p_family) x where x.staff_id = p_staff) then
    raise exception 'you can review a professional who has worked with your family for two weeks, or whose care has ended after a session or a message from them';
  end if;
  select * into m from family_members where id = my_member_id(p_family);
  select * into s from org_staff where id = p_staff;
  if p_rating is null or p_rating < 1 or p_rating > 5 then raise exception 'a rating is 1 to 5 stars'; end if;
  if chat_is_abusive(coalesce(p_body, '')) then raise exception 'blocked by the family respect filter'; end if;
  insert into pro_reviews (staff_id, org_id, family_id, member_id, rating, body, display_name, state)
  values (s.id, s.org_id, p_family, m.id, p_rating, left(btrim(coalesce(p_body, '')), 1000),
          left(coalesce(nullif(split_part(btrim(m.name), ' ', 1), ''), 'A family member'), 40),
          case when upper(btrim(coalesce(p_state, ''))) = any(us_states()) then upper(btrim(p_state)) end)
  on conflict (member_id, staff_id) do update set rating = excluded.rating, body = excluded.body, state = excluded.state,
    display_name = excluded.display_name, updated_at = now()
  returning id into rid;
  return rid;
end $$;
revoke all on function public.save_review(uuid, uuid, int, text, text) from public, anon;
grant execute on function public.save_review(uuid, uuid, int, text, text) to authenticated;

/* ---------- 2) A handoff from a paying practice starts the next one from the defaults ---------- */
-- As 20261102000000, with the fallback for a call that sends no switches: the sending practice's own, unless it pays
-- for the family (an ongoing link to a practice on a paid plan: its switches are saved off), then the defaults.
create or replace function public.decide_handoff(p_handoff uuid, p_accept boolean, p_scopes jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare h record; scopes jsonb; lid uuid;
begin
  select * into h from care_handoffs where id = p_handoff for update;
  if h.id is null or h.status <> 'pending' then raise exception 'not pending'; end if;
  if not is_family_approver(h.family_id) then raise exception 'only a parent or partner can decide'; end if;

  if not coalesce(p_accept, false) then
    update care_handoffs set status = 'declined', decided_by = my_member_id(h.family_id), decided_at = now() where id = h.id;
    return null;
  end if;

  -- An invite to a practice the family is already a client of changes nothing (scopes stay as the family set them).
  if h.kind = 'invite' then
    select id into lid from family_links
     where family_id = h.family_id and org_id = h.to_org and status = 'active' and kind = 'ongoing';
    if lid is not null then
      update care_handoffs set status = 'cancelled', decided_at = now() where id = h.id;
      return lid;
    end if;
  end if;

  perform assert_org_capacity(h.to_org, h.family_id);
  scopes := coalesce(p_scopes,
            (select l.scopes from family_links l where l.family_id = h.family_id and l.org_id = h.from_org
                and not (coalesce(l.kind, 'ongoing') = 'ongoing' and org_plan_active(l.org_id))),
            '{"money":true,"meetings":true,"appointments":true,"meds":true,"tests":true,"plan":true,"checkins":true,"chat":false}'::jsonb);
  insert into family_links(family_id, org_id, status, kind, scopes, connected_by)
  values (h.family_id, h.to_org, 'active', 'ongoing', scopes, my_member_id(h.family_id))
  on conflict (family_id, org_id) do update set status = 'active', kind = 'ongoing', expires_at = null, scopes = excluded.scopes,
    revoked_at = null, ended_by = null, end_note = null, connected_by = excluded.connected_by,
    connected_at = case when family_links.status = 'active' and family_links.kind = 'ongoing' and family_links.expires_at is null then family_links.connected_at else now() end,
    ai_allowed = case when family_links.status = 'active' and family_links.kind = 'ongoing' and family_links.expires_at is null then family_links.ai_allowed else false end
  returning id into lid;

  if h.include_history and h.from_org is not null then
    -- The sending practice's own history…
    insert into care_history_access(family_id, org_id, source_org, source_org_name, include_notes, handoff_id, granted_at, notes_granted_at)
    values (h.family_id, h.to_org, h.from_org, h.from_org_name, h.include_notes, h.id, now(), case when h.include_notes then now() end)
    on conflict (family_id, org_id, source_org) do update set include_notes = care_history_access.include_notes or excluded.include_notes,
      handoff_id = excluded.handoff_id, granted_at = now(),
      notes_granted_at = case when excluded.include_notes then now() else care_history_access.notes_granted_at end;
    -- …and everything it had inherited, so the whole journey follows the family.
    insert into care_history_access(family_id, org_id, source_org, source_org_name, include_notes, handoff_id, granted_at, notes_granted_at)
    select a.family_id, h.to_org, a.source_org, a.source_org_name, a.include_notes and h.include_notes, h.id, a.granted_at,
           case when a.include_notes and h.include_notes then a.notes_granted_at end
    from care_history_access a where a.family_id = h.family_id and a.org_id = h.from_org and a.source_org <> h.to_org
    -- Already held (inherited earlier, or directly from that practice): a new handoff is new consent, so it can
    -- widen what's held up to the sending practice's own cut-offs (and add notes when both share them), never less.
    on conflict (family_id, org_id, source_org) do update set include_notes = care_history_access.include_notes or excluded.include_notes,
      granted_at = greatest(care_history_access.granted_at, excluded.granted_at),
      notes_granted_at = greatest(care_history_access.notes_granted_at, excluded.notes_granted_at);
  end if;

  if h.end_my_care then
    update family_links set status = 'revoked', revoked_at = now(), ended_by = 'handoff'
    where family_id = h.family_id and org_id = h.from_org and status = 'active' and kind = 'ongoing';
  end if;

  update care_handoffs set status = 'accepted', decided_by = my_member_id(h.family_id), decided_at = now() where id = h.id;
  -- The family is now that practice's client: an invite from it still pending is answered.
  update care_handoffs set status = 'cancelled', decided_at = now()
   where family_id = h.family_id and to_org = h.to_org and kind = 'invite' and status = 'pending' and id <> h.id;
  perform call_edge('notify', jsonb_build_object('event', 'handoff_accepted', 'id', h.id, 'internal', true));
  return lid;
end $$;

/* ---------- 3) Intake answers aren't held by the respect filter ---------- */
-- As 20261124000000, without the filter on the answers (the practice's own agreement and policy keep theirs, in
-- save_intake_template). Everything else is unchanged: family helpers only, a live ongoing connection, the version
-- they read, a typed name, answers to this intake's questions only, up to 2,000 characters each.
create or replace function public.submit_intake(p_family uuid, p_org uuid, p_answers jsonb, p_signed_name text, p_version int)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid; t intake_templates; rid uuid; a jsonb := '{}'::jsonb; q jsonb;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  me := my_member_id(p_family);
  if me is null or not is_family_helper(p_family) or i_am_family_professional(p_family) then raise exception 'only family helpers fill in the intake'; end if;
  if not exists (select 1 from family_links where family_id = p_family and org_id = p_org and coalesce(kind, 'ongoing') = 'ongoing'
                   and status = 'active' and (expires_at is null or expires_at > now())) then
    raise exception 'your family is not connected with this practice';
  end if;
  select * into t from intake_templates where org_id = p_org;
  if t.org_id is null then raise exception 'this practice has no intake'; end if;
  if p_version is distinct from t.version then raise exception 'the intake changed while you were filling it in; look it over again'; end if;
  if btrim(coalesce(p_signed_name, '')) = '' or char_length(btrim(p_signed_name)) < 2 then raise exception 'type your full name to sign'; end if;
  -- Only answers to this intake's questions, as text up to 2,000 characters each.
  for q in select * from jsonb_array_elements(t.questions) loop
    if jsonb_typeof(p_answers -> (q->>'id')) = 'string' and btrim(p_answers ->> (q->>'id')) <> '' then
      a := a || jsonb_build_object(q->>'id', left(btrim(p_answers ->> (q->>'id')), 2000));
    end if;
  end loop;
  insert into intake_responses (org_id, family_id, member_id, version, questions, answers, agreement, policy, signed_name)
  values (p_org, p_family, me, t.version, t.questions, a, t.agreement, t.policy, left(btrim(p_signed_name), 120))
  on conflict (org_id, member_id) do update set version = excluded.version, questions = excluded.questions, answers = excluded.answers,
    agreement = excluded.agreement, policy = excluded.policy, signed_name = excluded.signed_name, signed_at = now()
  returning id into rid;
  return rid;
end $$;
revoke all on function public.submit_intake(uuid, uuid, jsonb, text, int) from public, anon;
grant execute on function public.submit_intake(uuid, uuid, jsonb, text, int) to authenticated;

/* ---------- 4) The monthly directory email: listings families could find, or did ---------- */
-- As 20261123000000, for fewer rows: a listing families can find now (listing_live: approved, its practice paying,
-- of a kind that lists and with room, its professional still active), or one that was shown to a family or asked for
-- help during the month (a practice that filled up, paused or let its plan end part-way still hears what the month
-- brought). A listing waiting for review or turned down has neither. The pro-monthly function reads the same columns
-- and needs no redeploy.
create or replace function public.pro_monthly_items(p_from date, p_to date)
returns table (org_id uuid, org_name text, staff_id uuid, staff_name text, views int, families int, accepted int)
language sql stable security definer set search_path = public as $$
  with counted as (
    select l as listing, l.org_id, coalesce(nullif(trim(o.brand_name), ''), o.name) as org_name, l.staff_id, s.name as staff_name,
           (select count(*) from listing_views v where v.staff_id = l.staff_id and v.day >= p_from and v.day < p_to)::int as views,
           (select count(distinct r.family_id) from directory_requests r where r.staff_id = l.staff_id and r.created_at >= p_from and r.created_at < p_to)::int as families,
           (select count(distinct r.family_id) from directory_requests r where r.staff_id = l.staff_id and r.created_at >= p_from and r.created_at < p_to and r.status = 'accepted')::int as accepted
      from pro_listings l join organizations o on o.id = l.org_id join org_staff s on s.id = l.staff_id
  )
  select c.org_id, c.org_name, c.staff_id, c.staff_name, c.views, c.families, c.accepted
    from counted c
   where c.views > 0 or c.families > 0 or listing_live(c.listing)
$$;
revoke all on function public.pro_monthly_items(date, date) from public, anon, authenticated;
grant execute on function public.pro_monthly_items(date, date) to service_role;
