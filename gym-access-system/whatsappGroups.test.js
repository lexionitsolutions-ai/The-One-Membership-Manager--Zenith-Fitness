const {test}=require('node:test'),assert=require('node:assert/strict');
const {createGroupDelivery}=require('./whatsappGroups');
function fixture(){
 const gym='gym',route={id:'route',gym_id:gym,action:'business.group_route',details:{jid:'120363000000001@g.us',name:'Team Zenith',active:true,kinds:['trial']}};
 const request={id:'request',contact_id:'customer',kind:'trial',status:'scheduled',details:{arrival_at:new Date(Date.now()+3600000).toISOString()}};
 const events=[route,{id:request.id,gym_id:gym,action:'business.request',details:request}];let stop=false;
 function match(r,p){for(const [key,value] of Object.entries(p)){if(['order','limit'].includes(key))continue;if(key==='or'){if(r.details.lease_until&&Date.parse(r.details.lease_until)>=Date.now())return false;continue;}const actual=key.startsWith('details->>')?r.details[key.slice(10)]:r[key];if(value.startsWith('eq.')&&String(actual)!==value.slice(3))return false;if(value.startsWith('in.(')&&!value.slice(4,-1).split(',').includes(actual))return false;}return true;}
 const rows=async(table,g,p={})=>events.filter(r=>r.gym_id===g&&match(r,p)).map(r=>structuredClone(r));
 const database=async(table,{method,body,params={}})=>{
  if(method==='POST'){const existing=events.find(r=>r.id===body.id);if(!existing)events.push(structuredClone(body));return existing?[]:[body];}
  const targets=events.filter(r=>match(r,params));for(const r of targets)r.details=structuredClone(body.details);return targets.map(r=>structuredClone(r));
 };
 const api=createGroupDelivery({database,rows,settings:async()=>({agent_enabled:true,emergency_stop:stop})});
 return {api,gym,route,request,events,stop:()=>stop=true};
}
test('only trials enter the configured group outbox and retries keep one job',async()=>{
 const f=fixture();await f.api.enqueue(f.gym,{...f.request,kind:'complaint'},'private');assert.equal(f.events.length,2);
 await f.api.enqueue(f.gym,f.request,'Trial details');await f.api.enqueue(f.gym,f.request,'Trial details');assert.equal(f.events.length,3);
 const job=await f.api.next(f.gym);assert.equal(job.group_jid,'120363000000001@g.us');assert.equal((await f.api.begin(f.gym,job)).allowed,true);assert.equal((await f.api.finish(f.gym,{...job,outcome:'sent'})).saved,true);assert.equal(await f.api.next(f.gym),null);
});
test('route lease prevents simultaneous group dispatch and final stop cancels authorisation',async()=>{
 const f=fixture();await f.api.enqueue(f.gym,f.request,'Trial details');const jobs=await Promise.all([f.api.next(f.gym),f.api.next(f.gym)]);assert.equal(jobs.filter(Boolean).length,1);f.stop();assert.equal((await f.api.begin(f.gym,jobs.find(Boolean))).allowed,false);
});
test('crash during group send becomes uncertain and is never automatically replayed',async()=>{
 const f=fixture();await f.api.enqueue(f.gym,f.request,'Trial details');const job=await f.api.next(f.gym);await f.api.begin(f.gym,job);const row=f.events.find(r=>r.action==='business.group_job');row.details.lease_until=new Date(Date.now()-1000).toISOString();f.route.details.lease_until=row.details.lease_until;
 assert.equal(await f.api.next(f.gym),null);assert.equal(row.details.status,'uncertain');
});
test('deleted group route or cancelled trial blocks pending group delivery',async()=>{
 const f=fixture();await f.api.enqueue(f.gym,f.request,'Trial details');f.route.details.active=false;assert.equal(await f.api.next(f.gym),null);assert.equal(f.events.find(r=>r.action==='business.group_job').details.status,'cancelled');
});
test('rejoining interest can notify the explicitly configured team group',async()=>{
 const f=fixture();f.route.details.kinds.push('rejoin_interest');f.request.kind='rejoin_interest';f.request.status='pending';await f.api.enqueue(f.gym,f.request,'Old member replied YES');const job=await f.api.next(f.gym);assert.ok(job);assert.equal((await f.api.begin(f.gym,job)).allowed,true);
});
