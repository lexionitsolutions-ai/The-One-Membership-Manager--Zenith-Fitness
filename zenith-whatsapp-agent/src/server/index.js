const http=require('node:http');const {config,equal}=require('../config');const {Portal}=require('../integrations/portal');const {Evolution}=require('../integrations/evolution');const {normalize}=require('../webhooks/normalize');const {worker}=require('../scheduler/worker');const {Spool}=require('../webhooks/spool');
function server({config:c,portal,evolution,spool=new Spool(c.inboxDir)}){const work=worker({portal,evolution,config:c,spool});const app=http.createServer(async(req,res)=>{
 res.setHeader('Content-Type','application/json');
 if(req.method==='GET'&&req.url==='/health'){res.end(JSON.stringify({ok:true,...work.health()}));return;}
 if(req.method!=='POST'||!req.url.startsWith('/webhooks/evolution/')){res.writeHead(404);res.end('{}');return;}
 if(!equal(req.url.slice('/webhooks/evolution/'.length),c.webhookToken)){res.writeHead(401);res.end('{}');return;}
 try{let text='';for await(const chunk of req){text+=chunk;if(Buffer.byteLength(text)>262144){res.writeHead(413);res.end('{}');return;}}
  const event=normalize(JSON.parse(text));
  if(event.type==='message'||event.type==='receipt'){await spool.put(event);await spool.drain(portal).catch(()=>{});void work.tick();}
  res.writeHead(200);res.end('{"accepted":true}');
 }catch{res.writeHead(503);res.end('{"error":"Event not persisted; retry"}');}
 });return {app,work};}
if(require.main===module){const c=config();const {app,work}=server({config:c,portal:new Portal(c),evolution:new Evolution(c)});app.listen(c.port,'0.0.0.0',()=>{console.log('Zenith agent started; sending is governed by portal controls.');work.start();});}
module.exports={server};
