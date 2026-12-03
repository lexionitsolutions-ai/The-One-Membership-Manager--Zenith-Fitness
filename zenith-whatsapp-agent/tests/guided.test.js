const {test}=require('node:test'),assert=require('node:assert/strict');
const {runAgent}=require('../src/agent/runner'),{guidedReply,trialDays,clockTime}=require('../src/agent/guided-business'),{callbackTime}=require('../src/agent/guided'),{worker}=require('../src/scheduler/worker');
const information=require('../../scripts/whatsapp-business-knowledge.json').map(r=>({topic:r.topic,information:r.body}));
function fixture({info=information,saved=true,offer=null,trialCheck=null,trial=null,name=null}={}){
 let state={},seq=0;const calls=[];
 const portal={call:async(op,args)=>{
  calls.push({op,args});
  if(op==='context')return {messages:[]};
  if(op==='bootstrap')return {identity:{kind:'unknown'},approved:{information:info},messages:[],current:{state,rejoin_offer:offer,trial_check:trialCheck,name}};
  if(op==='tool')return args.name==='lookup_contact'?{kind:'unknown'}:args.name==='approved_info'?{information:info}:{saved:true};
  if(op==='business'){
   if(args.action==='trial-context')return {trial};
   if(args.action==='trial-feedback')return {saved:true};
   if(args.action==='flow')return {state};
   if(args.action==='set-flow'){state=args.state;return {saved:true};}
   if(args.action==='request'){
    if(!saved)return {saved:false};
    state=['admission','renewal'].includes(args.kind)?{...state,stage:'payment',request_id:'request'}:args.kind==='payment_proof'?{stage:'verification'}:['complaint','question'].includes(args.kind)?{stage:'paused'}:{};
    return {saved:true,id:'request'};
   }
  }
  throw Error('Unexpected operation '+op);
 }};
 return {calls,portal,run:(body,payload={})=>runAgent({id:'j'+(++seq),lease_token:'lease',body,payload},{portal,config:{replyMode:'guided'},fetchImpl:()=>{throw Error('No AI request permitted');}})};
}
test('menu offers buying, renewing and complaints, with no joining-enquiry or receptionist menu option',async()=>{
 const f=fixture(),r=await f.run('Hello');assert.match(r,/Buy a membership/);assert.match(r,/Renew a membership/);assert.match(r,/Register a complaint/);assert.doesNotMatch(r,/Joining enquiry|9\. Receptionist/);
 assert.match(r,/Strength Training/);assert.match(r,/instagram.com\/zenithfitness360/);assert.ok(r.indexOf('instagram.com')<r.indexOf('*1*'));assert.ok(r.length<=1200);
 assert.doesNotMatch(r,/\bmenu\b/i);assert.doesNotMatch(await f.run('Hi'),/\bmenu\b/i);
 assert.doesNotMatch(r,/STOP/);
 assert.match(await f.run('नमस्कार'),/स्वयंचलित/);assert.match(await f.run('नमस्ते'),/स्वचालित/);
 assert.ok(f.calls.every(c=>c.op!=='reserve-ai'));
});
test('approved prices, timings, location, benefits and PT answers stay within WhatsApp reply limits',async()=>{
 const f=fixture();for(const text of ['1','2','3','4','5']){const r=await f.run(text);assert.ok(r.length<=1200);}
 assert.match(await f.run('1'),/9,991/);assert.match(await f.run('5'),/36 one-on-one/);assert.match(await f.run('3'),/Hanuman Nagar/);
});
test('natural questions can interrupt a booking without losing the selected flow',async()=>{
 const f=fixture();await f.run('8');await f.run('Test Customer');
 const timings=await f.run('What time do you open?');assert.match(timings,/6:00 AM/);assert.match(timings,/dates above/);assert.doesNotMatch(timings,/\bmenu\b/i);
 const member=fixture();await member.run('6');await member.run('Test Customer');await member.run('1');const pt=await member.run('How much are PT fees?');assert.match(pt,/12 one-on-one/);assert.match(pt,/Which package/);
 const payment=await member.run('1');assert.equal(payment.payment_qr,true);
 assert.match(await fixture().run('What is your Instagram?'),/instagram.com\/zenithfitness360/);
});
test('a customer can ask to book a trial while choosing a membership package',async()=>{
 const f=fixture();await f.run('6');await f.run('Test Customer');await f.run('1');assert.match(await f.run('I would like to book a trial first'),/full name/);const choices=await f.run('Test Customer');assert.match(choices,/Pick a day/);assert.doesNotMatch(choices,/SKIP|\bmenu\b/i);
});
test('purchase and renewal collect name, category and plan before showing authorised UPI and QR',async()=>{
 for(const entry of ['6','7']){
  const f=fixture();await f.run(entry);await f.run('Test Customer');await f.run('1');const reply=await f.run('4');
  assert.equal(reply.payment_qr,true);assert.match(reply.text,/9,991/);assert.match(reply.text,/zenithfitness360@okicici/);assert.match(reply.text,/9272112745/);assert.match(reply.text,/send the payment screenshot/);assert.ok(reply.text.length<=1200);
  const request=f.calls.find(c=>c.op==='business'&&c.args.action==='request');assert.equal(request.args.kind,entry==='6'?'admission':'renewal');assert.equal(request.args.data.plan_code,'male-1y');
  assert.doesNotMatch(await f.run('Hello'),/\bmenu\b/i);
  const proof=await f.run('',{unsupported:true,image:{imageMessage:{}}});assert.match(proof,/not yet confirmed/);assert.ok(f.calls.some(c=>c.args?.kind==='payment_proof'));
 }
});
test('backend failure never displays payment instructions or a successful booking',async()=>{
 const f=fixture({saved:false});await f.run('6');await f.run('Test');await f.run('1');await assert.rejects(f.run('1'),/not saved/);
});
test('complaints and unknown questions create staff requests and pause subsequent automated replies',async()=>{
 const f=fixture();await f.run('10');assert.match(await f.run('The locker lock is broken.'),/complaint is saved/);assert.ok(f.calls.some(c=>c.args?.kind==='complaint'));assert.equal(await f.run('Hello'),null);
 const u=fixture();assert.match(await u.run('Can you explain an unknown gym policy?'),/Rajvardhan/);assert.ok(u.calls.some(c=>c.args?.kind==='question'));
});
test('STOP is processed before business tools, including during a complaint or payment flow',async()=>{
 const f=fixture();assert.equal(await f.run('STOP'),null);assert.deepEqual(f.calls.map(c=>c.args?.name),['opt_out']);
});
test('callback requests notify the backend and do not promise a WhatsApp reminder',async()=>{
 const f=fixture();await f.run('9');await f.run('Test Customer');const reply=await f.run('NOW');assert.match(reply,/not an automated WhatsApp reminder/);assert.ok(f.calls.some(c=>c.args?.kind==='callback'&&c.args.data.due_at));
});
test('trial selection excludes Sunday and rejects ambiguous clocks and past/invalid callback dates',async()=>{
 const now=Date.parse('2026-12-04T08:00:00+05:30');assert.deepEqual(trialDays(now),['2026-12-04','2026-12-05']);
 assert.equal(clockTime('6:30 PM'),'18:30');assert.equal(clockTime('7'),null);assert.equal(clockTime('25:00'),null);
 assert.equal(callbackTime('Callback: 2026-11-31 11:30',now),null);
 assert.equal(callbackTime('Callback: 2026-12-05 11:30',now),'2026-12-05T11:30:00+05:30');
 const f=fixture();assert.match(await f.run('can I book a trial on sunday?'),/trainers are off/);
});
test('free trial is confirmed by date without asking for an arrival time',async()=>{
 const f=fixture(),now=Date.parse('2026-12-04T08:00:00+05:30');let seq=0;
 const run=body=>guidedReply({id:'j'+(++seq),lease_token:'lease',body,payload:{}},{call:(name,args)=>f.portal.call('tool',{name,args}),portal:f.portal,now});
 await run('8');const choices=await run('Test Customer');assert.doesNotMatch(choices,/Lovely|SKIP|work on/);assert.match(choices,/Pick a day/);const booked=await run('2');assert.match(booked,/trial is booked/);assert.doesNotMatch(booked,/What time/);assert.ok(f.calls.some(c=>c.args?.kind==='trial'&&c.args.data.trial_date==='2026-12-05'));
});
test('YES responds to an actual sent old-member offer as a staff rejoining request',async()=>{
 const f=fixture({offer:{code:'ZENITH2027'}});const reply=await f.run('YES');assert.match(reply,/reception desk will contact you/);assert.match(reply,/Team Zenith/);assert.ok(f.calls.some(c=>c.args?.kind==='rejoin_interest'));assert.ok(!f.calls.some(c=>c.args?.kind==='admission'));
});
test('post-trial replies offer membership or select a reschedule date without asking for the name again',async()=>{
 const f=fixture({trialCheck:{date:'2026-12-03'},trial:{date:'2026-12-03',source:{type:'enquiry',id:'lead'},name:'Test Customer'},name:'Test Customer'});
 assert.match(await f.run('YES'),/JOIN.*memberships|JOIN.*for memberships/s);
 assert.match(await f.run('VISITED'),/enrol for a membership/);
 const dates=await f.run('RESCHEDULE');assert.match(dates,/Pick a day/);assert.doesNotMatch(dates,/full name/);
 await f.run('1');const req=f.calls.find(c=>c.args?.kind==='trial');assert.equal(req.args.data.reschedule,true);
 const member=fixture({trialCheck:{date:'2026-12-03'},name:'Test Customer'});assert.match(await member.run('JOIN'),/Male membership/);assert.ok(member.calls.some(c=>c.args?.action==='set-flow'&&c.args.state.stage==='category'));
});
test('a newly generated guided reply can dispatch in the same cycle',async()=>{
 let sent=0;const inbound={id:'in',lease_token:'lease',body:'Hello',payload:{}};
 const f=fixture(),portal={call:async(op,args)=>op==='poll'?{inbound}:op==='reply'?{id:'out'}:op==='finish'?{saved:true}:op==='claim'?{id:'out',lease_token:'lease',body:'Menu'}:op==='begin'?{allowed:true}:op==='heartbeat'?{saved:true}:f.portal.call(op,args)};
 await worker({portal,evolution:{status:async()=>({connected:true}),send:async()=>{sent++;return {id:'provider'};}},config:{replyMode:'guided',agentAllowed:true,schedulerAllowed:false},logger:{error(){throw Error('Worker failed');}}}).tick();assert.equal(sent,1);
});
