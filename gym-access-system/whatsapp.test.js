const {test}=require('node:test'),assert=require('node:assert/strict'),express=require('express');
const {createWhatsappRouter}=require('./whatsappRoutes');const {explicitStop,explicitRefusal}=require('./whatsappPolicy');
const gym='aa000000-0000-4000-8000-000000000001',contact='aa000000-0000-4000-8000-000000000002',job='aa000000-0000-4000-8000-000000000003',lease='aa000000-0000-4000-8000-000000000004';
async function fixture(run){
 process.env.SUPABASE_URL='https://test.supabase.co';process.env.SUPABASE_SECRET_KEY='server-secret';process.env.WHATSAPP_AGENT_TOKEN='t'.repeat(40);process.env.OPEN_OPERATIONS_GYM_ID=gym;
 let role='admin';const calls=[];
 const mock=async(url,options)=>{const u=new URL(url),body=options.body?JSON.parse(options.body):null;calls.push({u,options,body});
  if(u.pathname==='/rest/v1/wa_settings')return Response.json([{gym_id:gym,emergency_stop:true,agent_enabled:false,scheduler_enabled:false,production_approved:false,test_numbers:[],health:{},last_heartbeat:null}]);
  if(u.pathname.startsWith('/rest/v1/rpc/'))return Response.json(u.pathname.endsWith('wa_claim')?null:u.pathname.endsWith('wa_overview')?{pending:0,failed:0,handover:0}:{saved:true});
  if(u.pathname==='/rest/v1/wa_contacts')return Response.json([{id:contact,gym_id:gym,phone:'919999999999'}]);
  if(u.pathname==='/rest/v1/wa_jobs'&&u.searchParams.get('lease_token'))return Response.json([{id:job,gym_id:gym,contact_id:contact,kind:'inbound',status:'claimed',lease_token:lease,body:'Hello'}]);
  return Response.json([]);
 };
 const app=express();app.use(express.json());app.use('/wa',createWhatsappRouter({authenticated:async req=>{if(req.headers['x-staff']!=='yes')throw Object.assign(new Error('Sign in'),{status:401});return {staff:{id:'staff',gym_id:gym,user_id:'user',role,full_name:'Staff'}};},requireRole:(staff,roles)=>{if(!roles.includes(staff.role))throw Object.assign(new Error('Forbidden'),{status:403});},fetchImpl:mock}));app.use((e,req,res,next)=>res.status(e.status||500).json({error:e.message}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port+'/wa';
 try{await run({calls,setRole:r=>role=r,get:(route,headers={})=>fetch(base+route,{headers}),post:(route,body,headers={})=>fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)})});}finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
}
test('WhatsApp integration token cannot substitute for staff permissions; browser cannot execute arbitrary tools',()=>fixture(async({post,calls})=>{
 assert.equal((await post('/integration/claim',{kind:'outbound'})).status,401);
 const headers={Authorization:'Bearer '+'t'.repeat(40)};
 assert.equal((await post('/integration/claim',{kind:'outbound',target_gym:'forged'},headers)).status,200);
 assert.equal(calls.at(-1).body.target_gym,gym);
 assert.equal((await post('/integration/tool',{job_id:job,lease,name:'delete_member',args:{}},headers)).status,400);
 assert.equal((await post('/settings',{agent_enabled:true},headers)).status,401);
}));
test('reception can queue manual messages and hand over but cannot activate production or provider controls',()=>fixture(async({post,setRole,calls})=>{
 setRole('receptionist');const h={'x-staff':'yes'};
 for(const route of ['/settings','/command','/retry/'+job])assert.equal((await post(route,{production_approved:true,action:'connect'},h)).status,403);
 assert.equal((await post('/send',{phone:'9999999999',text:'Manual help',requestId:job},h)).status,200);
 assert.equal(calls.find(c=>c.u.pathname.endsWith('/wa_enqueue')).body.message_kind,'manual');
 assert.equal((await post('/contacts/'+contact,{human_takeover:true},h)).status,200);
 assert.ok(calls.some(c=>c.u.pathname.endsWith('/wa_jobs')&&c.body?.status==='cancelled'));
 assert.equal((await post('/contacts/'+contact,{opted_out:false},h)).status,403);
 setRole('trainer');assert.equal((await post('/send',{phone:'9999999999',text:'No',requestId:job},h)).status,403);
}));
test('admin settings enforce minimum spacing and do not return credentials',()=>fixture(async({get,post})=>{
 const h={'x-staff':'yes'};assert.equal((await post('/settings',{min_gap_seconds:0},h)).status,400);
 assert.equal((await post('/settings',{min_gap_seconds:15,contact_gap_seconds:60,emergency_stop:true,production_approved:false},h)).status,200);
 const result=await get('/state',h);assert.equal(result.status,200);const text=await result.text();assert.ok(!text.includes('server-secret'));assert.ok(!text.includes('tttttttttttt'));assert.equal(JSON.parse(text).online,false);
}));
test('explicit opt-out is detected at ingestion without the AI model',()=>fixture(async({post,calls})=>{
 const h={Authorization:'Bearer '+'t'.repeat(40)};await post('/integration/ingest',{phone:'9999999999',provider_id:'id',text:'please stop messaging me'},h);
 assert.equal(calls.at(-1).body.explicit_stop,true);
 assert.equal(explicitStop('do not stop messaging me'),false);assert.equal(explicitRefusal('Call later, I may join'),false);
}));
