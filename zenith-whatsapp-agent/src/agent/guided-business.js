// Deterministic conversations; business facts and plan amounts come from approved backend records.
const {callbackTime,language}=require('./guided');
const menus={
 en:"*Hey! Welcome to Zenith Fitness* 💙\nI'm Zenith's automated assistant. Good to have you here!\n\n*1* Membership packages\n*2* Gym timings\n*3* Location & directions\n*4* Facilities\n*5* Personal training\n*6* Buy a membership\n*7* Renew a membership\n*8* Book your FREE one-day trial\n*9* Request a callback\n*10* Register a complaint\n\nChoose an option or ask me a question.",
 mr:"*Zenith Fitness मध्ये स्वागत आहे!* 💙\nमी तुमचा स्वयंचलित फिटनेस सहाय्यक आहे. तुम्हाला कशी मदत करू?\n\n*1* मेंबरशिप पॅकेजेस\n*2* जिमची वेळ\n*3* पत्ता व दिशानिर्देश\n*4* सुविधा\n*5* पर्सनल ट्रेनिंग\n*6* नवीन मेंबरशिप घ्या\n*7* मेंबरशिप रिन्यू करा\n*8* FREE एक दिवसाचा ट्रायल बुक करा\n*9* कॉलबॅकची विनंती\n*10* तक्रार नोंदवा",
 hi:"*Zenith Fitness में आपका स्वागत है!* 💙\nमैं आपका स्वचालित फिटनेस सहायक हूँ। मैं आपकी कैसे मदद करूँ?\n\n*1* मेंबरशिप पैकेज\n*2* जिम का समय\n*3* पता और रास्ता\n*4* सुविधाएँ\n*5* पर्सनल ट्रेनिंग\n*6* नई मेंबरशिप लें\n*7* मेंबरशिप रिन्यू करें\n*8* FREE एक दिन का ट्रायल बुक करें\n*9* कॉलबैक का अनुरोध\n*10* शिकायत दर्ज करें"
};
const indiaDay=time=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(time));
function trialDays(now){return [0,1,2].map(n=>indiaDay(now+n*86400000)).filter(day=>new Date(day+'T12:00:00+05:30').getUTCDay()!==0&&Date.parse(day+'T22:00:00+05:30')>now);}
function clockTime(text){const m=text.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);if(!m)return null;let h=Number(m[1]),min=Number(m[2]||0);if(min>59)return null;if(m[3]){if(h<1||h>12)return null;h=h%12+(m[3].toLowerCase()==='pm'?12:0);}else if(!m[2]||h>23)return null;return `${String(h).padStart(2,'0')}:${String(min).padStart(2,'0')}`;}
async function guidedReply(job,{call,portal,now=Date.now()}){
 const text=job.body.trim(),initial=await portal.call('bootstrap',{job_id:job.id,lease:job.lease_token}),approved=initial.approved;
 if(!approved.information?.length){await call('handover',{reason:'Approved business information is not available'});return null;}
 const lang=language(text,initial.messages||[]);
 const business=(action,args={})=>portal.call('business',{job_id:job.id,lease:job.lease_token,action,...args});
 const current=initial.current;let flow=current.state||{};if(current.image)job={...job,payload:{...job.payload,image:current.image}};
 const save=state=>business('set-flow',{state}),info=topic=>approved.information.find(x=>x.topic===topic)?.information;
 const trialChoices=(days,name='')=>`${name?'Great, '+name+'! ':''}Come try Zenith with a *FREE one-day trial* 💙\n\nPick a day:\n`+days.map((day,i)=>`*${i+1}* ${new Date(day+'T12:00:00+05:30').toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'short',timeZone:'Asia/Kolkata'})}`).join('\n')+'\n\nNo fixed trial time is needed. Trials run Monday–Saturday; no Sunday trials.';
 let catalog;try{catalog=JSON.parse(info('catalog')||'null');}catch{catalog=null;}
 const request=async(kind,data={})=>{const r=await business('request',{kind,data});if(!r.saved)throw Error('Request was not saved');return r;};
 const staff=async(kind='question')=>{await request(kind);return "Thank you for sharing this. I've saved your message for our team, and Rajvardhan will guide you if needed. 💙\n\nI'll leave this conversation for staff to review.";};
 const reschedule=async()=>{const result=await business('trial-context'),previous=result.trial,days=trialDays(now),name=previous?.name||current.name||flow.name;const next={type:'trial',reschedule_source:previous?.source||null,reschedule_date:previous?.date||null};if(name){await save({...next,name,stage:'trial_date',days});return 'Of course—we can choose another trial date. 💙\n\n'+trialChoices(days,name);}await save({...next,stage:'name'});return 'Of course! What is your full name so we can help you choose a new trial date?';};
 if(flow.stage!=='paused'&&flow.stage!=='complaint'&&/\breschedul(?:e|ing)\b|change (?:my |the )?trial date|missed (?:my |the )?trial|couldn.t (?:make it|visit)/i.test(text))return reschedule();
 if(!flow.stage&&/^(?:join|enrol|enroll|yes[ ,]+(?:i want to |please )?(?:join|enrol|enroll))[!.\s]*$/i.test(text)){
  const type=['existing_member','former_member'].includes(initial.identity?.kind)?'renewal':'admission';
  if(current.name){await save({type,name:current.name,stage:'category'});return 'We’d love to have you with us! 💙\n\nWhich membership would you like to explore?\n*1* Male membership\n*2* Female membership\n*3* Female Happy Hours';}
  await save({type,stage:'name'});return 'We’d love to have you join us! 💙 What is your full name?';
 }
 if(!flow.stage&&current.trial_check&&/^(?:visited|i visited|i came|yes i visited)[!.\s]*$/i.test(text)){await business('trial-feedback',{answer:'visited'});return 'That’s great! We hope you enjoyed training with us. 💙\n\nWould you like to enrol for a membership? Reply *JOIN* and we’ll help you choose a package.';}
 if(!flow.stage&&current.trial_check&&/^(yes|no)[!.\s]*$/i.test(text))return 'Would you like to enrol for a membership, or choose a new trial date?\n\nReply *JOIN* for memberships or *RESCHEDULE* for another trial date. 💙';
 if(!flow.stage&&/^yes(?:[,! .]|$)/i.test(text)&&current.rejoin_offer){await request('rejoin_interest');return 'We’d love to welcome you back! 💙\n\nYour rejoining request has been sent to our reception team and Team Zenith. Our reception desk will contact you. Please show your *ZENITH2027* message at reception so the team can check its validity and eligible membership options.';}
 const cta='\n\nWould you like to experience Zenith first? Reply *8* for your FREE one-day trial, or *6* to explore joining. 💙';
 if(/^(?:not interested(?: in (?:joining|rejoining))?|no thanks|नको|इच्छुक नाही|दिलचस्पी नहीं)[.!\s]*$/iu.test(text)){await call('not_interested',{reason:text});return "Thank you for letting us know. We've stopped this sales follow-up. You're welcome to message us whenever you need help. 💙";}
 if(/^yes follow ups[.!\s]*$/i.test(text)){const r=await call('record_consent',{evidence:text});return r.saved?'Your permission for future follow-ups is saved.':'Your permission could not be saved. Please try again.';}
 if(/trial/i.test(text)&&/sunday/i.test(text))return 'The gym is open on Sundays, but trainers are off, so we schedule free trials *Monday–Saturday*. Reply *8* and we’ll find a suitable arrival time for you. 💙';
 if(/^(?:start|hi|hello|hey|help|नमस्कार|नमस्ते|marathi|hindi|english)[!.,\s]*$/iu.test(text)){if(flow.stage==='paused')return null;if(!['payment','verification'].includes(flow.stage))await save({});const menu=menus[lang],split=menu.indexOf('*1*');return (menu.slice(0,split)+(info('welcome_services')?info('welcome_services')+'\n\n':'')+menu.slice(split)).slice(0,1200);}
 if(flow.stage==='paused')return null;
 if(!flow.stage&&/\bcomplain(?:t)?\b|तक्रार|शिकायत/iu.test(text)&&text.length>35){await request('complaint');return 'Thank you for telling us. Your complaint is saved, and an alert is being sent to *Rajvardhan* for a personal review. We’ll leave this conversation for him. 💙';}
 if(/\b(human|receptionist|real person|speak to staff|refund|dispute|injury|medical|pain|discount)\b|माणसाशी|इंसान|दुखापत|सवलत/iu.test(text))return staff();
 if(job.payload?.image){if(flow.stage==='payment'){await request('payment_proof');return "Thank you—your payment screenshot is received for verification. 🧾\n\nSonali Ma’am and Rajvardhan have your membership request for review. Your payment, admission or renewal is *not yet confirmed*. Our team will verify it and guide you. 💙";}return staff(flow.stage==='complaint'?'complaint':'question');}
 if(job.payload?.unsupported)return staff(flow.stage==='complaint'?'complaint':'question');
 if(flow.stage!=='complaint'&&/\b(instagram|insta)\b/i.test(text)){const link=info('welcome_services')?.match(/https:\/\/(?:www\.)?instagram\.com\/[A-Za-z0-9_.]+/)?.[0];return link?'Follow Zenith Fitness on Instagram 💙\n'+link:staff();}
 const topics=[[/\b(personal training|pt|personal trainer|trainer fees)\b/iu,'personal_training'],[/\b(prices?|fees?|packages?|membership charges|cost)\b|शुल्क|फीस/iu,'membership'],[/\b(timings?|opening|closing|hours|open|close)\b|वेळ|समय/iu,'timings'],[/\b(location|address|directions?|map|where.*gym|where.*located)\b|पत्ता|पता/iu,'location'],[/\b(facilities|steam|cardio|zumba|yoga|diet|bmi|strength training)\b|सुविधा/iu,'facilities']];
 const continueWith={name:'What name should we use for your request?',trial_date:'Which of the dates above would suit you?',trial_time:'What arrival time would suit you?',category:'Would you prefer male membership, female membership or female Happy Hours?',plan:'Which package above would you like?',payment:'You can send your payment screenshot here whenever you are ready.',verification:'Our team will guide you once they have checked your payment.',callback:'When would you like us to call?'};
 for(const [pattern,topic] of topics)if(pattern.test(text)&&flow.stage!=='complaint')return info(topic)?(info(topic)+(continueWith[flow.stage]?'\n\n'+continueWith[flow.stage]:cta)).slice(0,1200):staff();
 if(flow.stage&&flow.stage!=='complaint'){
  const next=/\b(?:book|want|like|try)\b.*\btrial\b/i.test(text)?'trial':/\brenew (?:my )?membership\b/i.test(text)?'renewal':/\bbuy (?:a )?membership\b/i.test(text)?'admission':/\bcall me\b/i.test(text)?'callback':null;
  if(next){await save({type:next,stage:'name'});return next==='trial'?'Of course! Let’s book your free trial. What is your full name? 💙':'Of course! What is your full name so we can help with that?';}
 }
 if(flow.stage==='name'){
  const name=text.replace(/^(?:my name is|i am|name\s*:)\s*/i,'').replace(/[\r\n*]/g,' ').trim();if(name.length<2||name.length>150||/^\d+$/.test(name))return 'Please share your full name so we can save your request correctly. 💙';
  if(flow.type==='trial'){const days=trialDays(now);await save({...flow,name,stage:'trial_date',days});return trialChoices(days,name);}
  flow={...flow,name,stage:flow.type==='callback'?'callback':'category'};await save(flow);
  if(flow.type==='callback')return 'Of course! When would you like our team to call?\n\nSend *NOW*, or use *Callback: YYYY-MM-DD HH:MM* (India time).';
  return 'Which membership would you like to explore?\n\n*1* Male membership\n*2* Female membership\n*3* Female Happy Hours (10 AM–4 PM)';
 }
 if(flow.stage==='goal'){
  const days=trialDays(now);if(!days.length)return staff();await save({...flow,goal:'',stage:'trial_date',days});return trialChoices(days,flow.name);
 }
 if(flow.stage==='trial_date'){
  const day=flow.days?.[Number(text)-1]||(trialDays(now).includes(text)?text:null);if(!day||!trialDays(now).includes(day))return 'Please choose one of the displayed dates. Sundays are unavailable for trials. If the dates have changed, say *Hi* and we can start again.';
  await request('trial',{name:flow.name,trial_date:day,reschedule:!!flow.reschedule_source});return `*Your FREE one-day trial is ${flow.reschedule_source?'rescheduled':'booked'}!* ✅\n\n*Name:* ${flow.name}\n*Date:* ${new Date(day+'T12:00:00+05:30').toLocaleDateString('en-IN',{dateStyle:'long',timeZone:'Asia/Kolkata'})}\n\n${info('location')||''}\n\nWe hope to see you soon—don’t miss it! No fixed trial time is needed. 💙`;
 }
 if(flow.stage==='trial_time'){
  const clock=clockTime(text),arrival=clock?`${flow.day}T${clock}:00+05:30`:null;if(!arrival||Date.parse(arrival)<=now||!trialDays(now).includes(flow.day)||Number(clock.slice(0,2))<6||Number(clock.slice(0,2))>=22)return 'Please choose a future arrival time from *6 AM to before 10 PM*, for one of the displayed trial dates. Sundays are unavailable. Use *7 AM* or *18:30*.';
  await request('trial',{name:flow.name,goal:flow.goal,arrival_at:arrival});return `*Your FREE one-day trial is scheduled!* ✅\n\n*Name:* ${flow.name}\n*Arrival:* ${new Date(arrival).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'})} IST\n\n${info('location')||''}\n\nWe look forward to welcoming you! Sonali Ma’am and Rajvardhan have your trial details. 💙`.slice(0,1200);
 }
 if(flow.stage==='category'){
  const category={'1':'Male','2':'Female','3':'Happy Hours'}[text]||(/^male$/i.test(text)?'Male':/^female$/i.test(text)?'Female':/happy hours/i.test(text)?'Happy Hours':null),plans=catalog?.plans?.filter(p=>p.category===category);if(!plans?.length)return 'Please choose *1* Male, *2* Female, or *3* Female Happy Hours.';
  await save({...flow,category,stage:'plan',codes:plans.map(p=>p.code)});return `*${category} membership packages* 💙\n\n`+plans.map((p,i)=>`*${i+1}* ${p.label} — ₹${p.amount.toLocaleString('en-IN')}`).join('\n')+'\n\nWhich package would you like? Reply with its number. If you would like to try the gym first, just say *book a trial*.';
 }
 if(flow.stage==='plan'){
  const code=flow.codes?.[Number(text)-1]||flow.codes?.find(code=>catalog?.plans?.find(p=>p.code===code)?.duration.toLowerCase()===text.toLowerCase()),plan=catalog?.plans?.find(p=>p.code===code);if(!plan)return 'Which package would you like? You can reply with its number or duration, or tell me you would like a trial first.';
  await request(flow.type,{name:flow.name,plan_code:plan.code});const p=catalog.payment;if(!p?.upi_id||!p?.gpay)return staff();
  return {payment_qr:true,text:`*Your ${flow.type==='renewal'?'renewal':'membership'} request* 💙\n\n*Name:* ${flow.name}\n*Package:* ${plan.label}\n*Amount:* ₹${plan.amount.toLocaleString('en-IN')}\n\nYou can pay using the Zenith Fitness QR attached.\n*UPI ID:* ${p.upi_id}\n*GPay number:* ${p.gpay}\n\nPlease verify the payee details in your UPI app before paying. Once paid, *send the payment screenshot here*.\n\nSonali Ma’am and Rajvardhan will verify the payment and complete your ${flow.type==='renewal'?'renewal':'admission'}. This request does not confirm payment or membership.`};
 }
 if(flow.stage==='payment')return 'Once you have paid, please send the *payment screenshot as an image* here. 🧾\n\nOur team must verify the receipt before your membership or renewal is confirmed. Feel free to ask if you need anything else.';
 if(flow.stage==='verification')return 'Your screenshot is with our team for payment verification. 🧾\n\nYour membership is not confirmed until they verify the receipt. Feel free to ask me about our timings, facilities or packages while you wait.';
 if(flow.stage==='callback'||/^(?:callback|कॉलबॅक|कॉलबैक)\s*:/iu.test(text)){
  const due=/^(now|as soon as possible)$/i.test(text)?new Date(now+60000).toISOString():callbackTime(text,now);if(!due)return 'Please send *NOW* or *Callback: YYYY-MM-DD HH:MM* with a future India date and time within 90 days.';
  if(!flow.name&&!current.name){await save({stage:'name',type:'callback'});return 'Please share your full name first. Then we can save your callback request. 💙';}
  await request('callback',{name:flow.name||current.name,due_at:due});return 'Your callback request is saved for *Sonali Ma’am and Rajvardhan*. 📞\n\nOur team will contact you at your requested time as available. This is a callback request, not an automated WhatsApp reminder.';
 }
 if(flow.stage==='complaint'){if(text.length<6)return 'Please describe what happened and what you would like us to address. Your concern will be sent privately to Rajvardhan.';await request('complaint');return 'Thank you for telling us. Your complaint is saved and an *alert has been requested for Rajvardhan*. We’ll leave this conversation for his review. Your feedback matters to us. 💙';}
 const byNumber={'1':'membership','2':'timings','3':'location','4':'facilities','5':'personal_training'};if(byNumber[text])return info(byNumber[text])?info(byNumber[text])+cta:staff();
 const type=/^(?:7|renew(?: membership)?|renewal|रिन्यू)$/iu.test(text)||/\brenew (?:my )?membership\b/i.test(text)?'renewal':/^(?:8|trial|free trial|ट्रायल)$/iu.test(text)||/\b(?:book|want|try)\b.*\btrial\b/i.test(text)?'trial':/^(?:9|callback|call me|call later|कॉलबॅक|कॉलबैक)$/iu.test(text)||/\bcall me\b/i.test(text)?'callback':/^(?:6|buy(?: membership)?|join|joining|admission|नवीन मेंबरशिप)$/iu.test(text)||/\b(?:want|like|interested)\b.*\b(?:join|buy|membership)\b/i.test(text)?'admission':null;
 if(type){if(['admission','renewal'].includes(type)&&!catalog?.plans?.length)return staff();await save({type,stage:'name'});return `Absolutely! ${type==='trial'?'Let’s get your FREE trial booked.':type==='callback'?'Our team will be happy to call you.':type==='renewal'?'Let’s help with your renewal.':'Let’s find the right membership for you.'} 💙\n\nWhat is your *full name*?`;}
 if(/^(?:10|complaint|register a complaint|तक्रार|शिकायत)$/iu.test(text)){await save({stage:'complaint'});return 'We’re here to listen. 💙\n\nPlease describe your complaint, including when it happened and any useful details. We’ll alert *Rajvardhan* for a personal review.';}
 if(/^(thanks|thank you|ok|okay|bye)[.!\s]*$/i.test(text))return 'You’re most welcome! 💙 We look forward to seeing you at Zenith Fitness. Just say Hi whenever you need us.';
 return staff();
}
module.exports={guidedReply,trialDays,clockTime};
