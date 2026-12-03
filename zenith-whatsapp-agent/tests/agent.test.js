const {test}=require('node:test');const assert=require('node:assert/strict');
const {config}=require('../src/config');const {Evolution}=require('../src/integrations/evolution');const {normalize}=require('../src/webhooks/normalize');const {runAgent}=require('../src/agent/runner');const {worker}=require('../src/scheduler/worker');const {server}=require('../src/server');
const base={ZENITH_PORTAL_URL:'https://portal.example',ZENITH_AGENT_TOKEN:'t'.repeat(40),EVOLUTION_GLOBAL_API_KEY:'g'.repeat(40),EVOLUTION_INSTANCE_TOKEN:'i'.repeat(40),EVOLUTION_INSTANCE_ID:'dc000000-0000-4000-8000-000000000001',WEBHOOK_TOKEN:'w'.repeat(40)};
test('config rejects missing secrets and public plaintext portal access',()=>{
 assert.throws(()=>config({}),/Configure/);assert.throws(()=>config({...base,ZENITH_PORTAL_URL:'http://public.example'}),/HTTPS/);
 assert.equal(config({...base,ZENITH_PORTAL_URL:'http://host.docker.internal:3001',ALLOW_LOCAL_HTTP:'1'}).instanceName,'zenith-fitness');
 assert.equal(config({...base,AGENT_ENABLED:'false'}).agentAllowed,false);
});
test('an inbound webhook during a busy cycle wakes the worker without waiting for its poll timer',async()=>{
 let release,polled=0;const gate=new Promise(resolve=>release=resolve);
 const portal={call:async op=>{if(op==='poll'){polled++;if(polled===1)await gate;return {};}return {saved:true};}};
 const w=worker({portal,evolution:{status:async()=>({connected:false})},config:{...config(base),agentAllowed:true},logger:{error(){throw Error('Worker failed');}}});
 const first=w.tick();await new Promise(resolve=>setImmediate(resolve));w.wake();release();await first;await new Promise(resolve=>setImmediate(resolve));assert.equal(polled,2);
});
test('Evolution Go 0.7.3 adapter uses instance apikey, send/text and caller-supplied message ID',async()=>{
 const calls=[],e=new Evolution(config(base),async(url,opts)=>{calls.push({url,opts});return Response.json({id:'provider-id'});});
 assert.equal((await e.send({phone:'919999999999',body:'Hello',provider_id:'durable-id'})).id,'provider-id');
 assert.ok(calls[0].url.endsWith('/send/text'));assert.equal(calls[0].opts.headers.apikey,'i'.repeat(40));assert.deepEqual(JSON.parse(calls[0].opts.body),{number:'919999999999',text:'Hello',id:'durable-id',delay:0,formatJid:true});
});

test('a connected provider socket is not a paired WhatsApp login',async()=>{
 for(const loggedIn of [false,true]){
  const e=new Evolution(config(base),async()=>Response.json({data:{Connected:true,LoggedIn:loggedIn}}));
  assert.deepEqual(await e.status(),{connected:loggedIn,loggedIn});
 }
});
test('webhooks ignore groups and history; direct messages and receipts are normalized',()=>{
 const event={event:'Message',data:{Info:{Chat:'919999999999@s.whatsapp.net',ID:'m1',IsFromMe:false},Message:{conversation:'Hello'}}};
 assert.deepEqual(normalize(event),{type:'message',phone:'919999999999',id:'m1',text:'Hello',unsupported:false,fromMe:false});
 assert.equal(normalize({...event,data:{...event.data,Info:{...event.data.Info,Chat:'group@g.us'}}}).type,'ignored');
 assert.equal(normalize({event:'HistorySync'}).type,'ignored');
 assert.equal(normalize({...event,data:{...event.data,Message:{audioMessage:{}}}}).unsupported,true);
 assert.equal(normalize({event:'Receipt',state:'Read',data:{MessageIDs:['m1']}}).status,'read');
});
test('agent stop request is applied before any AI request and without an AI key',async()=>{
 const calls=[];const portal={call:async(op,args)=>{calls.push({op,args});return {saved:true};}};
 const r=await runAgent({id:'j',lease_token:'l',body:'STOP',payload:{}},{portal,config:config(base),fetchImpl:()=>{throw new Error('AI must not run');}});
 assert.equal(r,null);assert.equal(calls[0].args.name,'opt_out');
});
test('media, missing configuration and exhausted AI budget hand over without a reply',async()=>{
 for(const scenario of ['media','no-key','budget']){
  const calls=[];const portal={call:async(op,args)=>{calls.push({op,args});if(op==='context')return {messages:[{direction:'inbound',body:'Question'}]};if(op==='reserve-ai')return {allowed:false};if(args?.name==='approved_info')return {information:[{topic:'location',information:'Approved location'}]};return {saved:true};}};
  const c={...config(base),aiKey:scenario==='no-key'?null:'fake',aiModel:'configured-model'};
  assert.equal(await runAgent({id:'j',lease_token:'l',body:'Question',payload:{unsupported:scenario==='media'}},{portal,config:c,fetchImpl:()=>{throw new Error('No AI request expected');}}),null);
  assert.ok(calls.some(c=>c.args?.name==='handover'));
 }
});
test('AI tools are bound to the inbound job; a failed booking cannot be reported as saved',async()=>{
 const toolCalls=[],aiInputs=[];let round=0;
 const portal={call:async(op,args)=>{if(op==='tool'){toolCalls.push(args);if(args.name==='approved_info')return {information:[{topic:'trial',information:'Contact reception to confirm trials'}]};if(args.name==='book_trial')throw new Error('Slot full');return {kind:'prospect'};}if(op==='context')return {messages:[{direction:'inbound',body:'Book my trial'}]};return {allowed:true};}};
 const fetchImpl=async(url,options)=>{aiInputs.push(JSON.parse(options.body));return Response.json(round++===0?{output:[{type:'function_call',name:'book_trial',call_id:'call1',arguments:'{"slot_id":"slot"}'}]}:{output:[{type:'message',content:[{type:'output_text',text:'Reception will help confirm an available trial.'}]}]});};
 const result=await runAgent({id:'job-fixed',lease_token:'lease-fixed',body:'Book my trial',payload:{}},{portal,config:{...config(base),aiKey:'fake',aiModel:'configured-model'},fetchImpl});
 assert.ok(result.includes('Reception'));assert.ok(toolCalls.every(t=>t.job_id==='job-fixed'&&t.lease==='lease-fixed'));
 assert.ok(aiInputs[1].input.some(x=>x.type==='function_call_output'&&JSON.parse(x.output).saved===false));
 assert.equal(aiInputs[0].store,false);
});
test('unknown delivery outcome is held; only explicit rate-limit rejection is retried',async()=>{
 for(const retryable of [true,false]){
  const calls=[];let claimed=false;
  const portal={call:async(op,args)=>{calls.push({op,args});if(op==='poll'&&!claimed){claimed=true;return {outbound:{id:'j',lease_token:'l',phone:'919999999999',body:'test'}};}if(op==='begin')return {allowed:true};return null;}};
  const w=worker({portal,evolution:{status:async()=>({connected:true}),send:async()=>{throw Object.assign(new Error('failed'),{retryable});}},config:{...config(base),agentAllowed:false},logger:{error(){}}});
  await w.tick();assert.equal(calls.find(x=>x.op==='finish').args.outcome,retryable?'retry':'uncertain');
 }
});
test('worker never dispatches when the final backend gate rejects a job',async()=>{
 let sends=0;const portal={call:async(op,args)=>op==='poll'?{outbound:{id:'j',lease_token:'l'}}:op==='begin'?{allowed:false}:null};
 await worker({portal,evolution:{status:async()=>({connected:true}),send:async()=>sends++},config:{...config(base),agentAllowed:false},logger:{error(){}}}).tick();assert.equal(sends,0);
});
test('webhook endpoint authenticates and acknowledges only after durable ingestion',async()=>{
 let ingested=0,queued=false;const c=config(base);const {app}=server({config:c,spool:{put:async()=>{queued=true;},drain:async p=>{if(queued){queued=false;await p.call('ingest');}return {remaining:0};}},portal:{call:async op=>{if(op==='ingest'||op===undefined)ingested++;return op==='poll'?{}:{saved:true};}},evolution:{}});app.listen(0,'127.0.0.1');await new Promise(r=>app.once('listening',r));
 const url='http://127.0.0.1:'+app.address().port;
 try{assert.equal((await fetch(url+'/webhooks/evolution/bad',{method:'POST',body:'{}'})).status,401);
 const payload={event:'Message',data:{Info:{Chat:'919999999999@s.whatsapp.net',ID:'m1'},Message:{conversation:'Hello'}}};
 assert.equal((await fetch(url+'/webhooks/evolution/'+c.webhookToken,{method:'POST',body:JSON.stringify(payload)})).status,200);assert.equal(ingested,1);
 }finally{app.closeAllConnections();await new Promise(r=>app.close(r));}
});

test('transport journal survives portal downtime and drains with durable deduplication',async()=>{
 const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');const {Spool}=require('../src/webhooks/spool');const dir=await fs.mkdtemp(path.join(os.tmpdir(),'zenith-spool-qa-'));
 try{const e={type:'message',phone:'919999999999',id:'once',text:'Hello',fromMe:false};const a=new Spool(dir);await a.put(e);await a.put(e);assert.equal((await fs.readdir(dir)).length,1);
 await assert.rejects(a.drain({call:async()=>{throw new Error('offline');}}));assert.equal((await fs.readdir(dir)).length,1);
 const restarted=new Spool(dir),calls=[];await restarted.drain({call:async(op,body)=>calls.push({op,body})});assert.equal(calls.length,1);assert.equal(calls[0].body.provider_id,'once');assert.equal((await fs.readdir(dir)).length,0);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
