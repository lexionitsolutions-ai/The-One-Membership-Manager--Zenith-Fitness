class Evolution{
 constructor(config,fetchImpl=fetch){this.config=config;this.fetch=fetchImpl;}
 async call(path,{method='GET',body,admin=false}={}){
  const response=await this.fetch(this.config.evolutionUrl+path,{method,headers:{apikey:admin?this.config.globalKey:this.config.instanceKey,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(20000)});
  const data=await response.json();if(!response.ok)throw Object.assign(new Error('Evolution Go returned '+response.status),{status:response.status,retryable:response.status===429});return data;
 }
 async status(){const data=await this.call('/instance/status');const s=data.data||data;const loggedIn=s.LoggedIn===true||s.loggedIn===true;return {connected:loggedIn&&(s.Connected===true||s.connected===true),loggedIn};}
 async command(action){
  if(action==='connect'){
   const all=await this.call('/instance/all',{admin:true});const list=Array.isArray(all)?all:all.data||all.instances||[];
   if(!Array.isArray(list))throw new Error('Unexpected instance list');
   if(!list.some(i=>i.name===this.config.instanceName))await this.call('/instance/create',{method:'POST',admin:true,body:{instanceId:this.config.instanceId,name:this.config.instanceName,token:this.config.instanceKey}});
   await this.call('/instance/connect',{method:'POST',body:{immediate:true,subscribe:['MESSAGE','READ_RECEIPT','CONNECTION','SEND_MESSAGE'],webhookUrl:'http://agent:3100/webhooks/evolution/'+this.config.webhookToken}});
   return {requested:true};
  }
  if(action==='reconnect')return this.call('/instance/reconnect',{method:'POST',body:{}});
  if(action==='qr'){const r=await this.call('/instance/qr');const qr=(r.data||r).qrcode;return {qrcode:typeof qr==='string'&&qr.startsWith('data:image/png;base64,')?qr:null,pairingRequired:!qr};}
  if(action==='status')return this.status();throw new Error('Unsupported command');
 }
 async imageBytes(source){
  const raw=source?.imageMessage?.URL||source?.imageMessage?.url;let u;try{u=new URL(raw);}catch{throw Error('Invalid screenshot URL');}if(u.protocol!=='https:'||!/(^|\.)whatsapp\.net$/.test(u.hostname)||u.username||u.password)throw Error('Invalid screenshot host');
  const response=await this.fetch(this.config.evolutionUrl+'/message/downloadmedia',{method:'POST',headers:{apikey:this.config.instanceKey,'Content-Type':'application/json'},body:JSON.stringify({message:source}),signal:AbortSignal.timeout(20000),redirect:'error'});
  if(!response.ok)throw Error('Screenshot could not be downloaded');
  const chunks=[];let size=0;for await(const chunk of response.body){size+=chunk.length;if(size>7*1024*1024)throw Error('Screenshot too large');chunks.push(chunk);}
  const data=JSON.parse(Buffer.concat(chunks).toString('utf8')),match=String(data.data?.base64||'').match(/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/);
  if(!match)throw Error('Unsupported screenshot format');const bytes=Buffer.from(match[2],'base64');if(bytes.length>5*1024*1024)throw Error('Screenshot too large');
  const valid=match[1]==='image/png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):bytes[0]===255&&bytes[1]===216;
  if(!valid)throw Error('Invalid screenshot bytes');return {bytes,type:match[1]};
 }
 async sendGroup(job){if(!/^\d+(?:-\d+)?@g\.us$/.test(job.group_jid))throw Error('Invalid group destination');const r=await this.call('/send/text',{method:'POST',body:{number:job.group_jid,text:job.body,id:job.id,delay:0,formatJid:false}});const d=r.data||r;if((d.Info?.ID||d.id||d.ID)!==job.id)throw Error('Unexpected group acknowledgement; review delivery');return {id:job.id};}
 async send(job){
  let response;
  if(job.payload?.payment_qr||job.payload?.media_source){
   const media=job.payload.payment_qr?{bytes:require('fs').readFileSync(require('path').join(__dirname,'../../assets/zenith-upi-qr.png')),type:'image/png'}:await this.imageBytes(job.payload.media_source);
   const form=new FormData();form.set('number',job.phone);form.set('type','image');form.set('id',job.provider_id);form.set('caption',job.body);form.set('formatJid','true');form.set('file',new Blob([media.bytes],{type:media.type}),job.payload.payment_qr?'zenith-fitness-payment.png':'customer-screenshot.'+(media.type==='image/png'?'png':'jpg'));
   const r=await this.fetch(this.config.evolutionUrl+'/send/media',{method:'POST',headers:{apikey:this.config.instanceKey},body:form,signal:AbortSignal.timeout(25000),redirect:'error'});response=await r.json();if(!r.ok)throw Object.assign(Error('Media send returned '+r.status),{retryable:r.status===429});if(response.data?.Info?.ID!==job.provider_id)throw Error('Unexpected media acknowledgement; review delivery before retry');
  }else response=await this.call('/send/text',{method:'POST',body:{number:job.phone,text:job.body,id:job.provider_id,delay:0,formatJid:true}});
  const data=response.data||response;return {id:data.Info?.ID||data.id||data.ID||data.key?.id||job.provider_id};
 }
}
module.exports={Evolution};
