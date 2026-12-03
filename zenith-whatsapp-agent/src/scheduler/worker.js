const {runAgent}=require('../agent/runner');
function worker({portal,evolution,config,fetchImpl=fetch,logger=console,spool}){
 let running=false,lastHeartbeat=0,health={},wakePending=false,planning=false;
 async function dispatch(job){const allowed=await portal.call('begin',{job_id:job.id,lease:job.lease_token});if(allowed.allowed){try{const sent=await evolution.send(job);await portal.call('finish',{job_id:job.id,lease:job.lease_token,outcome:'sent',provider_id:sent.id});}catch(error){await portal.call('finish',{job_id:job.id,lease:job.lease_token,outcome:error.retryable?'retry':'uncertain',error:error.retryable?'Provider rate limit; delayed retry':'Delivery outcome unknown; review before retry'});}}}
 async function tick(){if(running)return;running=true;
 try{
  let incomingBacklog=0;if(spool){const transport=await spool.drain(portal);incomingBacklog=transport.remaining;health.incoming_backlog=transport.remaining;}
  let connected=false;try{const status=await evolution.status();connected=status.connected;health.whatsapp=status;health.evolution=true;}catch{health.evolution=false;health.whatsapp={connected:false};}
  if(Date.now()-lastHeartbeat>=60000){await portal.call('heartbeat',{health:{...health,agent:true,scheduler:config.schedulerAllowed,reply_mode:config.replyMode,ai_configured:!!(config.aiKey&&config.aiModel)}});lastHeartbeat=Date.now();}
  if(incomingBacklog)return;
  const jobs=await portal.call('poll',{connected,agent:config.agentAllowed,scheduled:config.schedulerAllowed,groups:config.groupAlerts===true})||{};
  const command=jobs.command;
  if(command){try{const result=await evolution.command(command.payload.action);await portal.call('command-result',{job_id:command.id,lease:command.lease_token,result});}catch{await portal.call('finish',{job_id:command.id,lease:command.lease_token,outcome:'failed',error:'Provider command failed; verify licence, credentials and connection'});} }
  if(connected&&jobs.outbound)await dispatch(jobs.outbound);
  const inbound=jobs.inbound;
  if(inbound){try{const reply=await runAgent(inbound,{portal,config,fetchImpl});if(reply)await portal.call('reply',{job_id:inbound.id,lease:inbound.lease_token,...(typeof reply==='string'?{text:reply}:reply)});await portal.call('finish',{job_id:inbound.id,lease:inbound.lease_token,outcome:'done'});if(reply&&connected){const next=await portal.call('claim',{kind:'outbound',allow_scheduled:config.schedulerAllowed,allow_replies:config.agentAllowed});if(next)await dispatch(next);}}catch{health.ai_error_at=new Date().toISOString();await portal.call('tool',{job_id:inbound.id,lease:inbound.lease_token,name:'handover',args:{reason:'Assistant processing failed; receptionist assistance required'}}).catch(()=>{});await portal.call('finish',{job_id:inbound.id,lease:inbound.lease_token,outcome:'failed',error:'Assistant processing failed'});} }

  if(connected&&jobs.group){const group=jobs.group;const gate=await portal.call('group-begin',{id:group.id,lease:group.lease});if(gate.allowed){try{await evolution.sendGroup(group);await portal.call('group-finish',{id:group.id,lease:group.lease,outcome:'sent'});}catch{await portal.call('group-finish',{id:group.id,lease:group.lease,outcome:'uncertain'});}}}
 }catch{logger.error('Agent cycle failed; durable jobs remain in the portal.');}finally{running=false;if(wakePending){wakePending=false;queueMicrotask(()=>void tick());}}}
 function wake(){if(running)wakePending=true;else void tick();}
 async function plan(){if(!config.schedulerAllowed||planning)return;planning=true;try{await portal.call('followup-plan');}catch{logger.error('Follow-up planning failed; existing queued messages remain durable.');}finally{planning=false;}}
 return {tick,wake,plan,health:()=>({running,...health}),start(){const timer=setInterval(tick,config.pollMs),planner=setInterval(plan,60000);tick();plan();return ()=>{clearInterval(timer);clearInterval(planner);};}};
}
module.exports={worker};
