const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const {createBusinessStore}=require('./whatsappBusinessStore');
const {createTrialSchedule}=require('./whatsappTrialSchedule');
const kinds=['admission','renewal','payment_proof','callback','trial','complaint','question','rejoin_interest'];
function indiaDay(time=Date.now()){return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(time));}
function validArrival(value,now=Date.now()){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\+05:30$/.test(value))return false;
 const t=Date.parse(value),wall=new Date(t+330*60000);
 return Number.isFinite(t)&&wall.toISOString().slice(0,16)===value.slice(0,16)&&t>now&&indiaDay(t)>=indiaDay(now)&&indiaDay(t)<=indiaDay(now+2*86400000)&&wall.getUTCDay()!==0&&wall.getUTCHours()>=6&&wall.getUTCHours()<22;
}
function validTrialDay(day,now=Date.now()){if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day))return false;const t=Date.parse(day+'T12:00:00+05:30');return Number.isFinite(t)&&indiaDay(t)===day&&day>=indiaDay(now)&&day<=indiaDay(now+2*86400000)&&new Date(t).getUTCDay()!==0&&Date.parse(day+'T22:00:00+05:30')>now;}
function safeImage(value){
 if(!value||typeof value!=='object'||JSON.stringify(value).length>50000)return null;
 const m=value.imageMessage;if(!m||!['image/jpeg','image/png'].includes(m.mimetype)||Number(m.fileLength)>5*1024*1024)return null;
 const url=m.URL||m.url;
 try{const u=new URL(url);if(u.protocol!=='https:'||u.username||u.password||!/(^|\.)whatsapp\.net$/.test(u.hostname))return null;}catch{return null;}
 const clean={};for(const k of ['URL','url','directPath','mediaKey','fileSHA256','fileEncSHA256','fileLength','mimetype','mediaKeyTimestamp'])if(m[k]!==undefined)clean[k]=m[k];
 return {imageMessage:clean};
}
function staffMessage(request,contact){
 const d=request.details,title={complaint:'🚨 COMPLAINT ALERT',question:'❓ STAFF ASSISTANCE',admission:'🆕 NEW ADMISSION REQUEST',renewal:'🔄 RENEWAL REQUEST',payment_proof:'🧾 PAYMENT PROOF — VERIFY',callback:'📞 CALLBACK REQUEST',trial:'🏋️ FREE TRIAL SCHEDULED',rejoin_interest:'OLD MEMBER WANTS TO REJOIN'}[request.kind];
 return [`*ZENITH FITNESS | ${request.kind==='trial'&&d.rescheduled_from?.length?'TRIAL RESCHEDULED':title}*`,`Name: ${request.customer_name||contact.name||'Not provided'}`,`WhatsApp: +${contact.phone}`,d.plan?`Plan: ${d.plan.label}\nAmount: ₹${d.plan.amount} (payment unverified)`:null,d.trial_date?`Trial date: ${d.trial_date}`:null,d.rescheduled_from?.length?`Previous date: ${d.rescheduled_from.join(', ')}`:null,d.arrival_at?`Trial arrival: ${new Date(d.arrival_at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST`:null,d.due_at?`Callback: ${new Date(d.due_at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST`:null,d.goal?`Requirement: ${d.goal}`:null,d.offer_code?`Offer: ${d.offer_code} | Rs. 500 off 3 months or longer\nValid until: ${new Date(d.offer_expires_at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST\nStatus: ${d.offer_expired?'Expired - staff to guide':'Staff must verify receipt time and eligibility'}`:null,d.message?`Customer: ${d.message}`:null,request.kind==='payment_proof'?'Screenshot is customer-supplied evidence. Verify receipt before recording admission/renewal.':null,`Reference: ${request.id}`].filter(Boolean).join('\n\n').slice(0,1900);
}
function createBusinessHandler({database,rows,settings,rpc,enqueue,activeJob,groupDelivery,followups}){
 const store=createBusinessStore({database,rows});
 const trials=createTrialSchedule({database,rows});
 return async function business(gym,b){
  const j=await activeJob(gym,b),s=await settings(gym);
  if(j.kind!=='inbound'||!s.agent_enabled||s.emergency_stop)throw fail('Assistant is paused');
  const [c]=await rows('wa_contacts',gym,{id:'eq.'+j.contact_id});
  if(!c||c.opted_out||c.human_takeover||!s.production_approved&&!s.test_numbers.includes(c.phone))throw fail('Contact is not eligible');
  let flow=await store.flow(gym,c.id);if(Date.now()-Date.parse(flow.updated_at||0)>86400000)flow={};
  const saveFlow=value=>store.saveFlow(gym,c.id,value);
  const image=safeImage(j.payload?.image)||(j.payload?.unsupported?safeImage(await store.image(gym,j,c)):null);
  if(b.action==='flow')return {state:flow,name:c.name||null,image,rejoin_offer:c.consent_at&&followups?await followups.offerFor(gym,c):null,trial_check:followups?.trialCheck?await followups.trialCheck(gym,c):null};
  if(b.action==='trial-context')return {trial:await trials.context(gym,c)};
  if(b.action==='trial-feedback'){
   const check=followups?.trialCheck?await followups.trialCheck(gym,c):null;
   if(!check||!['visited','missed'].includes(b.answer))throw fail('No matching trial check-in');
   await database('wa_events',{method:'POST',body:{gym_id:gym,contact_id:c.id,action:'trial.customer_feedback',details:{answer:b.answer,customer_reported:true,verified_attendance:false,trial_date:check.date,source_job_id:j.id,customer_words:j.body}}});return {saved:true};
  }
  if(b.action==='set-flow'){
   const value=b.state;if(!value||typeof value!=='object'||Array.isArray(value)||JSON.stringify(value).length>4000)throw fail('Invalid conversation state');
   await saveFlow(value);return {saved:true};
  }
  if(b.action!=='request'||!kinds.includes(b.kind))throw fail('Invalid business action');
  const kind=b.kind,data=b.data||{},previous=await store.request(gym,j.id,c.id),details=previous?.details||{};
  if(previous&&previous.kind!==kind)throw fail('This inbound message already has a different request');
  let name=String(previous?.customer_name||data.name||flow.name||c.name||'').trim().slice(0,150),status=previous?.status||'pending';
  if(['admission','renewal','trial','callback'].includes(kind)&&!name)throw fail('Customer name required');
  const [catalogRecord]=await rows('wa_knowledge',gym,{topic:'eq.catalog',approved:'eq.true',valid_from:'lte.'+new Date().toISOString(),or:'(valid_until.is.null,valid_until.gt.'+new Date().toISOString()+')',limit:'1'});
  let catalog;try{catalog=JSON.parse(catalogRecord?.body||'null');}catch{throw fail('Approved membership catalog unavailable');}
  if(['admission','renewal'].includes(kind)&&!previous){
   const plan=catalog?.plans?.find(p=>p.code===data.plan_code);
   if(!plan||!Number.isInteger(plan.amount)||plan.amount<=0)throw fail('Choose an approved membership plan');
   details.plan=plan;status='verification_pending';
   const identity=await rpc('wa_tool',gym,{job_id:j.id,lease:j.lease_token,tool_name:'lookup_contact',args:{}});
   if(kind==='admission'&&!['existing_member','former_member'].includes(identity.kind))await rpc('wa_tool',gym,{job_id:j.id,lease:j.lease_token,tool_name:'create_enquiry',args:{name,service:plan.category==='Happy Hours'?'Happy Hours':'Gym',genuine_interest:true,requirements:'WhatsApp membership request: '+plan.label}});
  }
  if(kind==='payment_proof'&&!previous){
   if(flow.stage!=='payment'||!flow.request_id||!image)throw fail('A payment screenshot and active membership request are required');
   const parent=await store.request(gym,flow.request_id,c.id);
   if(!parent||!['admission','renewal'].includes(parent.kind))throw fail('Membership request not found');
   details.parent_request_id=parent.id;details.plan=parent.details.plan;details.image=image;name=parent.customer_name;status='verification_pending';
  }
  if(kind==='rejoin_interest'&&!previous){
   const offer=followups?await followups.offerFor(gym,c):null;if(!offer)throw fail('No sent old-member offer found');
   const current=await rows('memberships',gym,{member_id:'eq.'+offer.member_id,status:'eq.confirmed',end_date:'gte.'+indiaDay(),limit:'1'});if(current.length)throw fail('Member has already renewed');
   details.offer_code=offer.code;details.offer_expires_at=offer.expires_at;details.offer_expired=offer.expired;details.delivery_confirmed=offer.delivery_confirmed;details.discount=500;details.minimum_months=3;details.member_id=offer.member_id;details.message=j.body;
  }
  if(kind==='callback'&&!previous){
   if(typeof data.due_at!=='string'||!/(Z|[+-]\d{2}:\d{2})$/.test(data.due_at))throw fail('India callback time required');
   const r=await rpc('wa_tool',gym,{job_id:j.id,lease:j.lease_token,tool_name:'schedule_callback',args:{due_at:data.due_at,note:'WhatsApp callback request from '+name}});if(!r.saved)throw fail('Callback not saved');details.due_at=r.due_at||data.due_at;
  }
  if(kind==='trial'&&!previous){
   if(data.trial_date){if(!validTrialDay(data.trial_date))throw fail('Choose a trial date within the next three days, excluding Sundays');details.trial_date=data.trial_date;}
   else {if(!validArrival(data.arrival_at))throw fail('Choose a future trial arrival within the next three calendar days, Monday–Saturday, 6 AM–10 PM IST');details.arrival_at=data.arrival_at;}
   status='scheduled';
   const identity=await rpc('wa_tool',gym,{job_id:j.id,lease:j.lease_token,tool_name:'lookup_contact',args:{}});
   if(!['existing_member','former_member'].includes(identity.kind)){
    const day=details.trial_date||indiaDay(Date.parse(details.arrival_at));
    await rpc('wa_tool',gym,{job_id:j.id,lease:j.lease_token,tool_name:'create_enquiry',args:{name,service:'Gym',genuine_interest:true,requirements:'Customer booked a free trial on '+day}});
   }
   // Retrying one inbound cannot create a second trial; overlapping requests remain visible to staff.
  }
  if(['complaint','question'].includes(kind)&&!previous){
   details.message=j.body.slice(0,1400);if(image)details.image=image;
  }
  const request=previous||{id:j.id,gym_id:gym,contact_id:c.id,kind,status,customer_name:name||null,details,source_job_id:j.id,created_at:new Date().toISOString()};
  let saved=await store.saveRequest(gym,request);
  if(!saved)throw fail('Request was not saved');
  if(kind==='trial'){const linked=await trials.sync(gym,c,saved,data.reschedule?flow.reschedule_source:null);saved={...saved,details:{...saved.details,...linked}};await store.saveRequest(gym,saved);}
  const routes=await store.routes(gym,kind);
  if(!routes.length)throw fail('No staff route configured');
  for(const route of routes){
   let [recipient]=await rows('wa_contacts',gym,{phone:'eq.'+route.phone});
   if(!recipient){[recipient]=await database('wa_contacts',{method:'POST',merge:true,params:{on_conflict:'gym_id,phone'},body:{gym_id:gym,phone:route.phone}});}
   await enqueue(gym,recipient.id,'manual',staffMessage(saved,c),new Date().toISOString(),new Date(Date.now()+24*3600000).toISOString(),'staff-request:'+saved.id+':'+route.phone,{staff_request_id:saved.id,...(details.image?{media_source:details.image}:{})});
  }
  if(['trial','rejoin_interest'].includes(kind)&&groupDelivery)await groupDelivery.enqueue(gym,saved,staffMessage(saved,c));
  if(name)await database('wa_contacts',{method:'PATCH',params:{gym_id:'eq.'+gym,id:'eq.'+c.id},body:{name}});
  if(['admission','renewal'].includes(kind))await saveFlow({stage:'payment',type:kind,name,request_id:saved.id,plan_code:details.plan.code});
  else if(kind==='payment_proof')await saveFlow({stage:'verification',name,request_id:details.parent_request_id});
  else if(['complaint','question','rejoin_interest'].includes(kind)){
   await saveFlow({stage:'paused',request_id:saved.id});
   await database('wa_jobs',{method:'PATCH',params:{gym_id:'eq.'+gym,id:'eq.'+j.id},body:{payload:{...j.payload,handover_after_reply:true}}});
  }else await saveFlow({});
  return {saved:true,id:saved.id,status,alerts_queued:routes.length,details};
 };
}
module.exports={createBusinessHandler,validArrival,validTrialDay,indiaDay,safeImage,staffMessage};
