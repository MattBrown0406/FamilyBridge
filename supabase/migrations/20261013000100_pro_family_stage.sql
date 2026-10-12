-- Professionals read a family through pro_family() (fourth audit). Together added where the family is (stage) and when
-- it started the program; a professional's view needs both, or every family looks "still using" with no program.
create or replace function public.pro_family(fid uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', f.id, 'name', f.name, 'recovery_start_day', f.recovery_start_day,
                            'next_family_meeting', f.next_family_meeting, 'insights_enabled', f.insights_enabled,
                            'stage', f.stage, 'program_started_at', f.program_started_at)
         || case when pro_can_view(f.id, 'plan') then jsonb_build_object('relapse_plan', f.relapse_plan) else '{}'::jsonb end
         || case when pro_can_view(f.id, 'money') then jsonb_build_object('finance_rules', f.finance_rules) else '{}'::jsonb end
    from families f where f.id = fid and pro_can_view(fid, null);
$$;
revoke all on function public.pro_family(uuid) from public, anon;
grant execute on function public.pro_family(uuid) to authenticated;
