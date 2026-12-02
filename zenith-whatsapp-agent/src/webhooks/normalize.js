function normalize(event){
 if(!event||typeof event!=='object')throw new Error('Invalid webhook');
 const data=event.data||{},type=String(event.event||'').toLowerCase();
 if(type.includes('receipt'))return {type:'receipt',ids:data.MessageIDs||data.messageIDs||[],status:String(event.state||data.Type||data.type||'delivered').toLowerCase()};
 if(type!=='message'&&type!=='messages.upsert')return {type:'ignored'};
 const info=data.Info||data.info||data.key||{},msg=data.Message||data.message||{};
 const remote=String(info.Chat||info.chat||info.remoteJid||'');
 if(!remote.endsWith('@s.whatsapp.net')||info.IsGroup===true)return {type:'ignored'};
 const phone=remote.split('@')[0].split(':')[0];if(!/^[1-9]\d{9,14}$/.test(phone))return {type:'ignored'};
 const id=info.ID||info.id;const text=msg.conversation||msg.extendedTextMessage?.text||'';
 if(!id||typeof id!=='string'||id.length>200)return {type:'ignored'};
 // Do not pretend an unread audio, image or document has been understood.
 return {type:'message',phone,id,text:typeof text==='string'?text.slice(0,12000):'',unsupported:!text,fromMe:info.IsFromMe===true||info.fromMe===true,...(Number.isFinite(Date.parse(info.Timestamp||''))?{receivedAt:new Date(Math.min(Date.now(),Date.parse(info.Timestamp))).toISOString()}:{})};
}
module.exports={normalize};
