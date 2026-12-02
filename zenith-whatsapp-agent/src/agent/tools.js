const definitions=[
 ['lookup_contact','Identify this WhatsApp contact without exposing private account details',{}],
 ['approved_info','Get approved current Zenith business information',{}],
 ['create_enquiry','Save only a genuine joining enquiry; never create a prospect for an existing member',{name:{type:'string'},service:{type:'string',enum:['Gym','Zumba','Personal Training','Happy Hours','Other']},requirements:{type:'string'},genuine_interest:{type:'boolean'}}],
 ['schedule_callback','Save the callback date/time explicitly requested by the customer. Ask if ambiguous; include IST offset.',{due_at:{type:'string'},note:{type:'string'}}],
 ['record_consent','Record explicit customer permission for future follow-ups; quote their exact inbound words. Never infer consent from an enquiry.',{evidence:{type:'string'}}],
 ['trial_slots','List backend-validated available trial appointments',{}],
 ['book_trial','Book a slot selected by the customer; confirm only after saved=true',{slot_id:{type:'string'}}],
 ['not_interested','Close this sales workflow only after explicit refusal',{reason:{type:'string'}}],
 ['opt_out','Stop automated messages after an explicit stop request',{reason:{type:'string'}}],
 ['handover','Request receptionist takeover for requests, complaints, disputes, missing information, discounts, medical concerns or private membership matters',{reason:{type:'string'}}]
];
const tools=definitions.map(([name,description,properties])=>({type:'function',name,description,parameters:{type:'object',properties,additionalProperties:false,required:Object.keys(properties)},strict:true}));
function stopIntent(text){const s=text.trim().toLowerCase().replace(/[.!]+$/,'');return ['stop','unsubscribe','stop messaging me','stop sending messages','do not message me','????? ??? ???','????? ??? ???','????? ?? ????'].includes(s);}
module.exports={tools,stopIntent};
