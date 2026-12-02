const {test}=require('node:test');const assert=require('node:assert/strict');
const {runAgent}=require('../src/agent/runner');
const {callbackTime}=require('../src/agent/guided');
const {worker}=require('../src/scheduler/worker');
function fixture(body,{kind='unknown',information=[{topic:'location',information:'Zenith Fitness, Kolhapur, Maharashtra, India.'}],saved=true,slots=[]}={}){
 const calls=[];
 const portal={call:async(op,args)=>{
  calls.push({op,args});
  if(op==='context')return {messages:[{direction:'inbound',body}]};
  if(op!=='tool')throw Error('Unexpected operation '+op);
  if(args.name==='lookup_contact')return {kind};
  if(args.name==='approved_info')return {information};
  if(args.name==='trial_slots')return {slots};
  return {saved};
 }};
 return {calls,run:()=>runAgent({id:'job',lease_token:'lease',body,payload:{}},{portal,config:{replyMode:'guided'},fetchImpl:()=>{throw Error('AI must never be called');}})};
}
test('guided menus and information work without an AI key or AI reservations',async()=>{
 for(const body of ['hello','menu','1','3','6','7','8','strange question']){
  const f=fixture(body);assert.ok(await f.run());assert.ok(f.calls.every(c=>c.op!=='reserve-ai'));
 }
 assert.equal(await fixture('3').run(),'Zenith Fitness, Kolhapur, Maharashtra, India.');
 assert.match(await fixture('1').run(),/could not confirm/);
});
test('guided language menus support Marathi and Hindi',async()=>{
 assert.match(await fixture('नमस्कार').run(),/स्वयंचलित/);
 assert.match(await fixture('नमस्ते').run(),/स्वचालित/);
});
test('STOP wins before lookup, missing knowledge and all sales actions',async()=>{
 const f=fixture('STOP',{information:[]});assert.equal(await f.run(),null);
 assert.deepEqual(f.calls.map(c=>c.args.name),['opt_out']);
});
test('unknown or unapproved facts cannot escape the existing backend knowledge gate',async()=>{
 const f=fixture('hello',{information:[]});assert.equal(await f.run(),null);
 assert.ok(f.calls.some(c=>c.args?.name==='handover'));
});
test('existing and former members never create prospect enquiries',async()=>{
 for(const kind of ['existing_member','former_member']){
  const f=fixture('Name: Test Person\nService: Gym',{kind});assert.match(await f.run(),/member/);
  assert.ok(!f.calls.some(c=>c.args?.name==='create_enquiry'));
 }
});
test('structured enquiry uses caller-bound tools and confirms only backend success',async()=>{
 const f=fixture('Name: Test Person\nService: Gym');assert.match(await f.run(),/has been saved/);
 const call=f.calls.find(c=>c.args?.name==='create_enquiry');assert.equal(call.args.args.genuine_interest,true);assert.equal(call.args.job_id,'job');
 assert.match(await fixture('Name: Test Person\nService: Gym',{saved:false}).run(),/could not confirm/);
 const incomplete=fixture('Name: Test Person');await incomplete.run();assert.ok(!incomplete.calls.some(c=>c.args?.name==='create_enquiry'));
});
test('callback dates reject ambiguity, invalid calendar days and past dates',()=>{
 const now=Date.parse('2026-12-02T10:00:00+05:30');
 assert.equal(callbackTime('Callback: 2026-12-03 11:30',now),'2026-12-03T11:30:00+05:30');
 for(const s of ['call tomorrow','Callback: 2026-11-31 11:30','Callback: 2026-12-01 11:30','Callback: 2026-12-03 24:00','Callback: 2027-12-03 11:30'])assert.equal(callbackTime(s,now),null);
});
test('saving callback request does not promise a WhatsApp reminder',async()=>{
 const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
 const f=fixture(`Callback: ${day} 11:30`);assert.match(await f.run(),/reminder has not been scheduled/);
 assert.ok(f.calls.some(c=>c.args?.name==='schedule_callback'));
 assert.ok(!f.calls.some(c=>c.args?.name==='record_consent'));
});
test('trial confirmation requires a current slot and backend saved=true',async()=>{
 const id='11111111-1111-4111-8111-111111111111';
 const f=fixture(`Trial: ${id}`);assert.match(await f.run(),/could not confirm/);assert.ok(!f.calls.some(c=>c.args?.name==='book_trial'));
 assert.match(await fixture(`Trial: ${id}`,{slots:[{id}],saved:false}).run(),/could not confirm/);
 assert.match(await fixture(`Trial: ${id}`,{slots:[{id}]}).run(),/booking has been saved/);
});
test('refusal, explicit consent and sensitive requests are separate workflows',async()=>{
 const refused=fixture('not interested');await refused.run();assert.ok(refused.calls.some(c=>c.args?.name==='not_interested'));
 const consent=fixture('YES FOLLOW UPS');await consent.run();assert.equal(consent.calls.find(c=>c.args?.name==='record_consent').args.args.evidence,'YES FOLLOW UPS');
 for(const s of ['9','I paid yesterday','I have an injury','I need a discount']){
  const f=fixture(s);assert.equal(await f.run(),null);assert.ok(f.calls.some(c=>c.args?.name==='handover'));
 }
});
test('a new guided reply is dispatched in the same cycle without waiting for another poll',async()=>{
 const inbound={id:'in',lease_token:'lease-in',body:'Hello',payload:{}},outbound={id:'out',lease_token:'lease-out',body:'Menu'};let queued=false,sent=0;
 const portal={call:async(op,args)=>{
  if(op==='poll')return {inbound};
  if(op==='tool')return args.name==='approved_info'?{information:[{topic:'location',information:'Approved location'}]}:{kind:'unknown'};
  if(op==='context')return {messages:[]};
  if(op==='reply'){queued=true;return {id:'out'};}
  if(op==='claim'){assert.equal(queued,true);assert.equal(args.allow_scheduled,false);return outbound;}
  if(op==='begin')return {allowed:true};
  return {saved:true};
 }};
 await worker({portal,evolution:{status:async()=>({connected:true}),send:async()=>{sent++;return {id:'provider'};}},config:{replyMode:'guided',agentAllowed:true,schedulerAllowed:false},logger:{error(){throw Error('Worker failed');}}}).tick();
 assert.equal(sent,1);
});
