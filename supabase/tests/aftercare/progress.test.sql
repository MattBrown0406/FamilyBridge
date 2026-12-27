-- Synthetic fixture only. Roles interact through the same RPC used by the app.
begin;
do $$
declare
 f uuid:=gen_random_uuid(); o uuid:=gen_random_uuid(); l uuid:=gen_random_uuid();
 patient uuid:=gen_random_uuid(); clinician uuid:=gen_random_uuid(); parent_user uuid:=gen_random_uuid();
 other_user uuid:=gen_random_uuid(); staff_id uuid:=gen_random_uuid();
 child uuid:=gen_random_uuid(); mom uuid:=gen_random_uuid();
 clearance uuid:=gen_random_uuid(); release uuid:=gen_random_uuid(); binding uuid:=gen_random_uuid();
 episode_id uuid:=gen_random_uuid(); pro uuid:=gen_random_uuid(); relative uuid:=gen_random_uuid();
 v jsonb; a jsonb; record_cmd jsonb; first_id uuid; read_cmd jsonb:='{"op":"read"}';
 day date:=(clock_timestamp() at time zone 'UTC')::date;
begin
 assert not exists (
   select from pg_constraint c where c.connamespace='fb_aftercare'::regnamespace and c.contype='f'
   and not exists (select from pg_index i where i.indrelid=c.conrelid and i.indkey[0]=c.conkey[1]
       and i.indisvalid and i.indpred is null)
 ), 'all historical as well as current references are indexed';
 assert not has_table_privilege('authenticated','fb_aftercare.entries','SELECT');
 assert not has_function_privilege('anon','public.aftercare_progress(uuid,jsonb)','EXECUTE');
 insert into auth.users(id) values(patient),(clinician),(parent_user),(other_user);
 insert into families(id,name) values(f,'Example');
 insert into organizations(id,name,kind) values(o,'Fictional','outpatient');
 insert into org_staff(id,org_id,user_id,name,status) values(staff_id,o,clinician,'Reviewer','active'),
   (gen_random_uuid(),o,other_user,'Other','active');
 insert into family_members(id,family_id,user_id,name,role,status)
   values(child,f,patient,'Alex','recovery','active'),(mom,f,parent_user,'Robin','parent','active');
 insert into family_links(id,family_id,org_id) values(l,f,o);
 insert into program_enrollments(link_id,org_id,family_id,primary_care,discharge) values(l,o,f,true,day);
 insert into clinical_clearances(id,org_id,baa_evidence,part2_review,privacy_approval,expires_at)
   values(clearance,o,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),now()+interval '1 year');
 insert into info_releases(id,family_id,signer_id,org_id,provider,recipients,recipient_names,info,purpose,expires_on,signed_name)
   values(release,f,child,o,'Example',array[mom],'Robin',array['progress'],'Aftercare',day+100,'Alex');
 insert into clinical_bindings(id,clearance_id,release_id,link_id,signer_user,recipient_id,recipient_user,identity_evidence,consent_revision,topic,expires_at)
   values(binding,clearance,release,l,patient,mom,parent_user,gen_random_uuid(),gen_random_uuid(),'progress',now()+interval '100 days');
 insert into fb_aftercare.episodes(id,link_id,clearance_id,member_id,account,evidence,discharge,zone,expires)
   values(episode_id,l,clearance,child,patient,gen_random_uuid(),day,'UTC',now()+interval '105 days');
 insert into fb_aftercare.people(id,episode,account,staff,binding,can_review,evidence,expires)
   values(pro,episode_id,clinician,staff_id,null,true,gen_random_uuid(),now()+interval '100 days'),
     (relative,episode_id,parent_user,null,binding,false,gen_random_uuid(),now()+interval '95 days');
 perform set_config('request.jwt.claim.sub',clinician::text,true);
 assert aftercare_progress(l,read_cmd) is null;
 update feature_switches set enabled=true where key in ('aftercare_progress','organization_programs') and scope='global';
 update organizations set kind='interventionist' where id=o;
 assert aftercare_progress(l,read_cmd) is null;
 update organizations set kind='treatment_center' where id=o;
 assert aftercare_progress(l,read_cmd)->>'role'='provider';
 assert aftercare_progress(gen_random_uuid(),read_cmd) is null;
 a:=jsonb_build_object('episode',episode_id);
 assert aftercare_progress(l,a||'{"op":"extract"}'::jsonb) is null;
 update fb_aftercare.episodes set ai_evidence=gen_random_uuid() where id=episode_id;
 set local role authenticated;
 assert aftercare_progress(l,a||'{"op":"extract"}'::jsonb) is not null;
 v:=a||jsonb_build_object('op','publish','reviewed',true,'items',jsonb_build_array(
   jsonb_build_object('label','Call mentor','first',day,'last',day+90,'interval',7,'target',3),
   jsonb_build_object('label','Private session','first',day,'last',day,'interval',0,'target',1)));
 begin
   perform aftercare_progress(l,v-'reviewed');
   raise exception 'review bypassed';
 exception when raise_exception then if sqlerrm<>'review required' then raise; end if; end;
 assert aftercare_progress(l,v)->'tasks'='[]'::jsonb;
 assert aftercare_progress(l,v) is null;
 perform set_config('request.jwt.claim.sub',other_user::text,true);
 assert aftercare_progress(l,read_cmd) is null;
 perform set_config('request.jwt.claim.sub',parent_user::text,true);
 assert aftercare_progress(l,read_cmd) is null;
 perform set_config('request.jwt.claim.sub',patient::text,true);
 v:=aftercare_progress(l,read_cmd);
 assert jsonb_array_length(v->'people')=2 and jsonb_array_length(v->'tasks')=2;
 first_id:=(v#>>'{tasks,0,id}')::uuid;
 a:=a||jsonb_build_object('task',first_id,'sharingVersion',0);
 record_cmd:=a||jsonb_build_object('op','record','revision',0,'due',day,'missed',1,'done',1,'confirmed',true);
 for v in select * from (values(record_cmd-'confirmed'),(record_cmd||jsonb_build_object('due',day+7)),
   (record_cmd||'{"missed":3}'::jsonb)) tests(cmd) loop
   begin
     perform aftercare_progress(l,v);
     raise exception 'bad entry accepted';
   exception when raise_exception then if sqlerrm<>'invalid check-in' then raise; end if; end;
 end loop;
 assert aftercare_progress(l,record_cmd) is not null;
 begin
   perform aftercare_progress(l,record_cmd);
   raise exception 'stale edit accepted';
 exception when raise_exception then if sqlerrm<>'refresh required' then raise; end if; end;
 perform aftercare_progress(l,a||jsonb_build_object('op','share','on',true,'person',relative));
 perform set_config('request.jwt.claim.sub',parent_user::text,true);
 v:=aftercare_progress(l,read_cmd);
 assert jsonb_array_length(v->'tasks')=1 and v::text not like '%Private session%';
 assert v#>>array['tasks','0','entries',day::text,'missed']='1';
 assert v#>>array['tasks','0','entries',day::text,'missedOn']=day::text;
 assert v->>'sharingVersion' is null;
 assert aftercare_progress(l,record_cmd) is null;
 perform set_config('request.jwt.claim.sub',clinician::text,true);
 assert aftercare_progress(l,read_cmd)->'tasks'='[]'::jsonb;
 perform set_config('request.jwt.claim.sub',patient::text,true);
 perform aftercare_progress(l,a||jsonb_build_object('op','share','on',true,'person',pro));
 perform set_config('request.jwt.claim.sub',clinician::text,true);
 assert jsonb_array_length(aftercare_progress(l,read_cmd)->'tasks')=1;
 -- Withdrawal affects subsequent opens, without erasing the participant's own history.
 perform set_config('request.jwt.claim.sub',patient::text,true);
 perform aftercare_progress(l,a||jsonb_build_object('op','share','on',false,'person',pro));
 perform set_config('request.jwt.claim.sub',clinician::text,true);
 assert aftercare_progress(l,read_cmd)->'tasks'='[]'::jsonb;
 perform set_config('request.jwt.claim.sub',patient::text,true);
 -- A second device is still holding a grant confirmation from before withdrawal.
 assert aftercare_progress(l,a||jsonb_build_object('op','share','on',true,'person',pro)) is null,
   'a delayed grant must not restore permission after withdrawal';
 v:=aftercare_progress(l,read_cmd);
 a:=a||jsonb_build_object('sharingVersion',v->'sharingVersion');
 assert aftercare_progress(l,a||jsonb_build_object('op','share','on',true,'person',pro)) is not null;
 v:=aftercare_progress(l,record_cmd||jsonb_build_object('revision',1,'missed',0,'done',3));
 assert v#>>array['tasks','0','entries',day::text,'done']='3';
 assert v#>>array['tasks','0','entries',day::text,'missedOn'] is null;
 reset role;
 update info_releases set revoked_at=clock_timestamp() where id=release;
 perform set_config('request.jwt.claim.sub',parent_user::text,true);
 assert aftercare_progress(l,read_cmd) is null;
 perform set_config('request.jwt.claim.sub',patient::text,true);
 perform aftercare_progress(l,a||'{"op":"stop"}'::jsonb);
 assert aftercare_progress(l,a||jsonb_build_object('op','share','on',true,'person',pro)) is null,
   'stop-all invalidates pending grant confirmations';
 perform set_config('request.jwt.claim.sub',clinician::text,true);
 assert aftercare_progress(l,read_cmd)->'tasks'='[]'::jsonb;
 update program_enrollments set primary_care=false where link_id=l;
 update program_enrollments set primary_care=true where link_id=l;
 assert aftercare_progress(l,read_cmd) is null;
end $$;
rollback;
