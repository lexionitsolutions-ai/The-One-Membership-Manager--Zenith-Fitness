const {createBusinessStore}=require('./whatsappBusinessStore');
const canonical=value=>{const s=String(value||'').replace(/\D/g,'');return s.length===10?'91'+s:s;};
const dateOf=r=>r.details.trial_date||(r.details.arrival_at?new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(r.details.arrival_at)):null);
function createTrialSchedule({database,rows}){
 const store=createBusinessStore({database,rows});
 async function enquiries(gym,c){
  const found=[];for(let offset=0;;offset+=1000){const batch=await rows('enquiries',gym,{select:'id,phone,full_name,next_follow_up_date,follow_up_date,status,created_at',status:'not.in.(converted,closed)',order:'created_at.desc',limit:'1000',offset:String(offset)});found.push(...batch.filter(e=>canonical(e.phone)===c.phone));if(batch.length<1000)return found;}
 }
 async function context(gym,c){
  const requests=await rows('wa_events',gym,{contact_id:'eq.'+c.id,action:'eq.business.request','details->>kind':'eq.trial','details->>status':'eq.scheduled',order:'created_at.desc',limit:'1'});
  if(requests.length)return {date:dateOf(requests[0].details),source:{type:'flexible',id:requests[0].id},name:requests[0].details.customer_name||c.name};
  const leads=await enquiries(gym,c);if(!leads.length)return null;const e=leads[0];return {date:e.next_follow_up_date||e.follow_up_date,source:{type:'enquiry',id:e.id},name:e.full_name||c.name};
 }
 async function sync(gym,c,saved,source){
  const day=dateOf(saved),oldDates=[];const matches=await enquiries(gym,c);let target;
  if(source?.type==='enquiry'){
   target=matches.find(e=>e.id===source.id);if(!target)throw Error('The original enquiry is no longer eligible to reschedule');
  }else if(source?.type==='flexible'){
   const old=await store.request(gym,source.id,c.id);if(!old||old.kind!=='trial')throw Error('The original trial does not belong to this conversation');
   target=matches.find(e=>e.id===old.details.enquiry_id)||matches.find(e=>(e.next_follow_up_date||e.follow_up_date)===dateOf(old))||matches[0];
  }else target=matches[0];
  if(target){const old=target.next_follow_up_date||target.follow_up_date;if(old&&old!==day)oldDates.push(old);await database('enquiries',{method:'PATCH',params:{gym_id:'eq.'+gym,id:'eq.'+target.id,status:'not.in.(converted,closed)'},body:{next_follow_up_date:day,follow_up_date:day}});}
  const prior=await rows('wa_events',gym,{contact_id:'eq.'+c.id,action:'eq.business.request','details->>kind':'eq.trial','details->>status':'eq.scheduled',limit:'100'});
  for(const e of prior){if(e.id===saved.id)continue;const date=dateOf(e.details);if(date&&date!==day)oldDates.push(date);await database('wa_events',{method:'PATCH',params:{gym_id:'eq.'+gym,id:'eq.'+e.id},body:{details:{...e.details,status:'rescheduled',rescheduled_to:day,replaced_by:saved.id}}});await database('wa_jobs',{method:'PATCH',params:{gym_id:'eq.'+gym,'payload->>staff_request_id':'eq.'+e.id,status:'in.(pending,claimed)'},body:{status:'cancelled',last_error:'Trial replaced by '+saved.id}});}
  const pending=await rows('wa_jobs',gym,{contact_id:'eq.'+c.id,'payload->>automation':'eq.trial_reminder',status:'in.(pending,claimed)',limit:'100'});
  for(const j of pending)if(j.payload.trial_date!==day)await database('wa_jobs',{method:'PATCH',params:{gym_id:'eq.'+gym,id:'eq.'+j.id,status:'in.(pending,claimed)'},body:{status:'cancelled',last_error:'Customer rescheduled the trial to '+day}});
  if(oldDates.length)await database('wa_events',{method:'POST',body:{gym_id:gym,contact_id:c.id,action:'trial.customer_rescheduled',details:{old_dates:[...new Set(oldDates)],trial_date:day,enquiry_id:target?.id||null,request_id:saved.id,source:'Customer WhatsApp date selection'}}});
  return {enquiry_id:target?.id||saved.details.enquiry_id||null,rescheduled_from:[...new Set([...(saved.details.rescheduled_from||[]),...oldDates])]};
 }
 return {context,sync};
}
module.exports={createTrialSchedule};
