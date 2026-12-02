const {test}=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const {buildDashboard}=require('./dashboardMetrics');
const {createDashboardRouter}=require('./dashboardRoutes');

function fixture(){return {
 members:[{id:'gym-member',admission_id:'ZF-601',full_name:'Member'},{id:'pt-member',admission_id:'PT-586',full_name:'Legacy PT'}],
 memberships:[{id:'gym-period',member_id:'gym-member',kind:'admission',status:'confirmed',start_date:'2026-12-01',end_date:'2026-12-31',final_amount:4700,opening_paid_amount:1000},{id:'legacy-pt',member_id:'pt-member',kind:'admission',status:'confirmed',start_date:'2026-12-01',end_date:'2026-12-31',final_amount:17000,opening_paid_amount:12000},{id:'unknown',member_id:'gym-member',kind:'renewal',status:'confirmed',start_date:'2026-12-01',end_date:'2026-12-31',accounting_verified:false}],
 payments:[{id:'receipt',membership_id:'gym-period',kind:'payment',amount:500,paid_at:'2026-12-01T10:00:00Z'}],
 ptContracts:[{id:'contract',member_id:'gym-member',total_amount:6000,start_date:'2026-12-01',end_date:'2026-12-31'}],
 ptPayments:[{contract_id:'contract',amount:1000,paid_at:'2026-12-01T10:00:00Z'}]
};}
test('removed membership, legacy PT and PT cases leave active dues while retaining amounts and the ledger',()=>{
 const data=fixture(),options={role:'admin',now:new Date('2026-12-02T12:00:00Z')};
 const before=buildDashboard(data,options);assert.equal(before.metrics.pending,13200);
 data.pendingCaseRemovals=[{id:'r1',membership_id:'gym-period',member_id:'gym-member',outstanding:3200,removed_at:'2026-12-02T10:00:00Z'},{id:'r2',membership_id:'legacy-pt',member_id:'pt-member',outstanding:5000,removed_at:'2026-12-02T10:01:00Z'},{id:'r3',pt_contract_id:'contract',member_id:'gym-member',outstanding:5000,removed_at:'2026-12-02T10:02:00Z'},{id:'r4',membership_id:'unknown',member_id:'gym-member',outstanding:null,removed_at:'2026-12-02T10:03:00Z'}];
 const after=buildDashboard(data,options);
 assert.equal(after.metrics.pending,0);assert.equal(after.metrics.ptPending,0);assert.equal(after.metrics.unreconciledPeriods,1);assert.equal(after.metrics.pendingUnreconciledPeriods,0);
 assert.equal(after.balances.length,0);assert.equal(after.legacyPTBalances.length,0);
 assert.ok(after.personalTraining.every(c=>c.pending_removed));
 assert.equal(after.removedPendingCases.length,4);assert.equal(after.removedPendingCases.find(r=>r.id==='r2').case_type,'Personal Training');
 assert.equal(after.metrics.revenue,before.metrics.revenue);assert.deepEqual(after.allPayments,before.allPayments);
 assert.equal(after.memberships.find(m=>m.id==='gym-period').final_amount,4700);
 assert.equal(after.memberships.find(m=>m.id==='gym-period').outstanding,3200);
 const reception=buildDashboard(data,{...options,role:'receptionist'});assert.equal(reception.metrics.pending,0);assert.equal(reception.removedPendingCases.length,4);
 const trainer=buildDashboard(data,{...options,role:'trainer'});assert.equal(trainer.removedPendingCases,undefined);
});

test('pending case removal is staff-only, gym-scoped, validated, and uses a checked RPC',async()=>{
 process.env.SUPABASE_URL='https://test.supabase.co';process.env.SUPABASE_PUBLISHABLE_KEY='test';
 let role='receptionist',payload,calls=0,schemaMissing=false;
 const mock=async(url,options)=>{
  const u=new URL(url);
  if(u.pathname==='/auth/v1/token')return Response.json({access_token:'jwt',refresh_token:'r',expires_in:3600,user:{id:'u'}});
  if(u.pathname==='/rest/v1/staff')return Response.json([{id:'s',gym_id:'real-gym',role,user_id:'u',is_active:true}]);
  if(u.pathname==='/rest/v1/rpc/remove_pending_case'){calls++;payload=JSON.parse(options.body);assert.equal(options.headers.Authorization,'Bearer jwt');return schemaMissing?Response.json({code:'PGRST202'},{status:404}):Response.json({success:true,id:'removed'});}
  return Response.json([]);
 };
 const app=express();app.use(express.json());app.use(createDashboardRouter({fetchImpl:mock}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base=`http://127.0.0.1:${server.address().port}`;
 const body={case_type:'membership',case_id:'fa000000-0000-4000-8000-000000000001',expected_amount:3700,reason:'  Duplicate case  ',gym_id:'forged'};
 try{
  assert.equal((await fetch(base+'/pending-cases/remove',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})).status,401);
  const login=await fetch(base+'/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'qa@example.com',password:'qa-only'})});
  const headers={Cookie:login.headers.get('set-cookie').split(';')[0],'Content-Type':'application/json'};
  const post=value=>fetch(base+'/pending-cases/remove',{method:'POST',headers,body:JSON.stringify(value)});
  for(const currentRole of ['admin','receptionist']){role=currentRole;assert.equal((await post(body)).status,200);assert.deepEqual(payload,{target_gym:'real-gym',case_type:'membership',case_id:body.case_id,expected_amount:3700,removal_reason:'Duplicate case'});}
  assert.equal((await post({...body,case_type:'pt',expected_amount:null})).status,200);
  for(const invalid of [{case_type:'other'},{case_id:'bad'},{expected_amount:0},{expected_amount:-1},{expected_amount:'3700'},{reason:'x'.repeat(1001)}])assert.equal((await post({...body,...invalid})).status,400);
  const before=calls;role='trainer';assert.equal((await post(body)).status,403);assert.equal(calls,before);
  role='admin';schemaMissing=true;const missing=await post(body);assert.equal(missing.status,503);assert.match((await missing.json()).error,/migration/);
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});

test('pending page removes active cases through a review dialog and keeps removed membership and PT rows at the bottom',async()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
 const elements=new Map(),calls=[];let reason='No further collection';
 const element=selector=>{if(!elements.has(selector))elements.set(selector,{hidden:false,innerHTML:'',textContent:'',value:'',open:false,addEventListener(){},setAttribute(){},focus(){},showModal(){this.open=true;},close(){this.open=false;},classList:{add(){},remove(){},toggle(){}}});return elements.get(selector);};
 const data=fixture();
 const ctx=vm.createContext({Intl,Date,URLSearchParams,URL,Blob,console,crypto:require('node:crypto').webcrypto,
  FormData:class{constructor(){return new Map([['reason',reason]]);}},setTimeout,clearTimeout,setInterval(){},
  location:{search:'?preview=admin&page=pending',pathname:'/dashboard/'},history:{replaceState(){}},window:{scrollTo(){}},
  document:{querySelector:element,addEventListener(){},body:{classList:{add(){},remove(){}}}},
  fetch:async()=>Response.json(buildDashboard(data,{role:'admin',now:new Date('2026-12-02T12:00:00Z')}))
 });
 for(const file of ['whatsapp-templates.js','messages.js','attendance-messages.js','management.js','leads.js','review-members.js','pt.js','whatsapp.js','app.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'public/dashboard',file),'utf8'),ctx);
 await new Promise(r=>setImmediate(r));
 const html=element('#pageBody').innerHTML;
 assert.ok(html.includes('Remove case'));assert.ok(html.includes('data-case-type="pt"'));assert.ok(html.includes('data-case-type="membership"'));
 assert.ok(html.lastIndexOf('Removed cases')>html.indexOf('Personal Training dues'));
 assert.ok(html.includes('13,200'));
 vm.runInContext("openEntry('pending-remove-membership','gym-period')",ctx);
 assert.equal(element('#entryDialog').open,true);assert.ok(element('#entryFields').innerHTML.includes('3,200'));
 assert.equal(vm.runInContext('state.entry.pendingCase.expected_amount',ctx),3200);
 ctx.capture=(endpoint,options)=>calls.push({endpoint,body:JSON.parse(options.body)});
 vm.runInContext("state.preview=false;api=async(endpoint,options)=>capture(endpoint,options);loadDashboard=async()=>{}",ctx);
 await vm.runInContext('saveManagementEntry({preventDefault(){}})',ctx);
 assert.equal(calls[0].endpoint,'pending-cases/remove');assert.deepEqual(calls[0].body,{case_type:'membership',case_id:'gym-period',expected_amount:3200,reason});
 assert.equal(element('#entryDialog').open,false);
 vm.runInContext("openEntry('pending-remove-membership','legacy-pt')",ctx);
 assert.equal(vm.runInContext('state.entry.pendingCase.case_type',ctx),'membership');
 vm.runInContext("openEntry('pending-remove-pt','contract')",ctx);
 await vm.runInContext('saveManagementEntry({preventDefault(){}})',ctx);
 assert.equal(calls[1].body.case_type,'pt');assert.equal(calls[1].body.expected_amount,5000);
 data.pendingCaseRemovals=[{id:'removal',membership_id:'gym-period',member_id:'gym-member',charge:4700,paid_amount:1500,outstanding:3200,end_date:'2026-12-31',removed_at:'2026-12-02T10:00:00Z',removed_by_name:'Reception',reason:'<script>unsafe</script>'}];
 ctx.updated=buildDashboard(data,{role:'admin',now:new Date('2026-12-02T12:00:00Z')});
 vm.runInContext('state.data=updated;renderPage()',ctx);
 assert.ok(!vm.runInContext("pendingAmountRows(state.data).some(r=>r.id==='gym-period')",ctx));
 const removed=vm.runInContext('renderRemovedPendingCases(state.data)',ctx);
 assert.ok(removed.includes('3,200'));assert.ok(removed.includes('Reception'));assert.ok(removed.includes('&lt;script&gt;'));assert.ok(!removed.includes('<script>'));
 assert.ok(!element('#pageBody').innerHTML.includes('NaN'));
});
