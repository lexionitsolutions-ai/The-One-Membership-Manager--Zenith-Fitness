function normalize(value){return String(value||'').trim().toLowerCase().replace(/[.!]+$/,'');}
function explicitStop(value){const t=normalize(value);return /^(please\s+)?(stop( messaging me| sending messages)?|unsubscribe|do not message me)$/.test(t)||['\u092e\u0947\u0938\u0947\u091c \u0915\u0930\u0942 \u0928\u0915\u093e','\u0938\u0902\u0926\u0947\u0936 \u092c\u0902\u0926 \u0915\u0930\u093e','\u092e\u0948\u0938\u0947\u091c \u092e\u0924 \u092d\u0947\u091c\u094b'].includes(t);}
function explicitRefusal(value){return ['not interested','not interested in joining','not interested in rejoining'].includes(normalize(value));}
module.exports={explicitStop,explicitRefusal};
