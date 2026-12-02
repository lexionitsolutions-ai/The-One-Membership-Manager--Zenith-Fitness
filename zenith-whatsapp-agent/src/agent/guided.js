// Deterministic assistance: no model, external AI service or invented gym facts.
const strings={
 en:{menu:"Hello! I'm Zenith Fitness's automated assistant. Please choose:\n1. Membership prices\n2. Timings\n3. Location\n4. Facilities\n5. Personal training\n6. Joining enquiry\n7. Callback\n8. Trial\n9. Receptionist\nReply STOP to stop automated messages.",enquiry:'Interested in joining? Please send your details in this format:\nName: Your name\nService: Gym / Zumba / Personal Training / Happy Hours / Other\nPlease include any preferred visit or callback date.',saved:'Your joining enquiry has been saved for reception. Reply 7 to request a callback or 8 to ask about a trial.',member:'Our backend recognises you as a current or former member. For joining again or membership help, please reply 9 for reception.',callback:'Please send your preferred callback date and time as:\nCallback: YYYY-MM-DD HH:MM\nThe time will be treated as India time. This records a callback request; it does not book a WhatsApp reminder.',callbackSaved:'Your callback request has been saved for reception. A WhatsApp reminder has not been scheduled.',invalidDate:'Please use a valid future India date and time within 90 days: Callback: YYYY-MM-DD HH:MM',trial:'Please send the trial slot ID shown below as: Trial: slot-ID. A trial is confirmed only after it is saved.',booked:'Your trial booking has been saved successfully.',missing:'I could not confirm this from our approved information. Please reply 9 for reception.',consent:'If you want future sales follow-ups, reply: YES FOLLOW UPS. This is optional. Reply STOP at any time.',consented:'Your permission for future follow-ups has been saved. You can reply STOP at any time.',refused:'Thank you for letting us know. This sales follow-up has been stopped.',unknown:'I can help through the menu. Please reply MENU to see the options, or 9 for reception.'},
 hi:{menu:'नमस्ते! मैं Zenith Fitness का स्वचालित सहायक हूँ। कृपया चुनें:\n1. सदस्यता शुल्क\n2. समय\n3. पता\n4. सुविधाएँ\n5. पर्सनल ट्रेनिंग\n6. जॉइनिंग enquiry\n7. कॉलबैक\n8. ट्रायल\n9. रिसेप्शन\nसंदेश बंद करने के लिए STOP भेजें।',unknown:'विकल्प देखने के लिए MENU या रिसेप्शन के लिए 9 भेजें।'},
 mr:{menu:'नमस्कार! मी Zenith Fitness चा स्वयंचलित सहाय्यक आहे. कृपया पर्याय निवडा:\n1. मेंबरशिप शुल्क\n2. वेळ\n3. पत्ता\n4. सुविधा\n5. पर्सनल ट्रेनिंग\n6. नवीन enquiry\n7. कॉलबॅक\n8. ट्रायल\n9. रिसेप्शन\nसंदेश बंद करण्यासाठी STOP पाठवा.',unknown:'पर्याय पाहण्यासाठी MENU किंवा रिसेप्शनसाठी 9 पाठवा.'}
};
function language(text,history=[]){
 const last=[...history.filter(m=>m.direction==='inbound').map(m=>m.body),text].reverse().find(s=>/\p{Script=Devanagari}|\b(marathi|hindi|english)\b/iu.test(s))||text;
 if(/\benglish\b/i.test(last))return 'en';
 if(/\bmarathi\b|मराठी|आहे|मला|पाहिजे|नमस्कार|किती|करायच|वेळ/i.test(last))return 'mr';
 return /\p{Script=Devanagari}|\bhindi\b/iu.test(last)?'hi':'en';
}
function callbackTime(text,now){
 const m=text.match(/^(?:callback|कॉलबैक|कॉलबॅक)\s*:\s*(\d{4}-\d{2}-\d{2})\s+(\d{2}):(\d{2})\s*$/iu);
 if(!m)return null;
 const iso=`${m[1]}T${m[2]}:${m[3]}:00+05:30`,t=Date.parse(iso);
 if(!Number.isFinite(t)||Number(m[2])>23||Number(m[3])>59||new Date(t+330*60000).toISOString().slice(0,16)!==`${m[1]}T${m[2]}:${m[3]}`||t<=now||t>now+90*86400000)return null;
 return iso;
}
async function guidedReply(job,{call,portal,now=Date.now()}){
 const text=job.body.trim(),lower=text.toLowerCase();
 const identity=await call('lookup_contact',{}),approved=await call('approved_info',{});
 // Every reply retains the existing backend knowledge version/expiry gate.
 if(!approved.information?.length){await call('handover',{reason:'Approved business information is not available'});return null;}
 const context=await portal.call('context',{job_id:job.id,lease:job.lease_token});
 const lang=language(text,context.messages||[]),s={...strings.en,...strings[lang]};
 if(/^(?:9|receptionist|human|person|reception|रिसेप्शन|माणसाशी|इंसान)$/iu.test(text)||/\b(complaint|refund|discount|dispute|injury|medical|pain|payment|paid|renewal|admission done)\b|तक्रार|शिकायत|दुख|दुखापत|पेमेंट|सवलत/iu.test(text)){
  await call('handover',{reason:'Customer requested receptionist, private account, payment, approval or health assistance'});return null;
 }
 if(/^(?:not interested|no thanks|नको|इच्छुक नाही|दिलचस्पी नहीं)[.!\s]*$/iu.test(text)){await call('not_interested',{reason:text});return s.refused;}
 if(/^yes follow ups[.!\s]*$/i.test(text)){const r=await call('record_consent',{evidence:text});return r.saved?s.consented:s.missing;}
 if(/^(?:follow ups|followups|follow-ups|reminders)$/i.test(text))return s.consent;
 if(/^(?:callback|कॉलबैक|कॉलबॅक)\s*:/iu.test(text)){
  const due=callbackTime(text,now);if(!due)return s.invalidDate;
  const r=await call('schedule_callback',{due_at:due,note:text});return r.saved?s.callbackSaved:s.missing;
 }
 if(/^(?:trial)\s*:/i.test(text)){
  const id=text.slice(text.indexOf(':')+1).trim();
  const slots=await call('trial_slots',{});
  if(!slots.slots?.some(s=>s.id===id))return s.missing;
  const r=await call('book_trial',{slot_id:id});return r.saved?s.booked:s.missing;
 }
 if(/^(?:name|नाव|नाम)\s*:/imu.test(text)){
  if(['existing_member','former_member'].includes(identity.kind))return s.member;
  const name=text.match(/^(?:name|नाव|नाम)\s*:\s*([^\n]{1,150})/imu)?.[1]?.trim();
  const service=text.match(/^service\s*:\s*(Gym|Zumba|Personal Training|Happy Hours|Other)\s*$/im)?.[1];
  if(!name||!service)return s.enquiry;
  const canonical=['Gym','Zumba','Personal Training','Happy Hours','Other'].find(v=>v.toLowerCase()===service.toLowerCase());
  const r=await call('create_enquiry',{name,service:canonical,requirements:text.slice(0,2000),genuine_interest:true});
  return r.saved?s.saved:s.missing;
 }
 if(/^(?:6|join|joining|admission|enquiry|inquiry|जॉइन|प्रवेश)$/iu.test(text))return ['existing_member','former_member'].includes(identity.kind)?s.member:s.enquiry;
 if(/^(?:7|callback|call me|call later|कॉलबॅक|कॉलबैक)$/iu.test(text))return s.callback;
 if(/^(?:8|trial|ट्रायल)$/iu.test(text)){
  const r=await call('trial_slots',{});if(!r.slots?.length)return s.missing;
  return (s.trial+'\n'+r.slots.slice(0,3).map(slot=>`${slot.service}: ${new Date(slot.starts_at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST\n${slot.id}`).join('\n')).slice(0,1200);
 }
 const topics=[[/^(?:1|prices?|fees?|membership|plans?|शुल्क|फीस)$/iu,/price|fee|membership|plan|शुल्क|फीस/i],[/^(?:2|timings?|hours?|वेळ|समय)$/iu,/timing|hours|वेळ|समय/i],[/^(?:3|location|address|पत्ता|पता)$/iu,/location|address|पत्ता|पता/i],[/^(?:4|facilities|सुविधा)$/iu,/facilit|सुविधा/i],[/^(?:5|pt|personal training)$/iu,/personal training|^pt$/i]];
 for(const [intent,topic] of topics)if(intent.test(text)){
  const records=approved.information.filter(x=>topic.test(x.topic));
  return records.length?records.map(x=>x.information).join('\n\n').slice(0,1200):s.missing;
 }
 if(/^(?:hi|hello|hey|menu|start|help|नमस्कार|नमस्ते|marathi|hindi|english)[!.,\s]*$/iu.test(lower))return s.menu;
 return s.unknown;
}
module.exports={guidedReply,callbackTime,language};
