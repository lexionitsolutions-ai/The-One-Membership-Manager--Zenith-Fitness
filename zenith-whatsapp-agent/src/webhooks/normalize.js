function normalize(event){
 if(!event||typeof event!=='object')throw new Error('Invalid webhook');
 const data=event.data||{},type=String(event.event||'').toLowerCase();
 if(type.includes('receipt'))return {type:'receipt',ids:data.MessageIDs||data.messageIDs||[],status:String(event.state||data.Type||data.type||'delivered').toLowerCase()};
 if(type!=='message'&&type!=='messages.upsert')return {type:'ignored'};
 const info=data.Info||data.info||data.key||{},msg=data.Message||data.message||{};
 const source=info.MessageSource||info,chat=String(source.Chat||info.Chat||info.chat||info.remoteJid||'');
 if(chat.endsWith('@g.us')||chat==='status@broadcast'||info.IsGroup===true||source.IsGroup===true)return {type:'ignored'};
 const fromMe=source.IsFromMe===true||info.IsFromMe===true||info.fromMe===true;
 const remote=[chat,...(!fromMe?[source.SenderAlt,info.SenderAlt,source.Sender,info.Sender]:[])].find(j=>typeof j==='string'&&j.endsWith('@s.whatsapp.net'))||'';
 if(!remote)return {type:'ignored'};
 const phone=remote.split('@')[0].split(':')[0];if(!/^[1-9]\d{9,14}$/.test(phone))return {type:'ignored'};
 const id=info.ID||info.id;const text=msg.conversation||msg.extendedTextMessage?.text||msg.imageMessage?.caption||'';
 if(!id||typeof id!=='string'||id.length>200)return {type:'ignored'};
 // Do not pretend an unread audio, image or document has been understood.
 let image=null;if(msg.imageMessage){const clean={};for(const k of ['URL','url','directPath','mediaKey','fileSHA256','fileEncSHA256','fileLength','mimetype','mediaKeyTimestamp'])if(msg.imageMessage[k]!==undefined)clean[k]=msg.imageMessage[k];image={imageMessage:clean};}
 return {type:'message',phone,id,text:typeof text==='string'?text.slice(0,12000):'',unsupported:!text||!!image,fromMe,...(image?{image}:{}),...(Number.isFinite(Date.parse(info.Timestamp||''))?{receivedAt:new Date(Math.min(Date.now(),Date.parse(info.Timestamp))).toISOString()}:{})};
}
module.exports={normalize};
