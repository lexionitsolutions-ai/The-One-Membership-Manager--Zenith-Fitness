class Portal{
 constructor(config,fetchImpl=fetch){this.config=config;this.fetch=fetchImpl;}
 async call(operation,body={}){
  const response=await this.fetch(this.config.portalUrl.replace(/\/$/,'')+'/api/portal/whatsapp/integration/'+operation,{method:'POST',headers:{Authorization:'Bearer '+this.config.token,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(25000)});
  const data=await response.json();if(!response.ok)throw Object.assign(new Error('Portal '+operation+' failed'),{status:response.status});return data;
 }
}
module.exports={Portal};
