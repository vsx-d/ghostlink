function drop(c,why) {
  if(!c || conn!==c)return;
  const was=c.accepted;
  terminalFiles.disconnect();conn=null;since=0;clearTimeout(timer);
  if($("request").open)$("request").close();
  try{c.close()}catch{}
  if(was)add(why);else notice(why);
  $("route").textContent="--";$("up").textContent="00:00:00";resetRtt();ui();
}
function ready(c){
  if(conn!==c || c.accepted || (c.auth&&!c.verified))return;
  clearTimeout(timer);c.accepted=true;since=Date.now();tx=rx=0;
  $("tx").textContent=$("rx").textContent="0";
  $("log").replaceChildren();notice("");
  add("Connected to "+c.name+".");terminalFiles.connect(c);ui();
  $("route").textContent=c.local?"Local":"Checking";
  if(!matchMedia("(pointer: coarse)").matches)$("text").focus();
}
function deliver(c,d){
  if(conn!==c)return;
  if(d?.gl==="decline")return drop(c,"Connection declined or busy.");
  if(d?.gl==="accept" && !c.incoming)return ready(c);
  if(!c.accepted)return;
  if(terminalFiles.message(c,d))return;
  if(d?.gl==="ping" && Number.isSafeInteger(d.id))return c.send({gl:"pong",id:d.id});
  if(d?.gl==="pong"){
    const t=pings.get(d.id),now=performance.now();pings.delete(d.id);
    if(t===undefined||now-t>5000)return;
    samples=[...samples,now-t].slice(-60);lastPong=now;return plot();
  }
  if(typeof d==="string"){$("rx").textContent=++rx;add(d.slice(0,2000),"in")}
}
function reserve(c){
  conn=c;resetRtt();notice("");ui();
  timer=setTimeout(()=>drop(c,c.open?"No answer. Check the code and try again.":"Link timed out. Try a different network."),30000);
}
function showRequest(c){
  if(conn!==c)return;
  $("guide").close();updateRequestName(c);$("request").showModal();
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
    if(c.incoming)showRequest(c);
    return;
  }
  if(d?.gl==="decline")return deliver(c,d);
  if(!c.verified)throw Error("Unverified peer");
  deliver(c,d);
}
function opened(c){
  if(c!==conn)return c.close();
  c.open=true;
  clearTimeout(timer);
  timer=setTimeout(()=>drop(c,"Request expired."),45000);
  if(c.auth){
    try{c.hello=GI.hello(identity);c.send(c.hello)}catch{drop(c,"Identity handshake failed.")}
  }else if(c.incoming){showRequest(c)}else if(!c.modern)ready(c);
}
$("accept").onclick=()=>{const c=conn;$("request").close();if(!c|| (c.auth&&!c.verified))return;c.send({gl:"accept"});ready(c)};
function decline(){const c=conn;if(!c)return;c.send({gl:"decline"});drop(c,"Request declined.")}
$("decline").onclick=decline;
$("request").oncancel=e=>{e.preventDefault();decline()};
$("stop").onclick=()=>drop(conn,linked()?"You disconnected.":"Connection cancelled.");
$("permanent-stop").onclick=$("stop").onclick;
function attachRemote(raw,c){
  c.close=()=>{raw.close();if(raw.peerConnection?.connectionState!=="closed")raw.peerConnection?.close()};c.send=d=>raw.send(d);
  raw.on("open",()=>{c.pc=raw.peerConnection;opened(c)});
  raw.on("data",d=>{
    if(!c.auth)return deliver(c,d);
    c.authQueue=(c.authQueue||Promise.resolve()).then(()=>handleAuth(c,d)).catch(()=>drop(c,"Identity verification failed. No messages accepted."));
  });
  raw.on("close",()=>drop(c,"Link closed."));
  raw.on("error",()=>drop(c,"Link failed. Check your network."));
  raw.on("iceStateChanged",s=>{if(s==="failed")drop(c,"Network blocked the link. Try another network.")});
}
function incoming(raw){
  const name=raw.peer.replace(/^vchat-/,"");
  if(conn || (mode==="permanent"?!permanentId(raw.peer):!valid(name))){raw.on("open",()=>{raw.send({gl:"decline"});raw.close()});return}
  const c={name,incoming:true,auth:mode==="permanent",remoteId:raw.peer};reserve(c);attachRemote(raw,c);
}
function boot(){
  clearTimeout(serverTimer);
  const old=peer;peer=null;old?.destroy();
  $("srv").textContent="Starting";ui();
  if(!window.Peer||!routeId()){$("srv").textContent="Offline";return ui()}
  const p=peer=new Peer(routeId(),{secure:true});
  const offline=()=>{if(peer!==p)return;if($("srv").textContent!=="Offline"&&!conn)add("Server offline. Retry or connect in a second tab.");$("srv").textContent="Offline";ui()};
  serverTimer=setTimeout(()=>{if(!p.open)offline()},8500);
  p.on("open",()=>{if(peer!==p)return;clearTimeout(serverTimer);$("srv").textContent="Online";if(!conn)add(mode==="permanent"?"Ready. Share your permanent QR or select a contact.":"Ready. Share your code.");ui()});
  p.on("connection",incoming);
  p.on("disconnected",offline);
  p.on("error",e=>{
    if(peer!==p)return;
    if(e.type==="unavailable-id"){if(mode==="permanent"){offline();notice("Permanent route unavailable. Close other tabs or retry later.");return}short=newCode();notice("Code already taken. New code generated.");return boot()}
    if(e.type==="peer-unavailable"){if(conn && !conn.open&&!conn.local)drop(conn,conn.auth?"Contact offline or route unavailable. Try again later.":"No one is online with that code.");return}
    if(!p.open)offline();
  });
}
$("retry").onclick=boot;
window.addEventListener("online",()=>{if(!conn&&!peer?.open)boot()});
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
    if(data?.gl==="close")drop(c,"Link closed.");
    else deliver(c,data);
  };
  opened(c);
}
function receive({data:m}){
  if(mode!=="temporary"||m?.to!==short || !valid(m.from)||typeof m.id!=="string")return;
  const c=conn;
  if(m.kind==="find"){
    const incoming={name:m.from,id:m.id,incoming:true};
    if(c)return signal(incoming,"busy");
    reserve(incoming);setupLocal(incoming);signal(incoming,"found");
    return;
  }
  if(!c || !c.seeking || c.id!==m.id || m.from!==c.name)return;
  if(m.kind==="busy")return drop(c,"Peer is busy.");
  if(m.kind==="found")setupLocal(c);
}
try{bus=new BroadcastChannel("ghostlink-signaling-v1");bus.onmessage=receive}catch{}
$("join").onsubmit=e=>{
  e.preventDefault();if(conn||mode!=="temporary")return;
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
