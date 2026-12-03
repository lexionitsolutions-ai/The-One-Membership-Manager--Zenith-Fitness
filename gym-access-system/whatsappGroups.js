const crypto=require('node:crypto');
const {createBusinessStore}=require('./whatsappBusinessStore');
const uuidFrom=value=>{const h=crypto.createHash('sha256').update(value).digest('hex').slice(0,32);return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;};
function createGroupDelivery({database,rows,settings}){
 const store=createBusinessStore({database,rows});
 const events=(gym,action,p={})=>rows('wa_events',gym,{action:'eq.'+action,...p});
 const update=(gym,id,details,extra={})=>database('wa_events',{method:'PATCH',params:{gym_id:'eq.'+gym,id:'eq.'+id,...extra},body:{details}});
 async function valid(gym,row){
  const d=row.details,s=await settings(gym);if(s.emergency_stop||!s.agent_enabled||Date.parse(d.expires_at)<=Date.now())return false;
  const [route]=await events(gym,'business.group_route',{id:'eq.'+d.route_id});
  const request=await store.request(gym,d.request_id);
  return !!(route?.details.active&&route.details.jid===d.group_jid&&route.details.kinds?.includes(request?.kind)&&((request?.kind==='trial'&&request.status==='scheduled'&&Date.parse(request.details.arrival_at||(request.details.trial_date+'T22:00:00+05:30'))>Date.now())||(request?.kind==='rejoin_interest'&&request.status==='pending')));
 }
 async function release(gym,d,lease){const [r]=await events(gym,'business.group_route',{id:'eq.'+d.route_id,'details->>lease':'eq.'+lease});if(r)await update(gym,r.id,{...r.details,lease:null,lease_until:null,last_send_at:new Date().toISOString()},{'details->>lease':'eq.'+lease});}
 return {
  async enqueue(gym,request,body){
   if(!['trial','rejoin_interest'].includes(request.kind))return;
   for(const route of await events(gym,'business.group_route')){
    const r=route.details;if(!r.active||!r.kinds?.includes(request.kind)||!/^\d+(?:-\d+)?@g\.us$/.test(r.jid))continue;
    const id=uuidFrom((request.kind==='trial'?'zenith-trial-group:':'zenith-rejoin-group:')+request.id+':'+r.jid);
    if((await events(gym,'business.group_job',{id:'eq.'+id})).length)continue;
    await database('wa_events',{method:'POST',ignore:true,params:{on_conflict:'id'},body:{id,gym_id:gym,contact_id:request.contact_id,action:'business.group_job',details:{status:'pending',route_id:route.id,group_jid:r.jid,group_name:r.name,request_id:request.id,body,expires_at:request.kind==='trial'?(request.details.arrival_at||(request.details.trial_date+'T22:00:00+05:30')):new Date(Date.now()+86400000).toISOString(),created_at:new Date().toISOString()}}});
   }
  },
  async next(gym){
   const s=await settings(gym);if(s.emergency_stop||!s.agent_enabled)return null;
   for(const row of await events(gym,'business.group_job',{'details->>status':'in.(claimed,sending)',limit:'20'}))if(Date.parse(row.details.lease_until)<=Date.now())await update(gym,row.id,{...row.details,status:row.details.status==='sending'?'uncertain':'pending',error:'Worker lease expired; sending outcomes require review'},{'details->>lease':'eq.'+row.details.lease});
   for(const row of await events(gym,'business.group_job',{'details->>status':'eq.pending',order:'created_at.asc',limit:'20'})){
    const d=row.details;if(!await valid(gym,row)){await update(gym,row.id,{...d,status:'cancelled',error:'Trial or group route is no longer eligible'},{'details->>status':'eq.pending'});continue;}
    const [r]=await events(gym,'business.group_route',{id:'eq.'+d.route_id});if(!r)continue;
    if(Date.parse(r.details.last_send_at)>Date.now()-15000)continue;
    const lease=crypto.randomUUID(),until=new Date(Date.now()+120000).toISOString();
    const lock=await update(gym,r.id,{...r.details,lease,lease_until:until},{or:'(details->>lease_until.is.null,details->>lease_until.lt.'+new Date().toISOString()+')'});if(!lock.length)continue;
    const claimed=await update(gym,row.id,{...d,status:'claimed',lease,lease_until:until},{'details->>status':'eq.pending'});
    if(!claimed.length){await release(gym,d,lease);continue;}
    return {id:row.id,lease,group_jid:d.group_jid,body:d.body};
   }return null;
  },
  async begin(gym,b){
   const [row]=await events(gym,'business.group_job',{id:'eq.'+b.id,'details->>lease':'eq.'+b.lease,'details->>status':'eq.claimed'});
   if(!row||Date.parse(row.details.lease_until)<=Date.now()||!await valid(gym,row))return {allowed:false};
   const [route]=await events(gym,'business.group_route',{id:'eq.'+row.details.route_id,'details->>lease':'eq.'+b.lease});if(!route||Date.parse(route.details.lease_until)<=Date.now())return {allowed:false};
   return {allowed:(await update(gym,row.id,{...row.details,status:'sending'},{'details->>lease':'eq.'+b.lease,'details->>status':'eq.claimed'})).length===1};
  },
  async finish(gym,b){
   if(!['sent','uncertain'].includes(b.outcome))throw Error('Invalid group outcome');
   const [row]=await events(gym,'business.group_job',{id:'eq.'+b.id,'details->>lease':'eq.'+b.lease,'details->>status':'eq.sending'});if(!row)return {saved:false};
   await update(gym,row.id,{...row.details,status:b.outcome,sent_at:b.outcome==='sent'?new Date().toISOString():null,error:b.outcome==='uncertain'?'Delivery outcome needs manual review':null},{'details->>lease':'eq.'+b.lease,'details->>status':'eq.sending'});
   await release(gym,row.details,b.lease);return {saved:true};
  }
 };
}
module.exports={createGroupDelivery};
