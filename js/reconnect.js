// In-memory session recovery. A new caller never inherits previous consent.
// Temporary sessions prove possession of a freshly generated shared secret;
// permanent sessions additionally repeat their signed identity verification.
const RESUME_LABEL="ghostlink-resume-v1", RESUME_MS=120000;
let recovery=null,recoveryTimer,signalRetryTimer,signalAttempts=0,shuttingDown=false;
const resumeRandom=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,"0")).join("");
const resumeValue=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const busyLink=()=>!!conn||!!recovery;
function clearRecovery(){
  clearTimeout(recoveryTimer);recoveryTimer=null;recovery=null;
}
function resumeContext(c){
  if(c.local)return "local:"+c.id;
  // Bind proofs to the newly negotiated DTLS session, not merely the peer code.
  const fp=d=>[...new Set((d?.sdp||"").match(/^a=fingerprint:[^\r\n]+/gm)||[])].sort().join("|");
  const pair=[fp(c.pc?.localDescription),fp(c.pc?.remoteDescription)].sort();
  if(pair.some(x=>!x))throw Error("Missing transport fingerprint");
  return pair.join("/");
}
async function resumeProof(c,role){
  const secret=Uint8Array.from(c.resumeKey.match(/../g),s=>parseInt(s,16));
  const key=await crypto.subtle.importKey("raw",secret,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const message=new TextEncoder().encode("ghostlink-resume-v1|"+role+"|"+c.challenge+"|"+resumeContext(c));
  return Array.from(new Uint8Array(await crypto.subtle.sign("HMAC",key,message)),b=>b.toString(16).padStart(2,"0")).join("");
}
function equalProof(a,b){
  if(!resumeValue(a)||!resumeValue(b))return false;
  let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;
}
function offerRecovery(c){
  if(c.incoming||!crypto.subtle||c.resuming)return;
  c.resumeOffer=resumeRandom();
  try{c.send({gl:"resume-key",key:c.resumeOffer})}catch{}
}
function resumeOpened(c){
  if(!c.resuming)return false;
  if(!c.incoming)c.send({gl:"resume-start"});
  return true;
}
async function resumeMessage(c,d){
  if(conn!==c)return;
  if(d.gl==="resume-key"&&c.accepted&&c.incoming&&!c.resumeKey&&resumeValue(d.key)){
    c.resumeKey=d.key;c.send({gl:"resume-key-ok",key:d.key});return;
  }
  if(d.gl==="resume-key-ok"&&c.accepted&&!c.incoming&&c.resumeOffer&&equalProof(d.key,c.resumeOffer)){
    c.resumeKey=c.resumeOffer;delete c.resumeOffer;return;
  }
  if(!c.resuming||c.accepted)return;
  if(d.gl==="resume-start"&&c.incoming&&!c.challenge){
    c.challenge=resumeRandom();c.send({gl:"resume-challenge",nonce:c.challenge});return;
  }
  if(d.gl==="resume-challenge"&&!c.incoming&&!c.challenge&&resumeValue(d.nonce)){
    c.challenge=d.nonce;const proof=await resumeProof(c,"initiator");
    if(conn===c)c.send({gl:"resume-proof",proof});return;
  }
  if(d.gl==="resume-proof"&&c.incoming&&c.challenge){
    if(!equalProof(d.proof,await resumeProof(c,"initiator")))throw Error("Invalid recovery proof");
    const proof=await resumeProof(c,"receiver");if(conn!==c)return;
    c.send({gl:"resume-ok",proof});ready(c);return;
  }
  if(d.gl==="resume-ok"&&!c.incoming&&c.challenge){
    if(!equalProof(d.proof,await resumeProof(c,"receiver")))throw Error("Invalid recovery proof");
    if(conn===c)ready(c);
  }
}
function recoveryCandidate(c){
  const r=recovery;
  if(!r||!r.incoming||Date.now()>=r.until||r.auth!==!!c.auth||r.local!==!!c.local)return false;
  if(r.auth?r.remoteId!==c.remoteId:r.name!==c.name)return false;
  Object.assign(c,{resuming:true,resumeKey:r.key,expectedPub:r.pub,modern:true,fileBudget:r.fileBudget});
  return true;
}
function lost(c,why){
  if(conn!==c)return;
  if(!shuttingDown&&!recovery&&c.accepted&&c.resumeKey){
    recovery={name:c.auth?senderName(c):c.name,remoteId:c.remoteId,auth:!!c.auth,pub:c.remoteHello?.pub,
      incoming:!!c.incoming,local:!!c.local,key:c.resumeKey,fileBudget:c.fileBudget,until:Date.now()+RESUME_MS,attempt:0};
  }
  if(!recovery||(!c.resuming&&!c.accepted))return drop(c,why);
  drop(c,c.accepted?"Link interrupted. Attempting to reconnect.":why,true);
  scheduleRecovery();
}
function scheduleRecovery(immediate=false){
  clearTimeout(recoveryTimer);
  if(!recovery||conn)return;
  const r=recovery,remaining=r.until-Date.now();
  if(remaining<=0){clearRecovery();add("Reconnection timed out. Connect manually.");ui();return}
  if(r.incoming){recoveryTimer=setTimeout(()=>scheduleRecovery(),remaining);return}
  const delay=immediate?0:Math.min(1000*2**Math.min(r.attempt,4),15000);
  recoveryTimer=setTimeout(()=>attemptRecovery(r),Math.min(delay,remaining));
}
function attemptRecovery(r){
  if(recovery!==r||conn)return;
  if(Date.now()>=r.until)return scheduleRecovery();
  if(!r.local&&(!peer?.open||peer.disconnected)){r.attempt++;scheduleRecovery();return}
  const c={name:r.name,remoteId:r.remoteId,auth:r.auth,expectedPub:r.pub,local:r.local,
    modern:true,resuming:true,resumeKey:r.key,fileBudget:r.fileBudget,close(){}};
  r.attempt++;
  if(r.local){c.id=resumeRandom();c.seeking=true;reserve(c);signal(c,"resume-find");return}
  reserve(c);
  try{attachRemote(peer.connect(r.remoteId||PREFIX+r.name,{reliable:true,label:RESUME_LABEL}),c)}
  catch{lost(c,"Recovery attempt failed.")}
}
function intentionalStop(why){
  const c=conn;
  clearRecovery();
  if(c){try{if(c.open)c.send({gl:"bye"})}catch{}drop(c,why,false,200)}
  else{add(why);ui()}
}
function signalBackoff(p){
  if(shuttingDown||peer!==p||signalRetryTimer)return;
  const delay=Math.min(1500*2**Math.min(signalAttempts++,5),30000);
  signalRetryTimer=setTimeout(()=>{
    signalRetryTimer=null;
    if(shuttingDown||peer!==p||p.open&&!p.disconnected)return;
    try{if(!p.destroyed&&p.disconnected&&typeof p.reconnect==="function"){p.reconnect();signalBackoff(p);return}}catch{}
    // Never tear down a still working data channel merely to repair signaling.
    if(linked()&&!conn.local){signalBackoff(p);return}
    boot();
  },delay);
}
function signalRestored(){
  clearTimeout(signalRetryTimer);signalRetryTimer=null;signalAttempts=0;
  if(recovery&&!conn)scheduleRecovery(true);
}
