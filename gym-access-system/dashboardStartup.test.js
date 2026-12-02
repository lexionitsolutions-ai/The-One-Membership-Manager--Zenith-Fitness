const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

test('startup waits for the authenticated dashboard without flashing login or requesting session twice',async()=>{
 const html=fs.readFileSync(path.join(__dirname,'public/dashboard/index.html'),'utf8');
 assert.match(html,/<section[^>]+id="loginScreen" hidden>/);
 for(const status of [200,401,503]){
  const elements=new Map(),requests=[];
  const element=selector=>{
   if(!elements.has(selector))elements.set(selector,{hidden:['#loginScreen','#workspace'].includes(selector),innerHTML:'',value:'',open:false,addEventListener(){},setAttribute(){},classList:{add(){},remove(){}}});
   return elements.get(selector);
  };
  let finish;
  const context=vm.createContext({Intl,Date,URLSearchParams,location:{search:'',pathname:'/dashboard/'},
   document:{querySelector:element,addEventListener(){},body:{classList:{add(){},remove(){}}}},window:{},
   parametersQuery:()=>'',setInterval(){},setTimeout,clearTimeout,
   fetch:async url=>{requests.push(url);return new Promise(resolve=>{finish=()=>resolve(Response.json(status===200?{role:'receptionist',metrics:{totalMembers:0},currentStaff:{full_name:'Reception'}}:{error:'Unavailable'},{status}));});}
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname,'public/dashboard/app.js'),'utf8'),context);
  assert.equal(element('#loginScreen').hidden,true);
  assert.equal(element('#workspace').hidden,true);
  assert.equal(requests.length,1);
  assert.ok(requests[0].startsWith('/api/portal/dashboard?'));
  assert.ok(requests[0].includes('page=admissions'));
  assert.ok(!requests.some(url=>url.includes('/session')));
  // Rendering is covered by dashboard.test.js; isolate the startup transitions here.
  vm.runInContext('renderPage=()=>{}',context);
  finish();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(element('#startupScreen').hidden,true);
  assert.equal(element('#loginScreen').hidden,status!==401);
  assert.equal(element('#workspace').hidden,status===401);
  if(status===200)assert.equal(element('#userRole').textContent,'Receptionist');
  if(status===503)assert.equal(element('#errorBanner').hidden,false);
 }
});


test('rapid section changes ignore old responses, cache return visits, and refresh invalidates other sections',async()=>{
 const elements=new Map(),requests=[];
 const element=selector=>{if(!elements.has(selector))elements.set(selector,{hidden:false,innerHTML:'',value:'',open:false,addEventListener(){},setAttribute(){},classList:{add(){},remove(){}}});return elements.get(selector);};
 const context=vm.createContext({Intl,Date,URLSearchParams,location:{search:'',pathname:'/dashboard/'},
  document:{querySelector:element,addEventListener(){},body:{classList:{add(){},remove(){}}}},window:{scrollTo(){}},
  parametersQuery:()=>'',setInterval(){},setTimeout,clearTimeout,
  fetch:url=>new Promise(resolve=>requests.push({url,finish:marker=>resolve(Response.json({role:'admin',marker,currentStaff:{full_name:'Admin'},metrics:{}}))}))
 });
 vm.runInContext(fs.readFileSync(path.join(__dirname,'public/dashboard/app.js'),'utf8'),context);
 vm.runInContext('renderPage=()=>renderNav()',context);
 const flush=()=>new Promise(r=>setImmediate(r));
 requests[0].finish('admissions');await flush();
 vm.runInContext("navigate('renewals')",context);
 vm.runInContext("navigate('enquiries')",context);
 assert.equal(requests.length,3);
 requests[1].finish('old-renewals');await flush();
 assert.equal(vm.runInContext('state.data',context),null);
 requests[2].finish('enquiries');await flush();
 assert.equal(vm.runInContext('state.data.marker',context),'enquiries');
 vm.runInContext("navigate('admissions')",context);
 assert.equal(requests.length,3);assert.equal(vm.runInContext('state.data.marker',context),'admissions');
 assert.equal(element('#refreshButton').disabled,false);
 vm.runInContext('loadDashboard()',context);
 requests[3].finish('refreshed-admissions');await flush();
 vm.runInContext("navigate('enquiries')",context);
 assert.equal(requests.length,5);
 requests[4].finish('fresh-enquiries');await flush();
 assert.equal(vm.runInContext('state.data.marker',context),'fresh-enquiries');
});
