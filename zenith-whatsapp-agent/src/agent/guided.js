// Shared language and explicit India-time date parsing for the guided assistant.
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

module.exports={callbackTime,language};
