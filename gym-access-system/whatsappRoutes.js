const express=require('express'),crypto=require('node:crypto');
const {explicitStop,explicitRefusal}=require('./whatsappPolicy');
const agentTools=new Set(['lookup_contact','approved_info','create_enquiry','schedule_callback','trial_slots','book_trial','not_interested','opt_out','handover','record_consent']);
const failure=(message,status=400)=>Object.assign(new Error(message),{status});
const uuid=v=>{if(typeof v!=='string'||!/^[-0-9a-f]{36}$/i.test(v))throw failure('Invalid reference');return v;};
const phone=v=>{let p=String(v||'').replace(/\D/g,'');if(p.length===10)p='91'+p;if(!/^[1-9]\d{9,14}$/.test(p))throw failure('Enter a valid phone number');return p;};
function equal(a,b){const x=Buffer.from(a||''),y=Buffer.from(b||'');return x.length===y.length&&crypto.timingSafeEqual(x,y);}
function createWhatsappRouter({authenticated,requireRole,fetchImpl=fetch}){
 const router=express.Router();
 async function database(path,{method='GET',body,params,merge=false}={}){
  const secret=process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!secret||!process.env.SUPABASE_URL)throw failure('WhatsApp server database configuration is missing',503);
  const url=new URL('/rest/v1/'+path,process.env.SUPABASE_URL);if(params)url.search=new URLSearchParams(params);
  const response=await fetchImpl(url,{method,headers:{apikey:secret,Authorization:'Bearer '+secret,'Content-Type':'application/json',Prefer:(merge?'resolution=merge-duplicates,':'')+'return=representation'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(20000)});
  const data=await response.json().catch(()=>null);
  if(!response.ok)throw failure(['42P01','PGRST205','PGRST202'].includes(data?.code)?'Apply the WhatsApp agent infrastructure migration before enabling this feature.':data?.code==='P0001'?data.message:'WhatsApp database operation failed',response.status>=500?502:response.status===404?503:response.status===409?409:400);
  return data;
 }
 const rpc=(name,gym,body)=>database('rpc/'+name,{method:'POST',body:{target_gym:gym,...body}});
 const rows=(table,gym,params={})=>database(table,{params:{gym_id:'eq.'+gym,select:'*',...params}});
 const patch=(table,gym,id,body)=>database(table,{method:'PATCH',params:{gym_id:'eq.'+gym,id:'eq.'+uuid(id)},body});
 const event=(gym,actor,action,details,contact)=>database('wa_events',{method:'POST',body:{gym_id:gym,actor_user_id:actor,action,details,contact_id:contact||null}});
 async function settings(gym){let [s]=await rows('wa_settings',gym);if(!s){try{[s]=await database('wa_settings',{method:'POST',body:{gym_id:gym}});}catch(e){if(e.status!==409)throw e;[s]=await rows('wa_settings',gym);}}return s;}
 async function contact(gym,number){const p=phone(number);let [c]=await rows('wa_contacts',gym,{phone:'eq.'+p});if(!c){try{[c]=await database('wa_contacts',{method:'POST',body:{gym_id:gym,phone:p}});}catch(e){if(e.status!==409)throw e;[c]=await rows('wa_contacts',gym,{phone:'eq.'+p});}}return c;}
 async function activeJob(gym,b){const [j]=await rows('wa_jobs',gym,{id:'eq.'+uuid(b.job_id),lease_token:'eq.'+uuid(b.lease),status:'eq.claimed',lease_until:'gt.'+new Date().toISOString()});if(!j)throw failure('Job lease expired',409);return j;}
 function enqueue(gym,c,kind,text,due,expiry,key,payload={}){return rpc('wa_enqueue',gym,{contact_uuid:c,message_kind:kind,message_body:text,due,expiry,unique_key:key,metadata:payload});}
 router.post('/integration/:operation',async(req,res,next)=>{try{
  const secret=process.env.WHATSAPP_AGENT_TOKEN,gym=process.env.OPEN_OPERATIONS_GYM_ID;
  if(!secret||secret.length<32||!gym)throw failure('WhatsApp integration is not configured',503);
  if(!equal(req.headers.authorization,'Bearer '+secret))throw failure('Unauthorized integration',401);
  const b=req.body||{},op=req.params.operation;let result;
  if(op==='heartbeat'){if(JSON.stringify(b.health||{}).length>4000)throw failure('Health payload too large');await settings(gym);await database('wa_settings',{method:'PATCH',params:{gym_id:'eq.'+gym},body:{last_heartbeat:new Date().toISOString(),health:b.health||{}}});result={saved:true};}
  else if(op==='ingest'){if(typeof b.text!=='string'||typeof b.provider_id!=='string')throw failure('Invalid message');result=await rpc('wa_ingest',gym,{phone_number:phone(b.phone),provider_message_id:b.provider_id,message_body:b.text,from_me:b.from_me===true,unsupported_media:b.unsupported===true,explicit_stop:explicitStop(b.text),explicit_refusal:explicitRefusal(b.text),received_at:typeof b.received_at==='string'&&Number.isFinite(Date.parse(b.received_at))?b.received_at:new Date().toISOString()});}
  else if(op==='poll'){const command=await rpc('wa_claim',gym,{worker_kind:'command'}),inbound=b.agent!==false?await rpc('wa_claim',gym,{worker_kind:'inbound'}):null,outbound=b.connected===true?await rpc('wa_claim',gym,{worker_kind:'outbound',allow_scheduled:b.scheduled!==false,allow_replies:b.agent!==false}):null;result={command,inbound,outbound};}
  else if(op==='claim'){if(!['inbound','outbound','command'].includes(b.kind))throw failure('Invalid worker');result=await rpc('wa_claim',gym,{worker_kind:b.kind,allow_scheduled:b.allow_scheduled!==false,allow_replies:b.allow_replies!==false});}
  else if(op==='begin')result={allowed:await rpc('wa_begin_send',gym,{job_id:uuid(b.job_id),lease:uuid(b.lease)})};
  else if(op==='finish'){if(!['done','sent','retry','failed','uncertain'].includes(b.outcome))throw failure('Invalid result');result={saved:await rpc('wa_finish',gym,{job_id:uuid(b.job_id),lease:uuid(b.lease),outcome:b.outcome,provider_message_id:typeof b.provider_id==='string'?b.provider_id.slice(0,200):null,error_text:typeof b.error==='string'?b.error.slice(0,500):null})};}
  else if(op==='tool'){if(b.name==='schedule_callback'&&!/(Z|[+-]\d{2}:\d{2})$/.test(String(b.args?.due_at||'')))throw failure('Callback time must include a timezone offset');if(!agentTools.has(b.name)||!b.args||typeof b.args!=='object'||Array.isArray(b.args)||JSON.stringify(b.args).length>6000)throw failure('Invalid tool');result=await rpc('wa_tool',gym,{job_id:uuid(b.job_id),lease:uuid(b.lease),tool_name:b.name,args:b.args});}
  else if(op==='context'){const j=await activeJob(gym,b);const messages=await rows('wa_messages',gym,{contact_id:'eq.'+j.contact_id,order:'created_at.desc',limit:'12'});result={messages:messages.reverse().map(m=>({direction:m.direction,body:m.body}))};}
  else if(op==='reserve-ai'){if(!Number.isSafeInteger(b.tokens)||b.tokens<1||b.tokens>100000)throw failure('Invalid AI reservation');result={allowed:await rpc('wa_reserve_ai',gym,{reserve_tokens:b.tokens})};}
  else if(op==='reply'){const j=await activeJob(gym,b);if(j.kind!=='inbound'||!j.payload?.approved_knowledge?.length||typeof b.text!=='string'||b.text.length<1||b.text.length>1200)throw failure('Invalid reply');result={id:await enqueue(gym,j.contact_id,'reply',b.text,new Date().toISOString(),new Date(Date.now()+30*60000).toISOString(),'reply:'+j.id,{approved_knowledge:j.payload?.approved_knowledge||[]})};}
  else if(op==='command-result'){const j=await activeJob(gym,b);if(j.kind!=='command'||JSON.stringify(b.result||{}).length>150000)throw failure('Invalid command result');const r=b.result||{};const safe={requested:r.requested===true,connected:r.connected===true,loggedIn:r.loggedIn===true,pairingRequired:r.pairingRequired===true,qrcode:typeof r.qrcode==='string'&&/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(r.qrcode)?r.qrcode:null};await patch('wa_jobs',gym,j.id,{payload:{...j.payload,result:safe}});result={saved:await rpc('wa_finish',gym,{job_id:j.id,lease:b.lease,outcome:'done'})};}
  else if(op==='receipt'){if(typeof b.provider_id!=='string'||!['delivered','read','played'].includes(b.status))throw failure('Unsupported receipt');result={saved:await rpc('wa_receipt',gym,{message_id:b.provider_id,delivery:b.status})};}
  else throw failure('Unsupported operation',404);
  res.json(result);
 }catch(e){next(e);}});
 router.use(async(req,res,next)=>{try{const auth=await authenticated(req);requireRole(auth.staff,['admin','receptionist']);req.waAuth=auth;next();}catch(e){next(e);}});
 router.get('/state',async(req,res,next)=>{try{
  const {staff}=req.waAuth,gym=staff.gym_id;const s=await settings(gym);
  const [contacts,jobs,callbacks,trials,slots,targets,counts]=await Promise.all([
   rows('wa_contacts',gym,{order:'last_inbound_at.desc.nullslast',limit:'100'}),
   rows('wa_jobs',gym,{order:'created_at.desc',limit:'200'}),rows('wa_callbacks',gym,{status:'eq.pending',order:'due_at.asc',limit:'100'}),
   rows('wa_trials',gym,{order:'created_at.desc',limit:'100'}),rows('wa_trial_slots',gym,{starts_at:'gt.'+new Date().toISOString(),order:'starts_at.asc',limit:'100'}),rows('wa_call_targets',gym,{target_date:'eq.'+new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),...(staff.role==='admin'?{}:{staff_id:'eq.'+staff.id})}),rpc('wa_overview',gym,{})
  ]);
  const result={online:!!s.last_heartbeat&&Date.now()-new Date(s.last_heartbeat).getTime()<300000,settings:s,contacts,callbacks,trials,slots,targets,jobs:jobs.filter(j=>j.kind!=='command').map(({lease_token,payload,...j})=>j),counts};
  const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const start=day+'T00:00:00+05:30',end=new Date(new Date(start).getTime()+86400000).toISOString();
  const [enquiryCalls,reviewCalls]=await Promise.all([
   rows('enquiry_followups',gym,{select:'actor_user_id,to_status',created_at:'gte.'+start,and:'(created_at.lt.'+end+')',to_status:'eq.Call Done'}),
   rows('member_review_history',gym,{select:'recorded_by,status,contact_type',created_at:'gte.'+start,and:'(created_at.lt.'+end+')',contact_type:'eq.Call'})
  ]);
  const targetStaff=staff.role==='admin'?await rows('staff',gym,{select:'id,user_id,full_name'}):[staff];
  result.targets=targets.map(t=>{const actor=targetStaff.find(s=>s.id===t.staff_id),e=enquiryCalls.filter(c=>c.actor_user_id===actor?.user_id).length,r=reviewCalls.filter(c=>c.recorded_by===t.staff_id);return {...t,staff_name:actor?.full_name,attempts:e+r.length,connected:e+r.filter(c=>c.status!=='Call Not Received (CNR)'&&c.status!=='Pending').length};});
  if(staff.role==='admin'){result.commands=jobs.filter(j=>j.kind==='command').slice(0,5).map(({id,status,payload,created_at,last_error})=>({id,status,payload,created_at,last_error}));result.knowledge=await rows('wa_knowledge',gym,{order:'updated_at.desc',limit:'100'});result.staff=await rows('staff',gym,{select:'id,full_name,role',is_active:'eq.true'});}
  result.templates=await rows('wa_knowledge',gym,{select:'id,topic,body,valid_until',approved:'eq.true',topic:'like.message:*',order:'topic.asc'});
  res.json(result);
 }catch(e){next(e);}});
 router.get('/conversations/:id',async(req,res,next)=>{try{const {staff}=req.waAuth;res.json({messages:await rows('wa_messages',staff.gym_id,{contact_id:'eq.'+uuid(req.params.id),order:'created_at.desc',limit:'100'})});}catch(e){next(e);}});
 router.post('/contacts/:id',async(req,res,next)=>{try{const {staff}=req.waAuth;const b=req.body,changes={};for(const k of ['human_takeover','opted_out','sales_refused'])if(b[k]!==undefined){if(typeof b[k]!=='boolean')throw failure('Invalid contact flag');changes[k]=b[k];}
  if(b.opted_out===false){requireRole(staff,['admin']);if(b.consent!==true||typeof b.evidence!=='string'||!b.evidence.trim())throw failure('New explicit consent evidence is required to lift an opt-out');}
  if(b.consent===true){if(typeof b.evidence!=='string'||!b.evidence.trim())throw failure('Record the customer consent evidence');changes.consent_at=new Date().toISOString();changes.consent_source=b.evidence.slice(0,500);}
  const changed=await patch('wa_contacts',staff.gym_id,req.params.id,changes);if(!changed.length)throw failure('Contact not found',404);if(b.human_takeover===true||b.opted_out===true)await database('wa_jobs',{method:'PATCH',params:{gym_id:'eq.'+staff.gym_id,contact_id:'eq.'+req.params.id,status:'in.(pending,claimed)',kind:'neq.command'},body:{status:'cancelled',last_error:'Staff stopped automation'}});await event(staff.gym_id,staff.user_id,'contact.control_updated',changes,req.params.id);res.json({saved:true});
 }catch(e){next(e);}});
 router.post('/send',async(req,res,next)=>{try{const {staff}=req.waAuth,b=req.body;const c=await contact(staff.gym_id,b.phone);if(typeof b.text!=='string'||!b.text.trim()||b.text.length>1200)throw failure('Enter a message within 1200 characters');const kind=b.test===true?'test':'manual';if(kind==='test'){requireRole(staff,['admin']);const s=await settings(staff.gym_id);if(!s.test_numbers.includes(c.phone))throw failure('Add this secondary test number to the allowlist first');}const key=uuid(b.requestId);const id=await enqueue(staff.gym_id,c.id,kind,b.text,new Date().toISOString(),new Date(Date.now()+3600000).toISOString(),'staff:'+key);await event(staff.gym_id,staff.user_id,'message.queued',{job_id:id},c.id);res.json({queued:true,id});}catch(e){next(e);}});
 router.post('/schedule',async(req,res,next)=>{try{
 const {staff}=req.waAuth,b=req.body;if(!['followup','member_review','trial_reminder'].includes(b.kind))throw failure('Invalid reminder type');
 const c=await contact(staff.gym_id,b.phone),due=new Date(b.due_at);let expiry=new Date(b.expires_at);
 if(!Number.isFinite(+due)||!Number.isFinite(+expiry)||due<new Date()||expiry<=due)throw failure('Choose valid future times');
 const [template]=await rows('wa_knowledge',staff.gym_id,{id:'eq.'+uuid(b.knowledge_id),approved:'eq.true',topic:'eq.message:'+b.kind});
 if(!template||Date.parse(template.valid_from)>+due||template.valid_until&&Date.parse(template.valid_until)<=+due)throw failure('Choose a published, valid message template for this workflow');
 if(template.valid_until)expiry=new Date(Math.min(+expiry,Date.parse(template.valid_until)));
 let trialTime='';const payload={approved_knowledge:[{id:template.id,updated_at:template.updated_at}]};
 if(b.kind==='trial_reminder'){const [trial]=await rows('wa_trials',staff.gym_id,{id:'eq.'+uuid(b.trial_id),contact_id:'eq.'+c.id,status:'eq.booked'});if(!trial)throw failure('Booked trial does not match this contact');const [slot]=await rows('wa_trial_slots',staff.gym_id,{id:'eq.'+trial.slot_id,active:'eq.true'});if(!slot||Date.parse(slot.starts_at)<=+due)throw failure('Reminder must precede the approved trial');expiry=new Date(Math.min(+expiry,Date.parse(slot.starts_at)));payload.trial_id=trial.id;trialTime=new Date(slot.starts_at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'});}
 const text=template.body.replace(/\{\{member_name\}\}/g,()=>c.name||'there').replace(/\{\{follow_up_date\}\}/g,due.toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})).replace(/\{\{trial_time\}\}/g,trialTime);
 if(text.length>1200||/\{\{/.test(text))throw failure('Template is too long or contains unsupported placeholders');
 const id=await enqueue(staff.gym_id,c.id,b.kind,text,due.toISOString(),expiry.toISOString(),'schedule:'+uuid(b.requestId),payload);await event(staff.gym_id,staff.user_id,'reminder.scheduled',{job_id:id},c.id);res.json({saved:true,id});
 }catch(e){next(e);}});
 router.post('/book-trial',async(req,res,next)=>{try{const {staff}=req.waAuth,c=await contact(staff.gym_id,req.body.phone);const id=await rpc('wa_book_trial',staff.gym_id,{contact_uuid:c.id,slot_uuid:uuid(req.body.slot_id)});await event(staff.gym_id,staff.user_id,'trial.booked',{id},c.id);res.json({saved:true,id});}catch(e){next(e);}});
 router.post('/trials/:id',async(req,res,next)=>{try{const {staff}=req.waAuth;if(!['attended','missed','cancelled'].includes(req.body.status))throw failure('Invalid trial status');const changed=await patch('wa_trials',staff.gym_id,req.params.id,{status:req.body.status});if(!changed.length)throw failure('Trial not found',404);await event(staff.gym_id,staff.user_id,'trial.updated',{id:req.params.id,status:req.body.status});res.json({saved:true});}catch(e){next(e);}});
 router.post('/callbacks/:id/done',async(req,res,next)=>{try{const {staff}=req.waAuth;await patch('wa_callbacks',staff.gym_id,req.params.id,{status:'done'});await event(staff.gym_id,staff.user_id,'callback.completed',{id:req.params.id});res.json({saved:true});}catch(e){next(e);}});
 router.use((req,res,next)=>{try{requireRole(req.waAuth.staff,['admin']);next();}catch(e){next(e);}});
 router.post('/settings',async(req,res,next)=>{try{const {staff}=req.waAuth,b=req.body,body={};await settings(staff.gym_id);
  for(const k of ['agent_enabled','scheduler_enabled','production_approved','emergency_stop'])if(b[k]!==undefined){if(typeof b[k]!=='boolean')throw failure('Invalid setting');body[k]=b[k];}
  for(const [k,min,max] of [['min_gap_seconds',10,3600],['contact_gap_seconds',30,86400],['hourly_limit',1,500],['daily_limit',1,5000],['outbound_start',0,23],['outbound_end',1,24],['ai_daily_token_limit',0,10000000]])if(b[k]!==undefined){if(!Number.isInteger(b[k])||b[k]<min||b[k]>max)throw failure('Invalid '+k);body[k]=b[k];}
  if(b.test_numbers!==undefined){if(!Array.isArray(b.test_numbers)||b.test_numbers.length>5)throw failure('Use at most five test numbers');body.test_numbers=b.test_numbers.map(phone);}
  body.updated_at=new Date().toISOString();await database('wa_settings',{method:'PATCH',params:{gym_id:'eq.'+staff.gym_id},body});await event(staff.gym_id,staff.user_id,'settings.updated',body);res.json({saved:true});
 }catch(e){next(e);}});
 router.post('/command',async(req,res,next)=>{try{const {staff}=req.waAuth,b=req.body;if(!['connect','qr','reconnect','status'].includes(b.action))throw failure('Unsupported command');const id=await enqueue(staff.gym_id,null,'command','',new Date().toISOString(),new Date(Date.now()+300000).toISOString(),'command:'+uuid(b.requestId),{action:b.action});await event(staff.gym_id,staff.user_id,'provider.command',{action:b.action,job_id:id});res.json({queued:true,id});}catch(e){next(e);}});
 router.post('/retry/:id',async(req,res,next)=>{try{const {staff}=req.waAuth;const [j]=await rows('wa_jobs',staff.gym_id,{id:'eq.'+uuid(req.params.id)});if(!j||j.status!=='failed'||j.expires_at<=new Date().toISOString())throw failure('Only failed, unexpired jobs can be retried. Uncertain deliveries require reconciliation.');await patch('wa_jobs',staff.gym_id,j.id,{status:'pending',due_at:new Date().toISOString(),lease_token:null,lease_until:null});await event(staff.gym_id,staff.user_id,'job.retry',{job_id:j.id});res.json({saved:true});}catch(e){next(e);}});
 router.post('/knowledge',async(req,res,next)=>{try{const {staff}=req.waAuth,b=req.body;if(typeof b.topic!=='string'||!b.topic.trim()||typeof b.body!=='string'||!b.body.trim()||b.body.length>12000||typeof b.approved!=='boolean')throw failure('Enter an approved topic and information');const body={gym_id:staff.gym_id,topic:b.topic.slice(0,100),body:b.body,approved:b.approved,valid_from:b.valid_from||new Date().toISOString(),valid_until:b.valid_until||null,updated_at:new Date().toISOString()};if(b.id)await patch('wa_knowledge',staff.gym_id,b.id,body);else await database('wa_knowledge',{method:'POST',body});await event(staff.gym_id,staff.user_id,'knowledge.updated',{topic:b.topic});res.json({saved:true});}catch(e){next(e);}});
 router.post('/slots',async(req,res,next)=>{try{const {staff}=req.waAuth,b=req.body;if(typeof b.service!=='string'||!b.service.trim()||!Number.isInteger(b.capacity)||b.capacity<1||b.capacity>50||!Number.isFinite(Date.parse(b.starts_at))||!Number.isFinite(Date.parse(b.ends_at))||Date.parse(b.starts_at)<=Date.now()||Date.parse(b.ends_at)<=Date.parse(b.starts_at))throw failure('Enter a future slot and capacity');const body={gym_id:staff.gym_id,service:b.service.slice(0,100),starts_at:b.starts_at,ends_at:b.ends_at,capacity:b.capacity,active:b.active!==false};if(b.id)await patch('wa_trial_slots',staff.gym_id,b.id,body);else await database('wa_trial_slots',{method:'POST',body});res.json({saved:true});}catch(e){next(e);}});
 router.post('/targets',async(req,res,next)=>{try{const {staff}=req.waAuth,b=req.body;if(!/^\d{4}-\d{2}-\d{2}$/.test(b.date)||!Number.isInteger(b.target)||b.target<0||b.target>1000)throw failure('Enter a date and call target');const [actor]=await rows('staff',staff.gym_id,{id:'eq.'+uuid(b.staff_id),is_active:'eq.true'});if(!actor||!['admin','receptionist'].includes(actor.role))throw failure('Choose an active admin or receptionist');await database('wa_call_targets',{method:'POST',merge:true,params:{on_conflict:'gym_id,staff_id,target_date'},body:{gym_id:staff.gym_id,staff_id:actor.id,target_date:b.date,target:b.target}});res.json({saved:true});}catch(e){next(e);}});
 return router;
}
module.exports={createWhatsappRouter,phone};
