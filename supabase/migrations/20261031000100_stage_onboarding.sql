-- Stage-first onboarding: at sign-up the family says where their loved one is (still using / in treatment / in
-- recovery: the existing families.stage) and what's hardest right now (focus). The app lands them on one first step
-- on Today until someone finishes or dismisses it (first_step_done_at).

alter table public.families add column if not exists focus text
  check (focus is null or focus in ('safety', 'treatment', 'talking', 'money', 'boundaries', 'relapse', 'myself'));
alter table public.families add column if not exists first_step_done_at timestamptz;

-- Same as 20261014000000_family_safety, plus: only family helpers change focus and the first step.
create or replace function public.guard_family_update()
returns trigger language plpgsql as $$
begin
  -- Only direct app writes are checked (security-definer RPCs and the service role run as other roles).
  if current_user in ('authenticated', 'anon') then
    if new.insights_enabled is distinct from old.insights_enabled or new.insights_enabled_by is distinct from old.insights_enabled_by then
      raise exception 'use set_insights_enabled to change Family Insights';
    end if;
    if not is_family_approver(old.id)
       and (new.finance_rules is distinct from old.finance_rules or new.name is distinct from old.name or new.invite_code is distinct from old.invite_code
            or new.radar_shared is distinct from old.radar_shared) then
      raise exception 'only a parent or partner can change family settings';
    end if;
    if not is_family_helper(old.id)
       and (new.stage is distinct from old.stage or new.program_started_at is distinct from old.program_started_at
            or new.outreach_rotation is distinct from old.outreach_rotation or new.risk_dates is distinct from old.risk_dates
            or new.came_home is distinct from old.came_home
            or new.focus is distinct from old.focus or new.first_step_done_at is distinct from old.first_step_done_at) then
      raise exception 'family helpers set the family''s stage, program and safety plan';
    end if;
    if new.radar_alert_at is distinct from old.radar_alert_at then
      raise exception 'radar alerts are set by the server';
    end if;
  end if;
  return new;
end $$;

-- Same as 20261013000100_pro_family_stage, plus focus (what the family said is hardest helps their professional).
create or replace function public.pro_family(fid uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', f.id, 'name', f.name, 'recovery_start_day', f.recovery_start_day,
                            'next_family_meeting', f.next_family_meeting, 'insights_enabled', f.insights_enabled,
                            'stage', f.stage, 'program_started_at', f.program_started_at, 'focus', f.focus)
         || case when pro_can_view(f.id, 'plan') then jsonb_build_object('relapse_plan', f.relapse_plan) else '{}'::jsonb end
         || case when pro_can_view(f.id, 'money') then jsonb_build_object('finance_rules', f.finance_rules) else '{}'::jsonb end
    from families f where f.id = fid and pro_can_view(fid, null);
$$;
