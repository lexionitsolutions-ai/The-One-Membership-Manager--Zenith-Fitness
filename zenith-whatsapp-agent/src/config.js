const crypto=require('node:crypto'),path=require('node:path');
function config(env=process.env){
 const c={inboxDir:env.INBOX_DIR||path.join(process.cwd(),'inbox'),portalUrl:env.ZENITH_PORTAL_URL,token:env.ZENITH_AGENT_TOKEN,evolutionUrl:env.EVOLUTION_API_URL||'http://evolution-go:8080',globalKey:env.EVOLUTION_GLOBAL_API_KEY,instanceKey:env.EVOLUTION_INSTANCE_TOKEN,instanceId:env.EVOLUTION_INSTANCE_ID,instanceName:'zenith-fitness',webhookToken:env.WEBHOOK_TOKEN,port:Number(env.PORT||3100),aiKey:env.AI_API_KEY,aiModel:env.AI_MODEL,aiUrl:env.AI_API_URL||'https://api.openai.com/v1/responses',maxOutput:Math.min(800,Number(env.AI_MAX_OUTPUT_TOKENS||400)),pollMs:Math.max(1000,Number(env.POLL_INTERVAL_MS||5000)),agentAllowed:env.AGENT_ENABLED!=='false',schedulerAllowed:env.SCHEDULER_ENABLED!=='false',local:env.ALLOW_LOCAL_HTTP==='1'};
 c.replyMode=env.REPLY_MODE||'ai';c.groupAlerts=env.GROUP_ALERTS_ENABLED==='true';
 if(!['ai','guided'].includes(c.replyMode))throw new Error('REPLY_MODE must be ai or guided');
 for(const name of ['portalUrl','token','globalKey','instanceKey','instanceId','webhookToken'])if(!c[name]||/YOUR_|GENERATE_|CHANGE_ME/.test(c[name]))throw new Error('Configure '+name+' before starting');
 for(const name of ['token','globalKey','instanceKey','webhookToken'])if(c[name].length<32)throw new Error(name+' must contain at least 32 characters');
 const u=new URL(c.portalUrl);if(u.protocol!=='https:'&&!(c.local&&['localhost','127.0.0.1','host.docker.internal'].includes(u.hostname)))throw new Error('Portal connection must use HTTPS');
 if(c.aiKey&&new URL(c.aiUrl).protocol!=='https:'&&!c.local)throw new Error('AI connection must use HTTPS');
 return c;
}
function equal(a,b){if(typeof a!=='string'||typeof b!=='string')return false;const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&crypto.timingSafeEqual(x,y);}
module.exports={config,equal};
