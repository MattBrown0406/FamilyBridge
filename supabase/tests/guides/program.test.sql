-- Synthetic fixture only. Roles interact through the same RPC used by the app.
begin;
do $$
declare
 f uuid:=gen_random_uuid(); o uuid:=gen_random_uuid(); l uuid:=gen_random_uuid();
 patient uuid:=gen_random_uuid(); clinician uuid:=gen_random_uuid(); parent_user uuid:=gen_random_uuid();
 other_user uuid:=gen_random_uuid(); staff_id uuid:=gen_random_uuid();
 child uuid:=gen_random_uuid(); mom uuid:=gen_random_uuid();
 clearance uuid:=gen_random_uuid();
 episode_id uuid:=gen_random_uuid(); pro uuid:=gen_random_uuid();
 v jsonb; a jsonb; first_id uuid;
 day date:=(clock_timestamp() at time zone 'UTC')::date;
 q date:=(date_trunc('quarter',now() at time zone 'UTC')-interval '3 months')::date;
 cmd jsonb; row_id uuid; other_link uuid; other_f uuid; other_m uuid; other_account uuid;
 appt uuid:=gen_random_uuid(); feedback uuid:=gen_random_uuid(); repeat_workshop uuid:=gen_random_uuid(); ratings jsonb:='{"avoidEnabling":"2","boundaries":"4","sleep":"3","emotionalHealth":"4","communication":"1","financialStability":"5","independence":"2"}';
begin
 assert not has_table_privilege('authenticated','fb_guides.responses','SELECT');
 assert not has_function_privilege('anon','public.program_guide(uuid,uuid,jsonb)','EXECUTE');
 insert into auth.users(id) values(patient),(clinician),(parent_user),(other_user);
 insert into families(id,name) values(f,'Example');
 insert into organizations(id,name,kind) values(o,'Fictional','outpatient');
 insert into org_staff(id,org_id,user_id,name,status,role) values(staff_id,o,clinician,'Reviewer','active','owner'),
   (gen_random_uuid(),o,other_user,'Other','active','staff');
 insert into family_members(id,family_id,user_id,name,role,status)
   values(child,f,patient,'Alex','recovery','active'),(mom,f,parent_user,'Robin','parent','active');
 insert into family_links(id,family_id,org_id) values(l,f,o);
 insert into program_enrollments(link_id,org_id,family_id,primary_care,discharge) values(l,o,f,true,day);
 insert into clinical_clearances(id,org_id,baa_evidence,part2_review,privacy_approval,expires_at)
   values(clearance,o,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),now()+interval '1 year');
 update organizations set plan='organization',plan_until=now()+interval '1 year' where id=o;
 update program_enrollments set reporting_since=clock_timestamp() where link_id=l;
 insert into fb_guides.approvals values(clearance,gen_random_uuid(),gen_random_uuid(),now()+interval '1 month');
 insert into care_sessions(id,family_id,org_id,staff_id,at) values(appt,f,o,staff_id,now()+interval '1 day');
 insert into boundaries(family_id,owner_id,category,if_text,then_text,agreements)
 values(f,mom,'money','Rent','No cash',jsonb_build_object(mom,'agree',child,'agree'));
 insert into program_items(id,org_id,audience,kind,title,starts_at,join_url)
 values(feedback,o,'both','workshop','Practice',now()-interval '1 day','https://zoom.us/j/123');
 insert into program_items(id,org_id,audience,kind,title,starts_at,join_url)
 values(repeat_workshop,o,'both','workshop','Practice',now()-interval '3 days','https://zoom.us/j/456');
 perform set_config('request.jwt.claim.sub',parent_user::text,true);
 cmd:='{"op":"read","kind":"rehearsal"}';
 assert program_guide(o,l,cmd) is null;
 update feature_switches set enabled=true where key in ('aftercare_progress','organization_programs','program_guide') and scope='global';
 set local role authenticated;
 v:=program_guide(o,l,cmd);
 assert v->>'period'=day::text;
 a:=jsonb_build_object('op','save','kind','rehearsal','ref',day,'recipient',staff_id,
  'payload','{"refusesIOP":"Talk","rent":"No cash","intoxicated":"Safety","transport":"Bus"}'::jsonb);
 v:=program_guide(o,l,a);
 row_id:=(v#>>'{items,0,id}')::uuid;
 assert row_id is not null;
 perform set_config('request.jwt.claim.sub',patient::text,true);
 assert program_guide(o,l,cmd)->'items'='[]';
 perform set_config('request.jwt.claim.sub',other_user::text,true);
 assert program_guide(o,l,cmd||'{"staff":true}'::jsonb)->'items'='[]';
 assert program_guide(o,null,'{"op":"read","staff":true,"kind":"library"}') is null;
 perform set_config('request.jwt.claim.sub',clinician::text,true);
 assert program_guide(o,l,cmd||'{"staff":true}'::jsonb)#>>'{items,0,data,rent}'='No cash';
 assert program_guide(o,l,cmd||'{"staff":true,"op":"ai"}'::jsonb)->'items'='[]';
 v:=program_guide(o,null,'{"op":"publish","staff":true,"kind":"library","reviewed":true,"payload":{"title":"Hours","body":"Open weekdays"}}');
 assert v#>>'{sources,0,title}'='Hours';
 perform set_config('request.jwt.claim.sub',parent_user::text,true);
 assert program_guide(o,l,cmd||jsonb_build_object('op','delete','prior',row_id))->'items'='[]';
 v:=program_guide(o,l,jsonb_build_object('op','save','kind','liaison','recipient',staff_id,'payload',jsonb_build_object('question','When?')));
 row_id:=(v#>>'{items,0,id}')::uuid;
 assert v#>>'{sources,0,body}' is null;
 assert program_guide(o,l,'{"op":"ai","kind":"liaison"}')#>>'{sources,0,body}'='Open weekdays';
 perform set_config('request.jwt.claim.sub',clinician::text,true);
 perform program_guide(o,l,jsonb_build_object('op','reply','kind','liaison','staff',true,'prior',row_id,'reply','Monday'));
 perform set_config('request.jwt.claim.sub',parent_user::text,true);
 assert program_guide(o,l,'{"op":"read","kind":"liaison"}')#>>'{items,0,reply}'='Monday';
 -- A device still showing an unanswered question cannot discard a newer reply.
 begin
   perform program_guide(o,l,jsonb_build_object('op','delete','kind','liaison','prior',row_id));
   raise exception 'unseen reply deleted';
 exception when raise_exception then if sqlerrm<>'refresh required' then raise; end if; end;
 v:=program_guide(o,l,jsonb_build_object('op','save','kind','assessment','ai',true,'aggregate',true,
  'ref',date_trunc('week',day::timestamp)::date,'payload',ratings));
 assert v#>>'{items,0,data,sleep}'='3';
 assert program_guide(o,l,'{"op":"ai","kind":"assessment"}')#>>'{items,0,data,communication}'='1';
 v:=program_guide(o,l,jsonb_build_object('op','save','kind','session','ref',appt,'recipient',staff_id,
   'payload','{"improved":"sleep","hurts":"loss","hardToDiscuss":"money","goal":"talk"}'::jsonb));
 assert v#>>'{items,0,data,goal}'='talk';
 a:='{"op":"save","kind":"boundary","payload":{"agreement":"Rent → No cash","effect":"mixed","enabled":"yes","harmed":"no","change":""}}';
 begin
   perform program_guide(o,l,a);
   raise exception 'follow-up missing';
 exception when raise_exception then if sqlerrm<>'change required' then raise; end if; end;
 assert program_guide(o,l,jsonb_set(a,'{payload,change}','"Pause"'))#>>'{items,0,data,change}'='Pause';
 assert program_guide(o,l,jsonb_build_object('op','save','kind','workshop','aggregate',true,'ref',feedback,
  'payload','{"helpful":"4"}'::jsonb))#>>'{items,0,data,helpful}'='4';
 -- Changing consensus invalidates the old review. A new one can still be saved.
 reset role;
 update boundaries set then_text='No financial help' where family_id=f;
 assert program_guide(o,l,'{"op":"read","kind":"boundary"}')->'items'='[]';
 a:=jsonb_set(jsonb_set(a,'{payload,change}','"Pause"'),'{payload,agreement}','"Rent → No financial help"');
 assert program_guide(o,l,a)#>>'{items,0,data,change}'='Pause';
 update care_sessions set status='cancelled' where id=appt;
 assert program_guide(o,l,'{"op":"read","kind":"session"}')->'items'='[]';
 update program_enrollments set primary_care=false where link_id=l;
 assert program_guide(o,l,'{"op":"read","kind":"rehearsal"}') is null;
 update program_enrollments set primary_care=true where link_id=l;
 insert into fb_aftercare.episodes(id,link_id,clearance_id,member_id,account,evidence,ai_evidence,discharge,zone,expires,published)
   values(episode_id,l,clearance,child,patient,gen_random_uuid(),gen_random_uuid(),day,'UTC',now()+interval '105 days',clock_timestamp());
 insert into fb_aftercare.people(id,episode,account,staff,can_review,evidence,expires)
   values(pro,episode_id,clinician,staff_id,true,gen_random_uuid(),now()+interval '100 days');
 first_id:=gen_random_uuid();
 insert into fb_aftercare.tasks(id,episode,label,first_due,last_due,every_days,target)
 values(first_id,episode_id,'Meeting',day,day,0,1);
 insert into fb_aftercare.shares values(first_id,pro);
 perform set_config('request.jwt.claim.sub',patient::text,true);
 cmd:='{"op":"read","kind":"barrier"}';
 assert program_guide(o,l,cmd)->'options'='[]';
 insert into fb_aftercare.entries(task,due,done,missed,missed_on) values(first_id,day,0,1,day);
 v:=program_guide(o,l,cmd);
 a:=jsonb_build_object('op','save','kind','barrier','ref',v#>>'{options,0,id}','recipient',staff_id,'aggregate',true,
  'payload','{"reason":"cost","commitment":"meeting","detail":"ride"}'::jsonb);
 assert program_guide(o,l,a)#>>'{items,0,data,reason}'='cost';
 perform set_config('request.jwt.claim.sub',clinician::text,true);
 assert program_guide(o,l,cmd||'{"staff":true}'::jsonb)#>>'{items,0,data,reason}'='cost';
 delete from fb_aftercare.shares where task=first_id;
 insert into fb_aftercare.shares values(first_id,pro);
 assert program_guide(o,l,cmd||'{"staff":true}'::jsonb)->'items'='[]';
 update fb_aftercare.entries set missed=0,done=1,revision=2,missed_on=null where task=first_id;
 assert program_guide(o,l,cmd||'{"staff":true}'::jsonb)->'options'='[]';
 cmd:='{"op":"read","staff":true,"kind":"report"}';
 for i in 1..10 loop
   other_f:=gen_random_uuid(); other_link:=gen_random_uuid(); other_m:=gen_random_uuid(); other_account:=gen_random_uuid();
   insert into auth.users(id) values(other_account);
   insert into families(id,name) values(other_f,'Private');
   insert into family_members(id,family_id,user_id,name,role,status) values(other_m,other_f,other_account,'Private','parent','active');
   insert into family_links(id,family_id,org_id) values(other_link,other_f,o);
   insert into program_enrollments(link_id,family_id,org_id,discharge,reporting_since) values(other_link,other_f,o,q,q);
   insert into fb_guides.responses(clearance,link_id,author,account,kind,ref,payload,aggregate_ok,saved)
    values(clearance,other_link,other_m,other_account,'assessment',q,ratings,true,q+5);
   insert into fb_guides.responses(clearance,link_id,author,account,kind,ref,payload,aggregate_ok,saved)
    values(clearance,other_link,other_m,other_account,'workshop',feedback,'{"helpful":"4"}',true,q+6);
   if i<=5 then
     insert into fb_guides.responses(clearance,link_id,author,account,kind,ref,payload,aggregate_ok,saved)
       values(clearance,other_link,other_m,other_account,'workshop',repeat_workshop,'{"helpful":"1"}',true,q+6);
   end if;
   if i=9 then assert program_guide(o,null,cmd)->'items'='[]'; end if;
 end loop;
 v:=program_guide(o,null,cmd);
 assert jsonb_array_length(v->'items')=8 and v#>>'{items,0,families}'='10' and v::text not like '%Private%';
 assert v->'items' @> '[{"metric":"workshop","rating":4,"families":10}]';
 -- Alumni engagement requires current alumni access and an opt-in by the actual member.
 for other_link,other_m,other_account in select x.link_id,b.id,b.user_id from program_enrollments x
   join family_members b on b.family_id=x.family_id where x.org_id=o and x.link_id<>l loop
   update program_enrollments set accepted=true where link_id=other_link;
   update family_links set status='revoked',ended_by='practice',revoked_at=q+1 where id=other_link;
   insert into fb_guides.responses(clearance,link_id,author,account,kind,ref,payload,aggregate_ok,saved)
    values(clearance,other_link,other_m,other_account,'assessment',q,ratings,true,q+5);
   insert into program_replies(item_id,link_id,member_id,attending,changed_at) values(feedback,other_link,other_m,true,q+8);
 end loop;
 assert program_guide(o,null,cmd)->'items' @> '[{"metric":"alumni","families":10}]';
 update program_replies set changed_at=q+20 where member_id=other_m;
 assert not (program_guide(o,null,cmd)->'items' @> '[{"metric":"alumni"}]');
 update program_enrollments set reporting_since=null where link_id=other_link;
 assert program_guide(o,null,cmd)->'items'='[]';
 update clinical_clearances set revoked_at=clock_timestamp() where id=clearance;
 assert program_guide(o,null,cmd) is null;
end $$;
rollback;
