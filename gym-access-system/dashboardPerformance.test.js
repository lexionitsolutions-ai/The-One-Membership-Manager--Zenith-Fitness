const {test}=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const {createDashboardRouter}=require('./dashboardRoutes');

test('operational pages load only their own tables and retain role checks',async()=>{
 process.env.SUPABASE_URL='https://test.supabase.co';process.env.SUPABASE_PUBLISHABLE_KEY='test';
 const calls=[];let role='admin';
 const mock=async(url,options)=>{
  const u=new URL(url);calls.push(u.pathname);
  if(u.pathname==='/auth/v1/token')return Response.json({access_token:'jwt',refresh_token:'r',expires_in:3600,user:{id:'u'}});
  if(u.pathname==='/rest/v1/staff')return Response.json([{id:'staff',gym_id:'gym',user_id:'u',role,is_active:true}]);
  assert.equal(options.headers.Authorization,'Bearer jwt');
  assert.equal(u.searchParams.get('gym_id'),'eq.gym');
  return Response.json([]);
 };
 const app=express();app.use(express.json());app.use(createDashboardRouter({fetchImpl:mock}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const base=`http://127.0.0.1:${server.address().port}`;
 try{
  const login=await fetch(base+'/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'qa@example.com',password:'qa-only'})});
  const headers={Cookie:login.headers.get('set-cookie').split(';')[0]};
  const membership=['members','memberships','payments','membership_plans','pending_case_removals','whatsapp_templates'];
  for(const currentRole of ['admin','receptionist']){
   role=currentRole;
   for(const [page,tables] of Object.entries({admissions:membership,renewals:membership,renewed:membership,enquiries:['enquiries','whatsapp_templates'],pt:[...membership,'pt_contracts','pt_payments','pt_trainers'],pending:[...membership,'pt_contracts','pt_payments','pt_trainers'],members:membership,review:[...membership,'member_reviews','member_review_history'],leads:[...membership,'member_reviews','member_review_history','enquiries'],finance:[...membership,'pt_contracts','pt_payments','pt_trainers','historical_receipts'],sales:[...membership,'pt_contracts','pt_payments','pt_trainers','historical_receipts','expenses'],expenses:['expenses'],messages:['whatsapp_templates'],operations:currentRole==='admin'?['sync_jobs','audit_logs']:[],parameters:currentRole==='admin'?['members','memberships','member_private_details']:['members','memberships']})){
    calls.length=0;
    const response=await fetch(base+'/dashboard?page='+page,{headers});assert.equal(response.status,200,page);
    const result=await response.json();assert.equal(result.role,role);
    assert.deepEqual(calls.slice(1).sort(),tables.map(t=>'/rest/v1/'+t).sort(),page);
    assert.ok(!calls.includes('/rest/v1/attendance'),page+' must not wait for attendance');
    if(page==='pt'||page==='pending')for(const alias of ['admissions','renewals','renewed','members','pending','pt'])assert.ok(result.loadedPages.includes(alias),alias);
    if(role==='receptionist')for(const key of ['payments','allPayments','staff','auditLogs'])assert.equal(result[key],undefined);
   }
  }
  role='trainer';calls.length=0;
  const trainer=await fetch(base+'/dashboard?page=admissions',{headers});
  assert.equal(trainer.status,200);assert.equal((await trainer.json()).role,'trainer');
  assert.deepEqual(calls.sort(),['/rest/v1/staff','/rest/v1/members','/rest/v1/attendance'].sort());
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});
