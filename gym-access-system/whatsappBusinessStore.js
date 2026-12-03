// Reuse the existing service-role-only, RLS-protected event journal.
// This lets deployments use the already approved schema; no public data API grants are added.
const crypto=require('node:crypto');
function createBusinessStore({database,rows}){
 const events=(gym,action,params={})=>rows('wa_events',gym,{action:'eq.'+action,...params});
 const write=(gym,action,contact,details,id)=>database('wa_events',{method:'POST',merge:!!id,...(id?{params:{on_conflict:'id'}}:{}),body:{...(id?{id}:{}),gym_id:gym,contact_id:contact||null,action,details}});
 return {
  async flow(gym,contact){const [row]=await events(gym,'business.flow',{contact_id:'eq.'+contact,order:'created_at.desc',limit:'1'});return row?.details||{};},
  async saveFlow(gym,contact,state){await write(gym,'business.flow',contact,{...state,updated_at:new Date().toISOString()});},
  async saveRequest(gym,request){const [row]=await write(gym,'business.request',request.contact_id,request,request.id);return row?.details;},
  async request(gym,id,contact){const [row]=await events(gym,'business.request',{id:'eq.'+id,...(contact?{contact_id:'eq.'+contact}:{})});return row?.details;},
  async requests(gym){return (await events(gym,'business.request',{order:'created_at.desc',limit:'100'})).map(r=>r.details);},
  async updateRequest(gym,id,status){const [row]=await events(gym,'business.request',{id:'eq.'+id});if(!row)return false;await database('wa_events',{method:'PATCH',params:{gym_id:'eq.'+gym,id:'eq.'+id,action:'eq.business.request'},body:{details:{...row.details,status,updated_at:new Date().toISOString()}}});return true;},
  async routes(gym,kind){return (await events(gym,'business.staff_route',{order:'created_at.desc',limit:'20'})).map(r=>r.details).filter(r=>r.active&&(!kind||r.kinds?.includes(kind)));},
  async saveMedia(gym,phone,providerId,image){
   const hash=crypto.createHash('sha256').update(gym+':image:'+providerId).digest('hex').slice(0,32),id=`${hash.slice(0,8)}-${hash.slice(8,12)}-${hash.slice(12,16)}-${hash.slice(16,20)}-${hash.slice(20)}`;
   await write(gym,'business.media',null,{phone,provider_id:providerId,image},id);
  },
  async image(gym,job,contact){
   if(!job.payload?.message_id)return null;
   const [message]=await rows('wa_messages',gym,{id:'eq.'+job.payload.message_id,contact_id:'eq.'+contact.id});if(!message)return null;
   const [row]=await events(gym,'business.media',{'details->>provider_id':'eq.'+message.provider_id,'details->>phone':'eq.'+contact.phone,limit:'1'});return row?.details?.image||null;
  }
 };
}
module.exports={createBusinessStore};
