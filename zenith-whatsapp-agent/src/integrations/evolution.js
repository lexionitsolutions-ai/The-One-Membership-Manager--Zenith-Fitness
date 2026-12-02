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
 async send(job){const response=await this.call('/send/text',{method:'POST',body:{number:job.phone,text:job.body,id:job.provider_id,delay:0,formatJid:true}});const data=response.data||response;return {id:data.Info?.ID||data.id||data.ID||data.key?.id||job.provider_id};}
}
module.exports={Evolution};
