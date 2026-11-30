const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

function exportHarness(filters={}){
 const downloads=[];const notices=[];let blob;
 const rows=Array.from({length:205},(_,i)=>({admission_id:`ZF-${i}`,member_name:i===0?'Name, "Example"':`Member ${i}`,end_date:'2026-12-02',expiry_month:'2026-12',package_group:'30',phone:'private-phone',id:'internal-id',final_amount:2000}));
 rows.push({admission_id:'ZF-NOV',member_name:'November member',end_date:'2026-11-30',expiry_month:'2026-11',package_group:'90'});
 const state={role:'admin',page:'renewals',data:{today:'2026-11-30',renewalSchedule:rows},filters:{renewals:filters},search:''};
 const context=vm.createContext({state,Intl,Date,Blob,matched:()=>true,toast:m=>notices.push(m),setTimeout:fn=>fn(),URL:{createObjectURL:b=>{blob=b;return 'blob:test';},revokeObjectURL(){}},document:{addEventListener(){},createElement:()=>{const a={click(){downloads.push(a);}};return a;}}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'public/dashboard/management.js'),'utf8'),context);
 return {state,downloads,notices,run:()=>vm.runInContext('exportManagementReport()',context),contents:()=>blob.text()};
}
test('renewal download contains exactly four requested columns and every record from the selected month',async()=>{
 const h=exportHarness({renewalMonth:'2026-12'});h.run();
 const csv=await h.contents();const lines=csv.split('\r\n');
 assert.equal(lines[0],'"ID","Name","Renewal Date","Package"');
 assert.equal(lines.length,206);
 assert.equal(lines[1],'"ZF-0","Name, ""Example""","02 Dec 2026","1 Month"');
 assert.ok(!csv.includes('November member'));assert.ok(!csv.includes('private-phone'));assert.ok(!csv.includes('internal-id'));assert.ok(!csv.includes('whatsapp'));
 assert.equal(h.downloads[0].download,'zenith-renewals-2026-12.csv');
 h.state.filters.renewals.renewalMonth='2026-11';h.run();
 assert.equal((await h.contents()).split('\r\n').length,2);
 assert.ok((await h.contents()).includes('November member'));
});
test('renewal export uses current month by default, retains package filter, and handles empty results',async()=>{
 const h=exportHarness();h.run();assert.ok((await h.contents()).includes('November member'));
 h.state.filters.renewals={renewalMonth:'2026-12',package:'90'};h.run();assert.equal(h.downloads.length,1);assert.equal(h.notices.at(-1),'No matching records to export.');
 h.state.role='receptionist';h.run();assert.equal(h.downloads.length,1);assert.equal(h.notices.at(-1),'Report export is not available for reception.');
});
