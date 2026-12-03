const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {Evolution}=require('../src/integrations/evolution'),{normalize}=require('../src/webhooks/normalize');
const png=fs.readFileSync(path.join(__dirname,'../assets/zenith-upi-qr.png'));
test('payment QR uses multipart media with the durable job ID and authorised caption',async()=>{
 const e=new Evolution({evolutionUrl:'http://provider',instanceKey:'key'},async(url,o)=>{
  assert.equal(url,'http://provider/send/media');assert.equal(o.headers.apikey,'key');assert.equal(o.body.get('id'),'durable');assert.equal(o.body.get('number'),'919876540001');assert.equal(o.body.get('caption'),'Verified instructions');assert.equal(o.body.get('type'),'image');assert.deepEqual(Buffer.from(await o.body.get('file').arrayBuffer()),png);return Response.json({data:{Info:{ID:'durable'}}});
 });assert.deepEqual(await e.send({phone:'919876540001',provider_id:'durable',body:'Verified instructions',payload:{payment_qr:true}}),{id:'durable'});
});
test('screenshots are downloaded privately and forwarded as image evidence, never interpreted as payment success',async()=>{
 const calls=[];const source={imageMessage:{URL:'https://mmg.whatsapp.net/image',mimetype:'image/png',fileLength:png.length}};
 const e=new Evolution({evolutionUrl:'http://provider',instanceKey:'key'},async(url,o)=>{calls.push(url);if(url.endsWith('downloadmedia')){assert.deepEqual(JSON.parse(o.body),{message:source});return Response.json({data:{base64:'data:image/png;base64,'+png.toString('base64')}});}assert.equal(o.body.get('caption'),'PAYMENT UNVERIFIED');return Response.json({data:{Info:{ID:'proof-job'}}});});
 await e.send({phone:'919876540002',provider_id:'proof-job',body:'PAYMENT UNVERIFIED',payload:{media_source:source}});assert.equal(calls.length,2);
 await assert.rejects(e.imageBytes({imageMessage:{URL:'http://localhost/secret'}}),/host/);
});
test('unknown media acknowledgement is not retried as a known failed send',async()=>{
 const e=new Evolution({evolutionUrl:'http://provider',instanceKey:'key'},async()=>Response.json({data:{Info:{ID:'different'}}}));await assert.rejects(e.send({phone:'919876540001',provider_id:'expected',body:'caption',payload:{payment_qr:true}}),/review delivery/);
});
test('LID senders require an explicit resolved telephone JID; thumbnails are not journalled',()=>{
 const payload={event:'Message',data:{Info:{ID:'proof',Chat:'123@lid',SenderAlt:'919876540001@s.whatsapp.net'},Message:{imageMessage:{URL:'https://mmg.whatsapp.net/image',mimetype:'image/png',fileLength:100,JPEGThumbnail:'large'}}}};
 const event=normalize(payload);assert.equal(event.phone,'919876540001');assert.equal(event.image.imageMessage.JPEGThumbnail,undefined);assert.equal(event.unsupported,true);
 delete payload.data.Info.SenderAlt;assert.equal(normalize(payload).type,'ignored');
});
test('group sends preserve the group JID and stable outbox id without telephone formatting',async()=>{
 const e=new Evolution({evolutionUrl:'http://provider',instanceKey:'key'},async(url,o)=>{const b=JSON.parse(o.body);assert.equal(b.number,'120363000000001@g.us');assert.equal(b.formatJid,false);assert.equal(b.id,'group-job');return Response.json({data:{Info:{ID:'group-job'}}});});
 assert.deepEqual(await e.sendGroup({id:'group-job',group_jid:'120363000000001@g.us',body:'Trial scheduled'}),{id:'group-job'});await assert.rejects(e.sendGroup({id:'x',group_jid:'919999999999@s.whatsapp.net'}),/group destination/);
});
