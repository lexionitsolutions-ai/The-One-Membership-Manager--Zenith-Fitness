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

test('navigation preloads shared data after first paint and refreshes keep cached screens visible',async()=>{
 const elements=new Map(),requests=[],idle=[],timers=[];
 const element=selector=>{if(!elements.has(selector))elements.set(selector,{hidden:false,innerHTML:'',value:'',open:false,addEventListener(){},setAttribute(){},classList:{add(){},remove(){}}});return elements.get(selector);};
 const context=vm.createContext({Intl,Date,URLSearchParams,location:{search:'',pathname:'/dashboard/'},
  document:{hidden:false,querySelector:element,addEventListener(){},body:{classList:{add(){},remove(){}}}},
  window:{scrollTo(){},requestIdleCallback(task){idle.push(task);}},
  parametersQuery:()=>'',setInterval(task){timers.push(task);},setTimeout,clearTimeout,
  fetch:url=>new Promise(resolve=>requests.push({url,finish:(marker,loadedPages)=>resolve(Response.json({role:'admin',marker,loadedPages,currentStaff:{full_name:'Admin'},metrics:{}}))}))
 });
 vm.runInContext(fs.readFileSync(path.join(__dirname,'public/dashboard/app.js'),'utf8'),context);
 vm.runInContext("renderPage=()=>{$('#pageBody').innerHTML=state.data?'screen:'+state.data.marker:'loading';renderNav();}",context);
 const flush=()=>new Promise(r=>setImmediate(r));
 requests[0].finish('initial',['admissions','renewals','renewed','members']);await flush();
 assert.equal(requests.length,1);assert.equal(idle.length,1);assert.equal(element('#pageBody').innerHTML,'screen:initial');
 vm.runInContext("navigate('renewals')",context);assert.equal(requests.length,1);assert.equal(element('#pageBody').innerHTML,'screen:initial');
 idle.shift()();assert.equal(requests.length,2);assert.ok(requests[1].url.includes('page=navigation'));
 requests[1].finish('preloaded',['admissions','renewals','members','pending','pt','enquiries','leads','review','finance']);await flush();
 for(const page of ['pending','enquiries','pt','review','leads','finance']){
  vm.runInContext(`navigate('${page}')`,context);assert.equal(requests.length,2,page);assert.equal(element('#pageBody').innerHTML,'screen:preloaded');
 }
 timers[0]();assert.equal(requests.length,3);assert.equal(element('#pageBody').innerHTML,'screen:preloaded');
 requests[2].finish('finance-refreshed',['finance']);await flush();
 vm.runInContext("navigate('pending')",context);assert.equal(requests.length,3);assert.equal(element('#pageBody').innerHTML,'screen:preloaded');
 vm.runInContext("pageCache.get(dashboardCacheKey('pending')).loadedAt=Date.now()-61000;navigate('pending')",context);
 assert.equal(requests.length,4);assert.equal(element('#pageBody').innerHTML,'screen:preloaded');
 vm.runInContext("navigate('pending')",context);assert.equal(requests.length,4,'in-flight requests must be shared');
 requests[3].finish('pending-refreshed',['pending','pt']);await flush();assert.equal(element('#pageBody').innerHTML,'screen:pending-refreshed');
 vm.runInContext("requestDashboard('navigation',state.days,cacheVersion);loadDashboard()",context);
 assert.equal(requests.length,6);
 requests[4].finish('before-save',['pending','admissions']);await flush();
 assert.equal(vm.runInContext("pageCache.has(dashboardCacheKey('admissions'))",context),false,'invalidated prefetch must not restore old dues');
 requests[5].finish('after-save',['pending']);await flush();
 assert.equal(element('#pageBody').innerHTML,'screen:after-save');
 vm.runInContext("navigate('admissions')",context);assert.equal(requests.length,7);
 requests[6].finish('fresh-admissions',['admissions']);await flush();
});

test('range-dependent responses stay under their original cache key during rapid report changes',async()=>{
 const elements=new Map(),requests=[];
 const element=selector=>{if(!elements.has(selector))elements.set(selector,{hidden:false,innerHTML:'',value:'',open:false,addEventListener(){},setAttribute(){},classList:{add(){},remove(){}}});return elements.get(selector);};
 const context=vm.createContext({Intl,Date,URLSearchParams,location:{search:'',pathname:'/dashboard/'},
  document:{querySelector:element,addEventListener(){},body:{classList:{add(){},remove(){}}}},window:{scrollTo(){}},
  parametersQuery:()=>'',setInterval(){},setTimeout,clearTimeout,
  fetch:url=>new Promise(resolve=>requests.push({url,finish:marker=>resolve(Response.json({role:'admin',marker,currentStaff:{full_name:'Admin'},metrics:{}}))}))
 });
 vm.runInContext(fs.readFileSync(path.join(__dirname,'public/dashboard/app.js'),'utf8'),context);vm.runInContext('renderPage=()=>renderNav()',context);
 const flush=()=>new Promise(r=>setImmediate(r));requests[0].finish('admissions');await flush();
 vm.runInContext("state.overviewRange={from:'2026-12-01',to:'2026-12-01'};navigate('overview')",context);
 vm.runInContext("state.overviewRange={from:'2026-12-02',to:'2026-12-02'};navigate('overview')",context);
 requests[1].finish('december-1');await flush();
 assert.equal(vm.runInContext("pageCache.has(dashboardCacheKey('overview'))",context),false);
 requests[2].finish('december-2');await flush();
 assert.equal(vm.runInContext('state.data.marker',context),'december-2');
 vm.runInContext("state.overviewRange={from:'2026-12-01',to:'2026-12-01'};navigate('overview')",context);
 assert.equal(requests.length,3);assert.equal(vm.runInContext('state.data.marker',context),'december-1');
});
