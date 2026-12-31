// Retain the bundled PeerJS servers, and allow TCP to the same TURN hosts
// for clients whose mobile network blocks UDP. Do not mutate PeerJS defaults.
let privateTurn=null;
function peerOptions(){
  const base=window.peerjs?.util?.defaultConfig;
  if(privateTurn)return {secure:true,config:{...base,iceServers:GLRelay.meteredServers(privateTurn.username,privateTurn.credential,privateTurn.region),iceTransportPolicy:"all"}};
  if(!base?.iceServers)return {secure:true};
  const iceServers=base.iceServers.map(server=>{
    const urls=[].concat(server.urls);
    const tcp=urls.filter(url=>/^turn:[^?]+$/i.test(url)).map(url=>url+"?transport=tcp");
    return tcp.length?{...server,urls:[...new Set([...urls,...tcp])]}:server;
  });
  return {secure:true,config:{...base,iceServers}};
}
function linkStage(c,message){
  if(conn!==c||c.resuming||c.accepted||!c.auth)return;
  clearTimeout(alertTimer);
  $("notice").textContent=message;$("notice").hidden=false;
}
function routeFailure(c){
  if(!c.auth||c.resuming||c.accepted||c.local)return "Link failed. Check your network.";
  if(c.open)return c.verified?"Peer left before accepting.":"The link closed during identity verification. Retry on both devices.";
  if(!c.incoming&&!c.pc?.remoteDescription)return "No answer from the remote browser. Check that Permanent is online on both devices.";
  if(c.pc?.iceConnectionState==="connected"||c.pc?.iceConnectionState==="completed")return "WebRTC connected but the data channel did not open. Retry on both devices.";
  return c.hasRelay?"No working WebRTC route. Switch networks and try again.":"No working WebRTC route. No local TURN relay was found. Try the same Wi-Fi or another network.";
}
function openingFailed(c){
  if(conn!==c||c.accepted)return;
  const why=routeFailure(c);
  if(c.resuming)return lost(c,why);
  if(c.auth)add(why);
  drop(c,why);
}
function drop(c,why,keepRecovery=false,closeDelay=0) {
  if(!c || conn!==c)return;
  const was=c.accepted;
  if(!keepRecovery)clearRecovery();
  terminalFiles.disconnect();conn=null;since=0;clearTimeout(timer);
  if($("request").open)$("request").close();
  const close=()=>{try{c.close()}catch{}};if(closeDelay)setTimeout(close,closeDelay);else close();
  if(was)add(why);else notice(why);
  $("route").textContent="--";$("route").removeAttribute("title");$("up").textContent="00:00:00";resetRtt();ui();
}
function ready(c){
  if(conn!==c || c.accepted || (c.auth&&!c.verified))return;
  clearTimeout(timer);c.accepted=true;c.connectedAt=performance.now();since=Date.now();
  if(!c.resuming){tx=rx=0;$("tx").textContent=$("rx").textContent="0";$("log").replaceChildren()}
  clearRecovery();notice("");
  add((c.resuming?"Reconnected to ":"Connected to ")+c.name+".");terminalFiles.connect(c);offerRecovery(c);ui();
  $("route").textContent=c.local?"Local":"Checking";$("route").title=c.local?"Same-browser link":c.transport==="trystero"?"Signaling: Trystero / Nostr":"Signaling: PeerJS";
  refreshFileRoute(c);
  if(c.resuming)GN.alert("reconnected");
  if(!matchMedia("(pointer: coarse)").matches)$("text").focus();
}
function deliver(c,d){
  if(conn!==c)return;
  if(d?.gl==="bye"){if(c.resuming&&!c.accepted)return;return drop(c,"Peer disconnected.")}
  if(d?.gl==="decline")return c.resuming?lost(c,"Peer not ready for recovery."):drop(c,"Connection declined or busy.");
  if(typeof d?.gl==="string"&&d.gl.startsWith("resume-"))return resumeMessage(c,d);
  if(d?.gl==="accept" && !c.incoming&&!c.resuming)return ready(c);
  if(!c.accepted)return;
  if(terminalFiles.message(c,d))return;
  if(d?.gl==="ping" && Number.isSafeInteger(d.id))return c.send({gl:"pong",id:d.id});
  if(d?.gl==="pong"){
    const t=pings.get(d.id),now=performance.now();pings.delete(d.id);
    if(t===undefined||now-t>5000)return;
    samples=[...samples,now-t].slice(-60);lastPong=now;return plot();
  }
  if(typeof d==="string"){$("rx").textContent=++rx;add(d.slice(0,2000),"in");GN.alert("message")}
}
function reserve(c){
  conn=c;resetRtt();notice("");ui();
  linkStage(c,c.incoming?"Finding a network route to the caller…":"Contacting the other browser…");
  timer=setTimeout(()=>c.resuming?lost(c,"Recovery attempt timed out."):c.auth?openingFailed(c):drop(c,"Link timed out. Try a different network."),c.resuming?Math.max(1,Math.min(12000,recovery.until-Date.now())):c.auth?22000:30000);
}
function showRequest(c){
  if(conn!==c)return;
  $("guide").close();$("turn-dialog").close();updateRequestName(c);$("request").showModal();GN.alert("request");
}
async function handleAuth(c,d){
  if(conn!==c)return;
  if(d?.gl==="id-hello"){
    if(c.remoteHello||typeof d.nonce!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(d.nonce))throw Error("Invalid identity hello");
    if(await GI.idFor(d.pub)!==c.remoteId|| (c.expectedPub&&c.expectedPub!==d.pub))throw Error("Identity mismatch");
    c.remoteHello={pub:d.pub,nonce:d.nonce};
    const proof=await GI.proof(identity,c.hello,c.remoteHello,c.pc);
    if(conn===c)c.send(proof);
    return;
  }
  if(d?.gl==="id-proof"){
    if(c.verified||!c.remoteHello||!await GI.verify(c.hello,c.remoteHello,c.pc,d.sig))throw Error("Invalid identity proof");
    if(conn!==c)return;
    c.verified=true;
    c.name=senderName(c)+" [verified key]";
    if(!resumeOpened(c)){
      clearTimeout(timer);
      timer=setTimeout(()=>drop(c,"Request expired."),45000);
      linkStage(c,c.incoming?"Identity verified. Review the incoming request.":"Identity verified. Waiting for the other person to accept…");
      if(c.incoming)showRequest(c);
    }
    return;
  }
  if(d?.gl==="decline")return deliver(c,d);
  if(!c.verified)throw Error("Unverified peer");
  return deliver(c,d);
}
function opened(c){
  if(c!==conn)return c.close();
  if(c.open)return;
  c.open=true;
  clearTimeout(timer);
  timer=setTimeout(()=>c.resuming?lost(c,"Recovery handshake timed out."):drop(c,"Request expired."),c.resuming?Math.max(1,Math.min(10000,recovery.until-Date.now())):45000);
  if(c.auth){
    if(!c.resuming){
      linkStage(c,"Network connected. Verifying the permanent ID…");
      clearTimeout(timer);
      timer=setTimeout(()=>{
        if(conn!==c||c.verified)return;
        const reason="Identity verification timed out. Refresh both browsers and retry in Permanent mode.";
        add(reason);drop(c,reason);
      },12000);
    }
    try{c.hello=GI.hello(identity);c.send(c.hello)}catch{c.resuming?lost(c,"Identity handshake failed."):drop(c,"Identity handshake failed.")}
  }else if(!resumeOpened(c)){if(c.incoming)showRequest(c);else if(!c.modern)ready(c)}
}
$("accept").onclick=()=>{const c=conn;$("request").close();if(!c|| (c.auth&&!c.verified))return;c.send({gl:"accept"});ready(c)};
function decline(){const c=conn;if(!c)return;c.send({gl:"decline"});drop(c,"Request declined.")}
$("decline").onclick=decline;
$("request").oncancel=e=>{e.preventDefault();decline()};
$("stop").onclick=()=>intentionalStop(linked()?"You disconnected.":recovery?"Reconnection cancelled.":"Connection cancelled.");
$("permanent-stop").onclick=$("stop").onclick;
function attachRemote(raw,c){
  c.close=()=>{raw.close();if(raw.transport!=="trystero"&&raw.peerConnection?.connectionState!=="closed")raw.peerConnection?.close()};c.send=d=>raw.send(d);
  c.pc=raw.peerConnection;
  if(c.pc){
    c.pc.addEventListener?.("icecandidate",event=>{
      if(event.candidate?.type==="relay")c.hasRelay=true;
    });
    c.pc.addEventListener?.("iceconnectionstatechange",()=>{
      if(conn!==c)return;
      if(c.accepted){if(c.pc.iceConnectionState==="failed")return lost(c,"Network route failed.");refreshFileRoute(c);return}
      if(c.open)return;
      const state=c.pc.iceConnectionState;
      if(state==="checking")linkStage(c,"Checking direct and relay routes…");
      if(state==="connected"||state==="completed")linkStage(c,"Opening the secure data channel…");
      if(state==="failed")openingFailed(c);
    });
  }
  raw.on("open",()=>{c.pc=raw.peerConnection;c.transport=raw.transport||"peerjs";if(c.transport==="trystero")c.modern=true;opened(c)});
  raw.on("data",d=>queueData(c,d));
  raw.on("close",()=>c.auth&&!c.open?openingFailed(c):lost(c,"Link closed."));
  raw.on("error",()=>c.auth&&!c.open?openingFailed(c):lost(c,"Link failed. Check your network."));
  raw.on("iceStateChanged",s=>{if(s==="failed")c.auth&&!c.open?openingFailed(c):lost(c,"Network blocked the link. Try another network.")});
  // A fast peer can already be open by the time application listeners attach.
  if(raw.open&&!c.open){c.transport=raw.transport||"peerjs";if(c.transport==="trystero")c.modern=true;opened(c)}
}
function queueData(c,d){
  c.authQueue=(c.authQueue||Promise.resolve()).then(()=>c.auth?handleAuth(c,d):deliver(c,d))
    .catch(()=>c.resuming?lost(c,"Recovery verification failed."):drop(c,"Identity or session verification failed. No messages accepted."));
}
function incoming(raw){
  if(raw.label==="ghostlink-presence-v1")return GLPresence.respondPrimary(raw);
  if(raw.label===RESUME_PRESENCE_LABEL)return respondRecoveryPresence(raw);
  const name=raw.peer.replace(/^vchat-/,"");
  const c={name,incoming:true,auth:mode==="permanent",remoteId:raw.peer,local:false};
  const retry=raw.label===RESUME_LABEL;
  if(conn || (mode==="permanent"?!permanentId(raw.peer):!valid(name)) || (retry?!recoveryCandidate(c):!!recovery)){
    raw.on("open",()=>{try{raw.send({gl:"decline"})}finally{raw.close()}});return
  }
  reserve(c);attachRemote(raw,c);
}
function boot(){
  clearTimeout(serverTimer);clearTimeout(signalRetryTimer);signalRetryTimer=null;
  const old=peer;peer=null;recoveryProbe?.cancel();old?.destroy();
  $("srv").textContent="Starting";ui();
  if((!window.Peer&&!window.GLTrystero)||!routeId()){$("srv").textContent="Offline";return ui()}
  const p=peer=GLNetwork.create(routeId(),peerOptions());
  const offline=(retry=true)=>{if(peer!==p||shuttingDown)return;if($("srv").textContent!=="Offline"&&!conn)add("Server offline. Retry or connect in a second tab.");$("srv").textContent="Offline";ui();if(retry)signalBackoff(p)};
  serverTimer=setTimeout(()=>{if(!p.open)offline()},8500);
  p.on("open",()=>{if(peer!==p)return;clearTimeout(serverTimer);signalRestored();$("srv").textContent="Online";if(!conn)add(mode==="permanent"?"Ready. Share your permanent QR or select a contact.":"Ready. Share your code.");ui()});
  p.on("pair",(id,available)=>{if(peer===p&&available&&recovery&&!recovery.incoming&&!conn&&id===recoveryRoute(recovery))scheduleRecovery(true)});
  p.on("connection",raw=>{if(peer===p)incoming(raw);else raw.close()});
  p.on("disconnected",()=>offline());
  p.on("close",()=>offline());
  p.on("error",e=>{
    if(peer!==p)return;
    if(e.type==="unavailable-id"){clearTimeout(serverTimer);if(mode==="permanent"){clearTimeout(signalRetryTimer);signalRetryTimer=null;offline(false);notice("Permanent route unavailable. Close other tabs or retry later.");return}if(recovery){clearRecovery();if(conn)drop(conn,"Temporary code no longer available.");else add("Recovery cancelled: temporary code no longer available.")}short=newCode();notice("Code already taken. New code generated.");return boot()}
    if(e.type==="peer-unavailable"){if(conn && !conn.open&&!conn.local&&(!e.peer||e.peer===(conn.remoteId||PREFIX+conn.name))){const c=conn;const why=c.auth?"Contact offline or route unavailable. Try again later.":"No one is online with that code.";c.resuming?lost(c,why):drop(c,why)}return}
    if(!p.open)offline();
  });
}
$("retry").onclick=()=>{if(!linked()||conn.local)boot();else if(peer)signalBackoff(peer)};
window.addEventListener("offline",()=>{recoveryProbe?.cancel();peer?.setRecoveryPair?.(null);if(recovery&&!conn)scheduleRecovery()});
window.addEventListener("online",()=>{if(!peer?.open){if(linked()&&!conn.local){if(peer)signalBackoff(peer)}else boot()}if(recovery&&!conn){prepareRecoveryPair();scheduleRecovery(true)}});
// Same-browser sessions use a per-session channel, separate from network connections.
function signal(c,kind){
  bus?.postMessage({to:c.name,from:short,id:c.id,kind});
}
function setupLocal(c){
  c.local=true;c.modern=true;c.seeking=false;
  const channel=new BroadcastChannel("ghostlink-pair-"+c.id);
  c.close=()=>{channel.postMessage({gl:"close"});channel.close()};
  c.send=d=>channel.postMessage(d);
  channel.onmessage=({data})=>{
    if(data?.gl==="close")lost(c,"Link closed.");
    else queueData(c,data);
  };
  opened(c);
}
function receive({data:m}){
  if(mode!=="temporary"||m?.to!==short || !valid(m.from)||typeof m.id!=="string")return;
  const c=conn;
  if(m.kind==="find"||m.kind==="resume-find"){
    const incoming={name:m.from,id:m.id,incoming:true,local:true};
    if(c||(m.kind==="resume-find"?!recoveryCandidate(incoming):!!recovery))return signal(incoming,"busy");
    reserve(incoming);setupLocal(incoming);signal(incoming,"found");
    return;
  }
  if(!c || !c.seeking || c.id!==m.id || m.from!==c.name)return;
  if(m.kind==="busy")return c.resuming?lost(c,"Peer not ready for recovery."):drop(c,"Peer is busy.");
  if(m.kind==="found")setupLocal(c);
}
try{bus=new BroadcastChannel("ghostlink-signaling-v1");bus.onmessage=receive}catch{}
$("join").onsubmit=e=>{
  e.preventDefault();if(busyLink()||mode!=="temporary")return;
  const name=$("code").value.trim().toLowerCase();
  if(!valid(name))return notice("Enter a word followed by two to four digits.");
  if(name===short)return notice("That’s your local code. Enter the other person’s code.");
  const c={name,id:Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-"),seeking:true,modern:/\d{4}$/.test(name),close(){}};
  reserve(c);signal(c,"find");
  setTimeout(()=>{
    if(conn!==c||!c.seeking)return;
    c.seeking=false;
    if(!peer?.open||peer.disconnected)return drop(c,"Server unavailable. Retry the server or open a second tab.");
    try{attachRemote(peer.connect(PREFIX+name,{reliable:true}),c)}catch{drop(c,"Connection failed. Try again.")}
  },400);
};
$("copy").onclick=async()=>{
  try{await navigator.clipboard.writeText(short);notice("Local code copied.")}
  catch{const r=document.createRange();r.selectNodeContents($("me"));const sel=getSelection();sel.removeAllRanges();sel.addRange(r);notice(document.execCommand("copy")?"Local code copied.":"Code selected. Copy it manually.")}
};
