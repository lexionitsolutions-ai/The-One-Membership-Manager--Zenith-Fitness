const {buildMemberReviews}=require('./memberReviewData');
const {createBusinessStore}=require('./whatsappBusinessStore');
const crypto=require('node:crypto');
const CODE='ZENITH2027',HOURS=72;
const phone=value=>{let p=String(value||'').replace(/\D/g,'');if(p.length===10)p='91'+p;return /^[1-9]\d{9,14}$/.test(p)?p:null;};
const dayOf=time=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(time));
const shift=(day,n)=>new Date(Date.parse(day+'T12:00:00+05:30')+n*86400000).toISOString().slice(0,10);
const at=(day,hour)=>new Date(`${day}T${String(hour).padStart(2,'0')}:00:00+05:30`).toISOString();
const dueDate=row=>row.next_follow_up_date||row.follow_up_date||row.return_date;
const trialDate=request=>request.details.trial_date||(request.details.arrival_at?dayOf(Date.parse(request.details.arrival_at)):null);
const pretty=day=>new Date(day+'T12:00:00+05:30').toLocaleDateString('en-IN',{day:'numeric',month:'long',year:'numeric',timeZone:'Asia/Kolkata'});
function phases(day,now,includeYesterday=false){
 const today=dayOf(now);if(new Date(day+'T12:00:00+05:30').getUTCDay()===0)return [];
 if(day===shift(today,-1)&&includeYesterday)return now<Date.parse(at(today,20))?[{phase:'after_trial',due:at(today,9),expiry:at(today,20)}]:[];
 if(day<today)return [];
 return [{phase:'day_before',due:at(shift(day,-1),9),expiry:at(day,0)},{phase:'trial_day',due:at(day,6),expiry:at(day,22)},{phase:'after_trial',due:at(shift(day,1),9),expiry:at(shift(day,1),20)}].filter(p=>Date.parse(p.expiry)>now);
}
function trialText(name,day,phase){
 const intro=`Hi ${name||'there'}! 💙\n\n`;
 if(phase==='after_trial')return intro+`Your free trial at Zenith Fitness was scheduled for *${pretty(day)}*. We’re looking forward to having you join us! 💪\n\nWould you like to enrol for a membership? If you missed your trial, would you like to reschedule it?\n\nReply *JOIN* to explore memberships or *RESCHEDULE* to choose another trial date. We’d love to see you! 💙`;
 return intro+`A friendly reminder that your *FREE trial at Zenith Fitness is scheduled for ${pretty(day)}*. ${phase==='trial_day'?'Your trial is today—don’t miss it!':'We hope to see you soon!'} 🏋️\n\nBehind ITI College, Hanuman Nagar, Pachgaon Road, Kolhapur.\n\nNeed help? Just reply here.`;
}
function offerText(name){return `Hi ${name||'there'}! 💙\n\n*Thinking about rejoining Zenith Fitness?* We’d love to see you again!\n\nWe’ve upgraded our facilities and have an exciting offer for you:\n\n🎁 *Flat ₹500 OFF a membership of 3 months or longer*\n*Code: ${CODE}*\n\nShow this message at the reception counter. This old-member offer is valid for *3 days after you receive this message*.\n\nReply *YES* if you’d like to renew. Our reception desk will contact you and help you get started again.`;}
function createFollowups({database,rows,settings,rpc,enqueue}){
 const store=createBusinessStore({database,rows});
 const events=(gym,action,params={})=>rows('wa_events',gym,{action:'eq.'+action,...params});
 async function all(table,gym,params={}){const out=[];for(let offset=0;;offset+=1000){const page=await rows(table,gym,{...params,limit:'1000',offset:String(offset)});out.push(...page);if(page.length<1000)return out;}}
 async function contact(gym,p,name){let [c]=await rows('wa_contacts',gym,{phone:'eq.'+p});if(!c)[c]=await database('wa_contacts',{method:'POST',merge:true,params:{on_conflict:'gym_id,phone'},body:{gym_id:gym,phone:p,name:name||null}});return c;}
 async function memberByPhone(gym,p){const variants=[p,p.slice(2),'+'+p];return (await rows('members',gym,{phone:'in.('+variants.join(',')+')',limit:'5'}))[0];}
 async function active(gym,member){return (await rows('memberships',gym,{member_id:'eq.'+member,status:'eq.confirmed',end_date:'gte.'+dayOf(Date.now()),limit:'1'})).length>0;}
 async function knowledge(gym,topic){const [k]=await rows('wa_knowledge',gym,{topic:'eq.'+topic,approved:'eq.true',valid_from:'lte.'+new Date().toISOString(),or:'(valid_until.is.null,valid_until.gt.'+new Date().toISOString()+')',limit:'1'});return k;}
 async function queueTrial(gym,c,date,source,now){
  if(c.opted_out||c.human_takeover||c.sales_refused||source.type==='enquiry'&&!c.consent_at)return 0;
  const k=await knowledge(gym,'automation:trial_reminders');if(!k)return 0;let count=0;
  for(const p of phases(date,now,true)){
   const key=`trial-reminder:${c.phone}:${date}:${p.phase}`;
   const prior=await rows('wa_jobs',gym,{dedupe_key:'eq.'+key,limit:'1'});if(prior.length)continue;
   // Newly booked trials already have a confirmation; don't replay a reminder whose time preceded booking.
   if(source.type==='flexible'&&Date.parse(source.created_at)>Date.parse(p.due))continue;
   await enqueue(gym,c.id,'manual',trialText(c.name,date,p.phase),p.due,p.expiry,key,{automation:'trial_reminder',phase:p.phase,trial_date:date,source,approved_knowledge:[{id:k.id,updated_at:k.updated_at}]});count++;
  }return count;
 }
 async function plan(gym,{force=false}={}){
  const [config]=await events(gym,'automation.followup_config',{limit:'1'});if(!config?.details.enabled)return {enabled:false};
  const now=Date.now(),today=dayOf(now),yesterday=shift(today,-1);
  if(!force&&Date.parse(config.details.next_scan_at)>now)return {scanned:false};
  const lock=await database('wa_events',{method:'PATCH',params:{gym_id:'eq.'+gym,id:'eq.'+config.id,...(!force?{or:'(details->>next_scan_at.is.null,details->>next_scan_at.lt.'+new Date(now).toISOString()+')'}:{})},body:{details:{...config.details,next_scan_at:new Date(now+60000).toISOString(),last_scan_day:today}}});if(!lock.length)return {scanned:false};
  const s=await settings(gym);if(!s.scheduler_enabled||s.emergency_stop)return {paused:true};
  let trialJobs=0,oldJobs=0;const blocked={consent:0,stopped:0};
  // Flexible WhatsApp bookings carry the customer's explicit reservation request, not marketing consent.
  for(const e of await all('wa_events',gym,{action:'eq.business.request','details->>kind':'eq.trial','details->>status':'eq.scheduled'})){
   const r=e.details,date=trialDate(r);if(!date||date<yesterday||date>shift(today,2))continue;
   const [c]=await rows('wa_contacts',gym,{id:'eq.'+r.contact_id});if(c)trialJobs+=await queueTrial(gym,c,date,{type:'flexible',id:r.id,created_at:r.created_at},now);
  }
  const enquiries=await all('enquiries',gym,{or:`(next_follow_up_date.gte.${yesterday},follow_up_date.gte.${yesterday})`});
  for(const e of enquiries){
   const date=dueDate(e),p=phone(e.phone);if(!p||!date||date<yesterday||date>shift(today,1)||['closed','converted'].includes(e.status)||['Admission Done','Not Interested','Wrong Number'].includes(e.lead_status))continue;
   if(await memberByPhone(gym,p))continue;
   const c=await contact(gym,p,e.full_name);if(!c.consent_at){blocked.consent++;continue;}trialJobs+=await queueTrial(gym,c,date,{type:'enquiry',id:e.id},now);
  }
  const bulk=config.details.bulk_offer,bulkPending=bulk?.enabled&&!bulk.prepared_at;
  const bulkByExpiry=!!(bulkPending&&bulk.mode==='expiry_months'&&bulk.months?.length&&bulk.months.every(m=>/^\d{4}-\d{2}$/.test(m)));
  const bulkByDate=!!(bulkPending&&/^\d{4}-\d{2}-\d{2}$/.test(bulk.from||'')&&/^\d{4}-\d{2}-\d{2}$/.test(bulk.through||''));
  const inBulk=r=>bulkByExpiry?bulk.months.includes(r.expiry_month):bulkByDate&&r.next_follow_up_date>=bulk.from&&r.next_follow_up_date<=bulk.through;
  const reviews=await all('member_reviews',gym,bulkByExpiry?{}:{or:`(next_follow_up_date.in.(${today},${yesterday}),return_date.in.(${today},${yesterday})${bulkByDate?`,and(next_follow_up_date.gte.${bulk.from},next_follow_up_date.lte.${bulk.through}),and(return_date.gte.${bulk.from},return_date.lte.${bulk.through})`:''})`});
  const ids=[...new Set(reviews.map(r=>r.member_id))];
  if(ids.length||bulkByExpiry){
   const [members,memberships,reserved]=await Promise.all([all('members',gym,bulkByExpiry?{}:{id:'in.('+ids.join(',')+')'}),all('memberships',gym,{...(bulkByExpiry?{}:{member_id:'in.('+ids.join(',')+')'}),status:'eq.confirmed'}),all('reserved_device_ids',gym)]);
   const due=buildMemberReviews({gymId:gym,members,memberships,memberReviews:reviews,reserved_devices:reserved},today).filter(r=>!r.returned&&([today,yesterday].includes(r.next_follow_up_date)||inBulk(r))&&!['Not Interested','Wrong Number'].includes(r.review_status));
   const k=await knowledge(gym,'offer:'+CODE);
   const processedPhones=new Set();
   async function queueReview(r){
    if(now>=Date.parse(at(today,20))&&!inBulk(r))return;
    const p=phone(r.phone);if(!p||!k||processedPhones.has(p))return;processedPhones.add(p);const c=await contact(gym,p,r.member_name);
    if(c.opted_out||c.human_takeover||c.sales_refused){blocked.stopped++;return;}if(!c.consent_at){blocked.consent++;return;}
    const key=`rejoin:${CODE}:${r.id}:${r.next_follow_up_date}`;
    if((await rows('wa_jobs',gym,{dedupe_key:'eq.'+key,limit:'1'})).length)return;
    if((await rows('wa_jobs',gym,{contact_id:'eq.'+c.id,'payload->>offer_code':'eq.'+CODE,status:'in.(pending,claimed,sending)',limit:'1'})).length)return;
    const recent=await offerFor(gym,c);if(recent&&!recent.expired)return;
    const isBulk=inBulk(r);
    await enqueue(gym,c.id,'member_review',offerText(r.member_name),new Date(now).toISOString(),isBulk?new Date(now+30*86400000).toISOString():at(today,20),key,{automation:'rejoin_offer',offer_code:CODE,offer_hours:HOURS,member_id:r.member_id,membership_id:r.id,review_id:r.review_id,source_date:r.next_follow_up_date,...(isBulk?{bulk_campaign:bulk.id}:{}),approved_knowledge:[{id:k.id,updated_at:k.updated_at}]});oldJobs++;processedPhones.add(p);
   }
   // Bound database concurrency so historical batches fit the hosted request deadline.
   for(let offset=0;offset<due.length;offset+=8)await Promise.all(due.slice(offset,offset+8).map(queueReview));
  }
  const summary={scanned:true,day:today,trial_jobs:trialJobs,rejoin_jobs:oldJobs,blocked};
  if(bulkPending){const [fresh]=await events(gym,'automation.followup_config',{id:'eq.'+config.id});if(fresh?.details.bulk_offer?.id===bulk.id)await database('wa_events',{method:'PATCH',params:{gym_id:'eq.'+gym,id:'eq.'+config.id},body:{details:{...fresh.details,bulk_offer:{...fresh.details.bulk_offer,prepared_at:new Date().toISOString(),queued_jobs:oldJobs}}}});}
  if(trialJobs||oldJobs||config.details.last_scan_day!==today)await database('wa_events',{method:'POST',body:{gym_id:gym,action:'automation.followup_scan',details:summary}});return summary;
 }
 async function eligible(gym,j){
  if(!j.payload?.automation)return true;const s=await settings(gym);if(!s.scheduler_enabled||s.emergency_stop||!s.production_approved)return false;
  const [c]=await rows('wa_contacts',gym,{id:'eq.'+j.contact_id});if(!c||c.opted_out||c.human_takeover||c.sales_refused)return false;
  const p=j.payload,today=dayOf(Date.now()),hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',hourCycle:'h23'}).format(new Date()));
  if(p.automation==='rejoin_offer'){
   if(!c.consent_at||!p.member_id||await active(gym,p.member_id))return false;
   if(p.bulk_campaign){const [config]=await events(gym,'automation.followup_config',{limit:'1'});const bulk=config?.details.bulk_offer;if(!bulk?.enabled||bulk.id!==p.bulk_campaign)return false;if(bulk.mode==='expiry_months'){const [period]=await rows('memberships',gym,{id:'eq.'+p.membership_id,member_id:'eq.'+p.member_id,status:'eq.confirmed'});if(!period||!bulk.months?.includes(period.end_date.slice(0,7)))return false;}else if(p.source_date<bulk.from||p.source_date>bulk.through)return false;}
   if(!p.review_id)return !!p.bulk_campaign;
   const [r]=await rows('member_reviews',gym,{id:'eq.'+p.review_id});return !!r&&(p.bulk_campaign||dueDate(r)===p.source_date)&&!['Not Interested','Came Back & Renewed'].includes(r.status);
  }
  if(p.automation!=='trial_reminder'||hour<(p.phase==='trial_day'?6:9)||hour>=(p.phase==='trial_day'?22:20))return false;
  if(p.phase==='trial_day'&&p.trial_date!==today||p.phase==='day_before'&&p.trial_date!==shift(today,1)||p.phase==='after_trial'&&p.trial_date!==shift(today,-1))return false;
  if(p.source.type==='enquiry'){
   if(!c.consent_at)return false;const [e]=await rows('enquiries',gym,{id:'eq.'+p.source.id});return !!e&&dueDate(e)===p.trial_date&&!['closed','converted'].includes(e.status)&&!['Admission Done','Not Interested','Wrong Number'].includes(e.lead_status)&&!await memberByPhone(gym,c.phone);
  }
  const r=await store.request(gym,p.source.id,c.id);if(!r||r.kind!=='trial'||r.status!=='scheduled'||trialDate(r)!==p.trial_date)return false;
  const member=await memberByPhone(gym,c.phone);return !member||!await active(gym,member.id);
 }
 async function offerFor(gym,c){
  const [j]=await rows('wa_jobs',gym,{contact_id:'eq.'+c.id,kind:'eq.member_review','payload->>offer_code':'eq.'+CODE,status:'eq.sent',order:'sent_at.desc',limit:'1'});if(!j)return null;
  const [e]=await events(gym,'automation.offer_delivery',{'details->>job_id':'eq.'+j.id,limit:'1'});
  const received=e?.details.delivered_at||j.sent_at,expires=new Date(Date.parse(received)+HOURS*3600000).toISOString();
  return {job_id:j.id,code:CODE,expires_at:expires,delivery_confirmed:!!e?.details.delivered_at,expired:Date.parse(expires)<=Date.now(),member_id:j.payload.member_id,membership_id:j.payload.membership_id};
 }
 async function trialCheck(gym,c){const [j]=await rows('wa_jobs',gym,{contact_id:'eq.'+c.id,status:'eq.sent',order:'sent_at.desc',limit:'1'});return j?.payload?.automation==='trial_reminder'&&j.payload.phase==='after_trial'?{job_id:j.id,date:j.payload.trial_date,source:j.payload.source}:null;}
 async function receipt(gym,id,status){
  if(!['delivered','read','played'].includes(status))return;
  const [j]=await rows('wa_jobs',gym,{provider_id:'eq.'+id,'payload->>offer_code':'eq.'+CODE,limit:'1'});if(!j)return;
  const [old]=await events(gym,'automation.offer_delivery',{'details->>job_id':'eq.'+j.id,limit:'1'});if(old)return;
  const h=crypto.createHash('sha256').update('offer-delivery:'+j.id).digest('hex').slice(0,32),eventId=`${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
  await database('wa_events',{method:'POST',ignore:true,params:{on_conflict:'id'},body:{id:eventId,gym_id:gym,contact_id:j.contact_id,action:'automation.offer_delivery',details:{job_id:j.id,delivered_at:new Date().toISOString(),status}}});
 }
 return {plan,eligible,offerFor,receipt,queueTrial,trialCheck};
}
module.exports={createFollowups,trialText,offerText,phases,trialDate,dayOf};
