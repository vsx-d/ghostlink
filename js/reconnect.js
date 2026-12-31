// In-memory session recovery. A new caller never inherits previous consent.
// Temporary sessions prove possession of a freshly generated shared secret;
// permanent sessions additionally repeat their signed identity verification.
const RESUME_LABEL="ghostlink-resume-v1", RESUME_PRESENCE_LABEL="ghostlink-resume-presence-v1", RESUME_MS=120000;
let recovery=null,recoveryTimer,recoveryProbe=null,signalRetryTimer,signalAttempts=0,shuttingDown=false;
const resumeRandom=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,"0")).join("");
const resumeValue=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const busyLink=()=>!!conn||!!recovery;
function clearRecovery(){
  clearTimeout(recoveryTimer);recoveryTimer=null;
  const probe=recoveryProbe;recoveryProbe=null;recovery=null;
  probe?.cancel();
  if(typeof peer!=="undefined")peer?.setRecoveryPair?.(null);
}
function resumeContext(c){
  if(c.local)return "local:"+c.id;
  // Bind proofs to the newly negotiated DTLS session, not merely the peer code.
  const fp=d=>[...new Set((d?.sdp||"").match(/^a=fingerprint:[^\r\n]+/gm)||[])].sort().join("|");
  const pair=[fp(c.pc?.localDescription),fp(c.pc?.remoteDescription)].sort();
  if(pair.some(x=>!x))throw Error("Missing transport fingerprint");
  return pair.join("/");
}
async function resumeProof(c,role,domain="ghostlink-resume-v1"){
  const secret=Uint8Array.from(c.resumeKey.match(/../g),s=>parseInt(s,16));
  const key=await crypto.subtle.importKey("raw",secret,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const message=new TextEncoder().encode(domain+"|"+role+"|"+c.challenge+"|"+resumeContext(c));
  return Array.from(new Uint8Array(await crypto.subtle.sign("HMAC",key,message)),b=>b.toString(16).padStart(2,"0")).join("");
}
function equalProof(a,b){
  if(!resumeValue(a)||!resumeValue(b))return false;
  let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;
}
function offerRecovery(c){
  if(c.incoming||!crypto.subtle||c.resuming)return;
  c.resumeOffer=resumeRandom();
  try{c.send({gl:"resume-key",key:c.resumeOffer,presence:1})}catch{}
}
function resumeOpened(c){
  if(!c.resuming)return false;
  if(!c.incoming)c.send({gl:"resume-start"});
  return true;
}
async function resumeMessage(c,d){
  if(conn!==c)return;
  if(d.gl==="resume-key"&&c.accepted&&c.incoming&&!c.resumeKey&&resumeValue(d.key)){
    c.resumeKey=d.key;c.resumePresence=d.presence===1;c.send({gl:"resume-key-ok",key:d.key,presence:1});return;
  }
  if(d.gl==="resume-key-ok"&&c.accepted&&!c.incoming&&c.resumeOffer&&equalProof(d.key,c.resumeOffer)){
    c.resumeKey=c.resumeOffer;c.resumePresence=d.presence===1;delete c.resumeOffer;return;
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
  // A network resume requires a recent, mutually authenticated presence
  // exchange for this exact interrupted session. Local tabs use resume-find.
  if(!r.local&&(!r.presence||!r.verifiedUntil||Date.now()>=r.verifiedUntil||!networkOnline()))return false;
  if(!r.local)r.verifiedUntil=0;
  Object.assign(c,{resuming:true,resumeKey:r.key,expectedPub:r.pub,modern:true,resumePresence:r.presence,fileBudget:r.fileBudget});
  return true;
}
function lost(c,why){
  if(conn!==c)return;
  if(!shuttingDown&&!recovery&&c.accepted&&c.resumeKey&&(c.local||c.resumePresence)){
    recovery={name:c.auth?senderName(c):c.name,remoteId:c.remoteId,auth:!!c.auth,pub:c.remoteHello?.pub,
      incoming:!!c.incoming,local:!!c.local,key:c.resumeKey,presence:!!c.resumePresence,fileBudget:c.fileBudget,until:Date.now()+RESUME_MS,attempt:0};
  }
  if(!recovery||(!c.resuming&&!c.accepted))return drop(c,why);
  drop(c,c.accepted?"Link interrupted. Attempting to reconnect.":why,true);
  prepareRecoveryPair();scheduleRecovery();
}
const networkOnline=()=>typeof navigator==="undefined"||navigator.onLine!==false;
const recoveryRoute=r=>r.remoteId||PREFIX+r.name;
const recoveryValid=r=>recovery===r&&!conn&&!shuttingDown&&Date.now()<r.until;
function prepareRecoveryPair(){
  const r=recovery;
  if(r&&!r.local&&r.presence&&networkOnline()&&typeof peer!=="undefined")
    peer?.setRecoveryPair?.({id:recoveryRoute(r),key:r.key});
}
function closeProbe(raw){try{raw?.close()}catch{}}
function respondRecoveryPresence(raw){
  const r=recovery;
  if(!r||!recoveryValid(r)||!r.incoming||r.local||!r.presence||!networkOnline()||
      raw.peer!==recoveryRoute(r))return closeProbe(raw);
  let done=false,received=false;
  const timer=setTimeout(close,8000);
  function close(){if(done)return;done=true;clearTimeout(timer);closeProbe(raw)}
  raw.on("close",close);raw.on("error",close);
  raw.on("data",async d=>{
    if(done||received||d?.gl!=="resume-presence"||!resumeValue(d.nonce))return close();
    received=true;
    try{
      const c={resumeKey:r.key,challenge:d.nonce,pc:raw.peerConnection};
      if(!equalProof(d.proof,await resumeProof(c,"initiator",RESUME_PRESENCE_LABEL)))return close();
      const proof=await resumeProof(c,"receiver",RESUME_PRESENCE_LABEL);
      if(done||!recoveryValid(r)||!networkOnline())return close();
      // Only one shortly-lived authorization is retained; a subsequent resume
      // still has to prove the original key on its own DTLS connection.
      r.verifiedUntil=Math.min(Date.now()+20000,r.until);
      raw.send({gl:"resume-presence-ok",nonce:d.nonce,proof});
    }catch{close()}
  });
}
function probeRecovery(r){
  return new Promise(resolve=>{
    const owner=peer,nonce=resumeRandom();
    let raw,done=false,verifying=false;
    const probe={cancel:()=>finish(null)};
    const timer=setTimeout(()=>finish(null),Math.max(1,Math.min(14000,r.until-Date.now())));
    function finish(transport){
      if(done)return;done=true;clearTimeout(timer);
      if(recoveryProbe===probe)recoveryProbe=null;
      closeProbe(raw);resolve(transport);
    }
    recoveryProbe=probe;
    try{
      raw=owner.connect(recoveryRoute(r),{reliable:true,label:RESUME_PRESENCE_LABEL});
      const start=async()=>{
        try{
          const c={resumeKey:r.key,challenge:nonce,pc:raw.peerConnection};
          const proof=await resumeProof(c,"initiator",RESUME_PRESENCE_LABEL);
          if(!done&&recoveryValid(r)&&peer===owner&&networkOnline())raw.send({gl:"resume-presence",nonce,proof});
          else finish(null);
        }catch{finish(null)}
      };
      raw.on("open",start);
      raw.on("data",async d=>{
        if(done||verifying)return;
        if(d?.gl!=="resume-presence-ok"||d.nonce!==nonce)return finish(null);
        verifying=true;
        try{
          const c={resumeKey:r.key,challenge:nonce,pc:raw.peerConnection};
          const good=equalProof(d.proof,await resumeProof(c,"receiver",RESUME_PRESENCE_LABEL));
          finish(good&&recoveryValid(r)&&peer===owner&&networkOnline()?(raw.transport||"peerjs"):null);
        }catch{finish(null)}
      });
      raw.on("close",()=>{if(!verifying)finish(null)});raw.on("error",()=>finish(null));
      if(raw.open)start();
    }catch{finish(null)}
  });
}
function scheduleRecovery(immediate=false){
  clearTimeout(recoveryTimer);
  if(!recovery||conn||recoveryProbe)return;
  const r=recovery,remaining=r.until-Date.now();
  if(remaining<=0){clearRecovery();add("Reconnection timed out. Connect manually.");ui();return}
  if(r.incoming){recoveryTimer=setTimeout(()=>scheduleRecovery(),remaining);return}
  // A private recovery room's arrival event can wake the caller immediately;
  // otherwise only a bounded, silent presence check runs, never a blind chat.
  const delay=immediate?0:r.attempt===0?1000:
      (typeof document!=="undefined"&&document.hidden?60000:15000);
  recoveryTimer=setTimeout(()=>attemptRecovery(r),Math.min(delay,remaining));
}
async function attemptRecovery(r){
  if(!recoveryValid(r)||recoveryProbe){if(recovery===r&&!conn)scheduleRecovery();return}
  if(!r.local&&(!networkOnline()||!peer?.open||peer.disconnected)){r.attempt++;scheduleRecovery();return}
  const c={name:r.name,remoteId:r.remoteId,auth:r.auth,expectedPub:r.pub,local:r.local,
    modern:true,resuming:true,resumeKey:r.key,resumePresence:r.presence,fileBudget:r.fileBudget,close(){}};
  r.attempt++;
  if(r.local){c.id=resumeRandom();c.seeking=true;reserve(c);signal(c,"resume-find");return}
  const owner=peer,transport=await probeRecovery(r);
  if(!recoveryValid(r))return;
  if(!transport||!networkOnline()||peer!==owner||!owner.open||owner.disconnected){scheduleRecovery();return}
  reserve(c);
  try{attachRemote(owner.connect(recoveryRoute(r),{reliable:true,label:RESUME_LABEL,transport}),c)}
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
  if(recovery&&!conn){prepareRecoveryPair();scheduleRecovery(true)}
}
