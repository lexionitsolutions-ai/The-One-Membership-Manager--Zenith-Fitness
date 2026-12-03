const {test}=require('node:test'),assert=require('node:assert/strict');
const {createBusinessHandler,validArrival,safeImage}=require('./whatsappBusiness');
const {createBusinessStore}=require('./whatsappBusinessStore');
const records=require('../scripts/whatsapp-business-knowledge.json');
const gym='aa000000-0000-4000-8000-000000000001',cid='aa000000-0000-4000-8000-000000000002';
function fixture({identity='unknown',paused=false,offer=null}={}){
 let seq=0,job={id:'bb000000-0000-4000-8000-000000000001',kind:'inbound',contact_id:cid,lease_token:'lease',body:'Customer text',payload:{}};
 const tables={wa_events:[],wa_contacts:[{id:cid,gym_id:gym,phone:'919876540001',name:null}],wa_jobs:[],wa_knowledge:records.map(r=>({...r,gym_id:gym,approved:true}))},enqueued=[],rpcCalls=[];
 const rows=async(table,target,params={})=>{
  let found=(tables[table]||[]).filter(r=>r.gym_id===target);
  for(const [k,v] of Object.entries(params))if(String(v).startsWith('eq.'))found=found.filter(r=>String(k.includes('->>')?r[k.split('->>')[0]]?.[k.split('->>')[1]]:r[k])===v.slice(3));
  if(params.order==='created_at.desc')found=[...found].reverse();return found.slice(0,Number(params.limit||1000));
 };
 const database=async(table,{method,body,params={}})=>{
  if(method==='PATCH'){const found=await rows(table,gym,params);for(const r of found)Object.assign(r,body);return found;}
  if(method==='POST'){const list=tables[table]||(tables[table]=[]),existing=body.id?list.find(r=>r.id===body.id):params.on_conflict==='gym_id,phone'?list.find(r=>r.gym_id===body.gym_id&&r.phone===body.phone):null;
   if(existing){Object.assign(existing,body);return [existing];}const row={id:body.id||'id-'+(++seq),...body};list.push(row);return [row];}
  throw Error('Unsupported database operation');
 };
 const rpc=async(name,target,args)=>{rpcCalls.push({name,args});return args.tool_name==='lookup_contact'?{kind:identity}:{saved:true,due_at:args.args?.due_at};};
 const handler=createBusinessHandler({database,rows,rpc,settings:async()=>({agent_enabled:!paused,emergency_stop:false,production_approved:false,test_numbers:['919876540001']}),enqueue:async(...a)=>{enqueued.push(a);return 'job';},activeJob:async()=>job,followups:{offerFor:async()=>offer}});
 const store=createBusinessStore({database,rows});
 const seedRoutes=()=>{tables.wa_events.push({id:'route-a',gym_id:gym,action:'business.staff_route',details:{phone:'919876540002',full_name:'Sonali',active:true,kinds:['admission','renewal','payment_proof','callback','trial','rejoin_interest']}},{id:'route-b',gym_id:gym,action:'business.staff_route',details:{phone:'919876540001',full_name:'Rajvardhan',active:true,kinds:['admission','renewal','payment_proof','callback','trial','complaint','question','rejoin_interest']}});};
 seedRoutes();return {run:b=>handler(gym,b),tables,enqueued,rpcCalls,store,setJob:j=>{job={...job,...j};}};
}
test('backend takes plan price only from approved catalog and preserves member identity',async()=>{
 for(const identity of ['unknown','existing_member','former_member']){
  const f=fixture({identity});const r=await f.run({action:'request',kind:'admission',data:{name:'Customer',plan_code:'male-1y',amount:1}});
  assert.equal(r.details.plan.amount,9991);assert.equal(r.status,'verification_pending');assert.equal(f.enqueued.length,2);
  assert.equal(f.rpcCalls.some(c=>c.args.tool_name==='create_enquiry'),identity==='unknown');
  assert.ok(f.enqueued.every(c=>['919876540002','919876540001'].includes(f.tables.wa_contacts.find(x=>x.id===c[1]).phone)));
  assert.ok(!Object.keys(f.tables).includes('payments'));
 }
});
test('backend rejects unknown plans and requests while paused',async()=>{
 await assert.rejects(fixture().run({action:'request',kind:'renewal',data:{name:'Customer',plan_code:'invented'}}),/approved membership/);
 await assert.rejects(fixture({paused:true}).run({action:'flow'}),/paused/);
});
test('complaints and unanswered questions notify only Rajvardhan and record deferred handover',async()=>{
 for(const kind of ['complaint','question']){const f=fixture();await f.run({action:'request',kind});assert.equal(f.enqueued.length,1);assert.equal(f.tables.wa_contacts.find(c=>c.id===f.enqueued[0][1]).phone,'919876540001');assert.equal((await f.store.flow(gym,cid)).stage,'paused');}
});
test('retries reuse the request id and notification dedupe key',async()=>{
 const f=fixture(),b={action:'request',kind:'callback',data:{name:'Customer',due_at:new Date(Date.now()+3600000).toISOString()}};
 await f.run(b);await f.run(b);assert.equal(f.tables.wa_events.filter(e=>e.action==='business.request').length,1);assert.equal(f.enqueued[0][6],f.enqueued[2][6]);
});
test('payment screenshots require an active matching request and remain unverified',async()=>{
 const image={imageMessage:{URL:'https://mmg.whatsapp.net/proof',mimetype:'image/png',fileLength:100,mediaKey:'key'}};
 const f=fixture();await assert.rejects(f.run({action:'request',kind:'payment_proof'}),/active membership/);
 await f.run({action:'request',kind:'renewal',data:{name:'Customer',plan_code:'female-3m'}});
 f.setJob({id:'bb000000-0000-4000-8000-000000000002',payload:{image},body:''});
 const r=await f.run({action:'request',kind:'payment_proof'});assert.equal(r.status,'verification_pending');assert.equal(r.details.plan.amount,3999);assert.ok(r.details.image);assert.equal(f.enqueued.length,4);assert.match(f.enqueued[2][3],/Verify receipt/);
});
test('trial validation refuses Sundays, impossible dates, past times and closed hours',()=>{
 const now=Date.parse('2026-12-04T08:00:00+05:30');assert.equal(validArrival('2026-12-05T07:00:00+05:30',now),true);
 for(const date of ['2026-12-06T07:00:00+05:30','2026-12-04T07:00:00+05:30','2026-12-05T22:00:00+05:30','2026-12-05T05:59:00+05:30','2026-12-07T07:00:00+05:30','2026-11-31T07:00:00+05:30'])assert.equal(validArrival(date,now),false);
});
test('media metadata cannot point at private or arbitrary download hosts',()=>{
 for(const URL of ['http://127.0.0.1/secret','https://example.com/image','file:///etc/passwd','https://whatsapp.net.evil.test/image'])assert.equal(safeImage({imageMessage:{URL,mimetype:'image/png',fileLength:10}}),null);
 assert.equal(safeImage({imageMessage:{URL:'https://mmg.whatsapp.net/image',mimetype:'image/png',fileLength:6000000}}),null);
 const image=safeImage({imageMessage:{URL:'https://mmg.whatsapp.net/image',mimetype:'image/png',fileLength:10,JPEGThumbnail:'discard'}});assert.ok(image);assert.equal(image.imageMessage.JPEGThumbnail,undefined);
});
test('old-member YES requires a sent offer and creates no prospect or financial transaction',async()=>{
 await assert.rejects(fixture().run({action:'request',kind:'rejoin_interest'}),/No sent old-member offer/);
 const f=fixture({offer:{code:'ZENITH2027',member_id:'member',membership_id:'period',expires_at:'2026-12-06T09:00:00Z',expired:false,delivery_confirmed:true}});
 const r=await f.run({action:'request',kind:'rejoin_interest'});assert.equal(r.status,'pending');assert.equal(r.details.discount,500);assert.equal(r.details.minimum_months,3);assert.equal(f.enqueued.length,2);assert.ok(!f.rpcCalls.some(c=>c.args.tool_name==='create_enquiry'));assert.equal((await f.store.flow(gym,cid)).stage,'paused');
});
