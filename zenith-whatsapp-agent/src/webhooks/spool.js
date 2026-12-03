const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
class Spool{
 constructor(directory){this.directory=directory;this.flushing=null;}
 async put(event){await fs.mkdir(this.directory,{recursive:true,mode:0o700});const names=await fs.readdir(this.directory);if(names.length>=10000)throw new Error('Transport journal is full');const identity=event.type==='message'?[event.type,event.phone,event.id]:[event.type,event.ids,event.status];const body=JSON.stringify({...event,receivedAt:event.receivedAt||new Date().toISOString()}),id=crypto.createHash('sha256').update(JSON.stringify(identity)).digest('hex');const target=path.join(this.directory,id+'.json');try{await fs.access(target);return;}catch{}
  const temp=target+'.'+crypto.randomUUID()+'.tmp';const file=await fs.open(temp,'wx',0o600);try{await file.writeFile(body);await file.sync();}finally{await file.close();}await fs.rename(temp,target);
 }
 async drain(portal){if(this.flushing)return this.flushing;this.flushing=this.flush(portal).finally(()=>{this.flushing=null;});return this.flushing;}
 async flush(portal){await fs.mkdir(this.directory,{recursive:true,mode:0o700});const files=(await fs.readdir(this.directory)).filter(f=>/^[0-9a-f]{64}\.json$/.test(f));const stamps=await Promise.all(files.map(async name=>({name,time:(await fs.stat(path.join(this.directory,name))).mtimeMs})));stamps.sort((a,b)=>a.time-b.time);for(const {name:file} of stamps.slice(0,100)){
  const e=JSON.parse(await fs.readFile(path.join(this.directory,file),'utf8'));
  if(e.type==='message')await portal.call('ingest',{phone:e.phone,provider_id:e.id,text:e.text,from_me:e.fromMe,unsupported:e.unsupported,received_at:e.receivedAt,...(e.image?{image:e.image}:{})});
  else if(e.type==='receipt'&&['delivered','read','played'].includes(e.status))for(const id of e.ids)await portal.call('receipt',{provider_id:id,status:e.status});
  await fs.unlink(path.join(this.directory,file));
 }return {remaining:Math.max(0,files.length-100)};
 }
}
module.exports={Spool};
