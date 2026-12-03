const {test}=require('node:test'),assert=require('node:assert/strict');
const {createFollowups,phases,trialText,offerText,dayOf}=require('./whatsappFollowups');
const {validTrialDay}=require('./whatsappBusiness');
function fixture(){
 const gym='gym',contact={id:'contact',gym_id:gym,phone:'919876540001',consent_at:'2026-12-01',opted_out:false,human_takeover:false,sales_refused:false};
 const tables={wa_contacts:[contact],wa_events:[],wa_jobs:[],enquiries:[],members:[],member_reviews:[],memberships:[],wa_knowledge:[{id:'knowledge',gym_id:gym,topic:'automation:trial_reminders',approved:true,updated_at:'version'}]};
 const rows=async(table,g,p={})=>{let found=(tables[table]||[]).filter(r=>r.gym_id===g);for(const [key,value] of Object.entries(p)){
  const actual=r=>key.startsWith('payload->>')?r.payload?.[key.slice(10)]:key.startsWith('details->>')?r.details?.[key.slice(10)]:r[key];
  if(String(value).startsWith('eq.'))found=found.filter(r=>String(actual(r))===value.slice(3));
  if(String(value).startsWith('gte.'))found=found.filter(r=>actual(r)>=value.slice(4));
 }return found.slice(0,Number(p.limit||1000));};
 const database=async(table,{method,body})=>{if(method==='POST'){const list=tables[table]||=[];if(body.id&&list.some(r=>r.id===body.id))return [];list.push(body);return [body];}return [];};
 const queued=[];const enqueue=async(...a)=>{queued.push(a);tables.wa_jobs.push({id:'job-'+queued.length,gym_id:gym,dedupe_key:a[6]});};
 const api=createFollowups({database,rows,settings:async()=>({scheduler_enabled:true,production_approved:true,emergency_stop:false}),enqueue});return {api,gym,contact,tables,queued};
}
test('date-only trial reminders use previous day 9 AM and trial-day 6 AM India time',()=>{
 const p=phases('2026-12-05',Date.parse('2026-12-03T11:00:00+05:30'));assert.equal(p[0].due,'2026-12-04T03:30:00.000Z');assert.equal(p[2].due,'2026-12-06T03:30:00.000Z');assert.equal(p[1].due,'2026-12-05T00:30:00.000Z');assert.equal(phases('2026-12-06',Date.parse('2026-12-03T11:00:00+05:30')).length,0);
 const text=trialText('Customer','2026-12-05','day_before');assert.match(text,/5 December 2026/);assert.doesNotMatch(text,/arrival|AM|PM/);
 assert.match(trialText('Customer','2026-12-02','after_trial'),/enrol for a membership/);
});
test('catch-up checks yesterday attendance without pretending a past trial is upcoming',()=>{
 const p=phases('2026-12-02',Date.parse('2026-12-03T11:00:00+05:30'),true);assert.equal(p[0].phase,'after_trial');assert.equal(phases('2026-12-02',Date.parse('2026-12-03T21:00:00+05:30'),true).length,0);
});
test('reminder deduplication and consent remain effective for receptionist bookings',async()=>{
 const f=fixture(),now=Date.parse('2026-12-03T11:00:00+05:30');await f.api.queueTrial(f.gym,f.contact,'2026-12-04',{type:'enquiry',id:'lead'},now);await f.api.queueTrial(f.gym,f.contact,'2026-12-04',{type:'enquiry',id:'lead'},now);assert.equal(f.queued.length,3);
 const no=fixture();no.contact.consent_at=null;await no.api.queueTrial(no.gym,no.contact,'2026-12-04',{type:'enquiry',id:'lead'},now);assert.equal(no.queued.length,0);
});
test('late WhatsApp booking does not replay an already-passed reminder',async()=>{
 const f=fixture(),now=Date.parse('2026-12-03T11:00:00+05:30');await f.api.queueTrial(f.gym,f.contact,'2026-12-04',{type:'flexible',id:'booking',created_at:'2026-12-03T10:00:00+05:30'},now);assert.equal(f.queued.length,2);assert.equal(f.queued[0][7].phase,'trial_day');
});
test('final reminder gate stops changed, converted, opted-out or staff-paused cases',async()=>{
 const f=fixture(),date=dayOf(Date.now());f.tables.enquiries.push({id:'lead',gym_id:f.gym,phone:f.contact.phone,next_follow_up_date:date,status:'converted',lead_status:'Admission Done'});
 const j={contact_id:'contact',payload:{automation:'trial_reminder',phase:'trial_day',trial_date:date,source:{type:'enquiry',id:'lead'}}};assert.equal(await f.api.eligible(f.gym,j),false);
 f.contact.opted_out=true;assert.equal(await f.api.eligible(f.gym,j),false);f.contact.opted_out=false;f.contact.human_takeover=true;assert.equal(await f.api.eligible(f.gym,j),false);
});
test('old-member offer has exact code, threshold and a 72-hour receipt-based window',async()=>{
 assert.match(offerText('Customer'),/ZENITH2027/);assert.match(offerText('Customer'),/500 OFF/);assert.match(offerText('Customer'),/3 months or longer/);assert.match(offerText('Customer'),/3 days after you receive/);
 const f=fixture();f.tables.wa_jobs.push({id:'offer',gym_id:f.gym,contact_id:'contact',kind:'member_review',status:'sent',sent_at:'2026-12-03T05:00:00Z',provider_id:'provider',payload:{offer_code:'ZENITH2027',member_id:'member',membership_id:'period'}});
 const before=await f.api.offerFor(f.gym,f.contact);assert.equal(before.expires_at,'2026-12-06T05:00:00.000Z');assert.equal(before.delivery_confirmed,false);
 await f.api.receipt(f.gym,'provider','delivered');await f.api.receipt(f.gym,'provider','read');assert.equal(f.tables.wa_events.filter(e=>e.action==='automation.offer_delivery').length,1);assert.equal((await f.api.offerFor(f.gym,f.contact)).delivery_confirmed,true);
});
test('new trial bookings require dates, not invented arrival times',()=>{
 const now=Date.parse('2026-12-04T11:00:00+05:30');assert.equal(validTrialDay('2026-12-05',now),true);assert.equal(validTrialDay('2026-12-06',now),false);assert.equal(validTrialDay('2026-11-31',now),false);
});
test('expiry-month backfill includes unsaved Review Members cases but excludes renewed and refused members',async()=>{
 const gym='gym',tables={wa_events:[{id:'config',gym_id:gym,action:'automation.followup_config',details:{enabled:true,bulk_offer:{id:'jja',enabled:true,mode:'expiry_months',months:['2026-06','2026-07','2026-08']}}}],members:[{id:'a',gym_id:gym,full_name:'Eligible',phone:'9876540001',admission_id:'ZF-1'},{id:'b',gym_id:gym,full_name:'Renewed',phone:'9876540002',admission_id:'ZF-2'},{id:'c',gym_id:gym,full_name:'Refused',phone:'9876540003',admission_id:'ZF-3'}],memberships:[{id:'pa',gym_id:gym,member_id:'a',status:'confirmed',end_date:'2026-06-30'},{id:'pb',gym_id:gym,member_id:'b',status:'confirmed',end_date:'2026-07-31'},{id:'pb-new',gym_id:gym,member_id:'b',status:'confirmed',end_date:'2099-01-01'},{id:'pc',gym_id:gym,member_id:'c',status:'confirmed',end_date:'2026-08-31'}],member_reviews:[{id:'review-c',gym_id:gym,member_id:'c',membership_id:'pc',status:'Not Interested'}],wa_contacts:[{id:'ca',gym_id:gym,phone:'919876540001',consent_at:'2026-01-01'}],wa_jobs:[],wa_knowledge:[{id:'k',gym_id:gym,topic:'offer:ZENITH2027',approved:true,valid_from:'2020-01-01',updated_at:'v'}],enquiries:[],reserved_device_ids:[]};
 function match(r,p){for(const [k,v] of Object.entries(p)){if(['order','offset','limit','or','select'].includes(k))continue;const a=k.includes('->>')?r[k.split('->>')[0]]?.[k.split('->>')[1]]:r[k];if(v.startsWith('eq.')&&String(a)!==v.slice(3))return false;if(v.startsWith('gte.')&&!(a>=v.slice(4)))return false;if(v.startsWith('lte.')&&!(a<=v.slice(4)))return false;if(v.startsWith('in.(')&&!v.slice(4,-1).split(',').includes(a))return false;}return true;}
 const rows=async(table,g,p={})=>(tables[table]||[]).filter(r=>r.gym_id===g&&match(r,p));
 const database=async(table,{method,body,params={}})=>{if(method==='POST'){tables[table].push(body);return [body];}const found=tables[table].filter(r=>match(r,params));for(const r of found)Object.assign(r,body);return found;};
 const queued=[],api=createFollowups({database,rows,settings:async()=>({scheduler_enabled:true,production_approved:true,emergency_stop:false}),enqueue:async(...a)=>queued.push(a)});
 const result=await api.plan(gym,{force:true});assert.equal(result.rejoin_jobs,1);assert.equal(queued[0][7].membership_id,'pa');assert.equal(queued[0][7].review_id,null);assert.equal(queued[0][7].bulk_campaign,'jja');assert.ok(tables.wa_events[0].details.bulk_offer.prepared_at);
});
