const {test}=require('node:test'),assert=require('node:assert/strict');
const {createTrialSchedule}=require('./whatsappTrialSchedule');
function fixture(){
 const c={id:'customer',phone:'919876540001',name:'Test Customer'},gym='gym';
 const old={id:'old-trial',gym_id:gym,contact_id:c.id,action:'business.request',details:{id:'old-trial',kind:'trial',status:'scheduled',contact_id:c.id,customer_name:c.name,details:{trial_date:'2026-12-03',enquiry_id:'lead'}}};
 const saved={id:'new-trial',gym_id:gym,contact_id:c.id,kind:'trial',status:'scheduled',details:{trial_date:'2026-12-05'}};
 const tables={enquiries:[{id:'lead',gym_id:gym,phone:'+91 98765 40001',full_name:c.name,status:'contacted',follow_up_date:'2026-12-03',next_follow_up_date:'2026-12-03'},{id:'other-lead',gym_id:gym,phone:'9876540002',status:'new',next_follow_up_date:'2026-12-03'}],wa_events:[old,{id:saved.id,gym_id:gym,contact_id:c.id,action:'business.request',details:saved}],wa_jobs:[{id:'old-reminder',gym_id:gym,contact_id:c.id,status:'pending',payload:{automation:'trial_reminder',trial_date:'2026-12-03'}},{id:'other-reminder',gym_id:gym,contact_id:'someone-else',status:'pending',payload:{automation:'trial_reminder',trial_date:'2026-12-03'}},{id:'staff-alert',gym_id:gym,status:'pending',payload:{staff_request_id:'old-trial'}}]};
 function matches(r,p){for(const [key,val] of Object.entries(p)){if(['order','limit','offset','select'].includes(key))continue;const actual=key.includes('->>')?r[key.split('->>')[0]]?.[key.split('->>')[1]]:r[key];if(val.startsWith('eq.')&&String(actual)!==val.slice(3))return false;if(val.startsWith('in.(')&&!val.slice(4,-1).split(',').includes(actual))return false;if(val.startsWith('not.in.(')&&val.slice(8,-1).split(',').includes(actual))return false;}return true;}
 const rows=async(table,g,p={})=>(tables[table]||[]).filter(r=>r.gym_id===g&&matches(r,p));
 const database=async(table,{method,body,params={}})=>{if(method==='POST'){tables[table].push(body);return [body];}const found=(tables[table]||[]).filter(r=>matches(r,params));for(const r of found)Object.assign(r,body);return found;};
 return {api:createTrialSchedule({database,rows}),tables,c,gym,saved};
}
test('rescheduling moves the same enquiry to the new day and cancels the old schedule',async()=>{
 const f=fixture();const linked=await f.api.sync(f.gym,f.c,f.saved,{type:'enquiry',id:'lead'});assert.equal(f.tables.enquiries[0].next_follow_up_date,'2026-12-05');assert.equal(f.tables.enquiries[0].follow_up_date,'2026-12-05');assert.equal(f.tables.enquiries.length,2);assert.equal(f.tables.enquiries[1].next_follow_up_date,'2026-12-03');assert.equal(f.tables.wa_events[0].details.status,'rescheduled');assert.equal(f.tables.wa_jobs[0].status,'cancelled');assert.equal(f.tables.wa_jobs[1].status,'pending');assert.equal(f.tables.wa_jobs[2].status,'cancelled');assert.deepEqual(linked.rescheduled_from,['2026-12-03']);
});
test('an enquiry belonging to another phone cannot be rescheduled',async()=>{
 const f=fixture();await assert.rejects(f.api.sync(f.gym,f.c,f.saved,{type:'enquiry',id:'other-lead'}),/no longer eligible/);assert.equal(f.tables.enquiries[1].next_follow_up_date,'2026-12-03');
});
test('phone normalisation finds the correct receptionist enquiry and retry retains prior dates',async()=>{
 const f=fixture();const linked=await f.api.sync(f.gym,f.c,f.saved,{type:'flexible',id:'old-trial'});f.saved.details={...f.saved.details,...linked};const again=await f.api.sync(f.gym,f.c,f.saved,{type:'flexible',id:'old-trial'});assert.deepEqual(again.rescheduled_from,['2026-12-03']);assert.equal(again.enquiry_id,'lead');
});
