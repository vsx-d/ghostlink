
const $ = id => document.getElementById(id);
const PREFIX = "vchat-", words = ["tiger","mango","river","cloud","panda","lemon","rocket","maple"];
const random = n => crypto.getRandomValues(new Uint32Array(1))[0] % n;
const newCode = () => words[random(words.length)] + (1000+random(9000));
let short = newCode(), peer, conn, since=0, tx=0, rx=0, timer, alertTimer, serverTimer, bus;
let mode="temporary", identity=null, modeChanging=false, contacts=[];
const GI=window.GLIdentity;
const presenceSession=Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,"0")).join("");
let pendingImport=null;
function senderName(c=conn){
  if(!c)return "Unknown";
  if(c.auth)return contacts.find(x=>x.pub===c.remoteHello?.pub)?.name||c.remoteId?.slice(4,16)||"Unknown";
  return c.name||"Unknown";
}
function updateRequestName(c=conn){
  if(!c)return;
  if(c.auth&&c.verified)c.name=senderName(c)+" [verified key]";
  $("caller").textContent=c.name;
  $("request-save").hidden=!(c.incoming&&c.auth&&c.verified&&!contacts.some(x=>x.pub===c.remoteHello?.pub));
}
const permanentId = id => /^gl2-[a-f0-9]{64}$/.test(id);
const routeId=()=>mode==="permanent"?identity?.id:PREFIX+short;
const stamp = () => new Date().toTimeString().slice(0,8);
const linked = () => !!conn?.open && !!conn.accepted;
const valid = code => /^[a-z]{3,7}\d{2,4}$/.test(code);
const terminalFiles=GLFiles.create({send:(c,d)=>c.send(d),change:renderTransfer,notify:notice});
const prettySize=n=>n>=1e6?(n/1e6).toFixed(1)+" MB":n>=1000?(n/1000).toFixed(1)+" KB":n+" B";
function renderTransfer(v){
  const s=v.state, busy=!!s&&["offered","incoming","sending","receiving"].includes(s.phase);
  $("attach").disabled=!v.available;
  $("attach").title=v.available?"Attach file ("+Math.floor(v.max/1e6)+" MB max)":v.connected?(v.supported?"Finish the current file transfer":"Peer does not support file sharing"):"Connect to a peer to share files";
  $("transfer").dataset.idle=String(!s);$("transfer").dataset.phase=s?.phase||"idle";
  $("file-request").hidden=s?.phase!=="incoming";
  $("file-request-name").textContent=s?.phase==="incoming"?s.name+" · "+prettySize(s.size):"";
  $("transfer-name").hidden=!s;
  $("transfer-name").textContent=s?s.name+" · "+prettySize(s.size):"";
  $("transfer-status").textContent=s?({offered:"Waiting for acceptance",incoming:"Incoming file — accept or decline",sending:"Sending",receiving:"Receiving",complete:s.reason,declined:s.reason,cancelled:s.reason,failed:s.reason})[s.phase]:"Idle";
  const progress=!!s&&["sending","receiving","complete"].includes(s.phase);
  const pct=s?(s.size?Math.min(100,100*s.bytes/s.size):s.phase==="complete"?100:0):0;
  $("transfer-progress").hidden=$("transfer-metrics").hidden=!progress;
  $("transfer-progress").value=pct;
  const eta=s?.rate&&s.bytes<s.size?Math.ceil((s.size-s.bytes)/s.rate):null;
  $("transfer-metrics").textContent=s?prettySize(s.bytes)+" / "+prettySize(s.size)+" · "+Math.floor(pct)+"%"+(busy&&s.rate?" · "+prettySize(Math.round(s.rate))+"/s"+(eta!==null?" · "+eta+"s left":""):""):"";
  $("transfer-actions").hidden=!s||s.phase==="incoming";
  $("file-cancel").hidden=!busy||s?.phase==="incoming";
  $("file-download").hidden=!s?.blob;
  $("file-dismiss").hidden=!s||busy;
}
$("attach").onclick=()=>{if(terminalFiles.view().available)$("file-input").click()};
$("file-input").onchange=e=>{const f=e.target.files?.[0];e.target.value="";if(f)terminalFiles.offer(f)};
$("file-accept").onclick=()=>terminalFiles.accept();
$("file-decline").onclick=()=>terminalFiles.decline();
$("file-cancel").onclick=()=>terminalFiles.cancel();
$("file-dismiss").onclick=()=>terminalFiles.dismiss();
$("file-download").onclick=()=>{
  const s=terminalFiles.view().state;if(!s?.blob)return;
  const a=document.createElement("a"),url=URL.createObjectURL(s.blob);
  a.href=url;a.download=s.name;a.rel="noopener";document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
};
function notice(s) {
  clearTimeout(alertTimer);
  $("notice").hidden = !s;
  $("notice").textContent = s;
  alertTimer = setTimeout(() => $("notice").hidden=true,5500);
}
function add(text,kind="sys") {
  const log=$("log"), p=document.createElement("p"), head=document.createElement("small"), body=document.createElement("span");
  p.className="msg "+kind;
  head.textContent = "["+stamp()+"] "+({in:senderName(),out:"LOCAL",sys:"SYSTEM"})[kind];
  body.textContent=text;
  p.append(head,body);log.append(p);
  if(log.childElementCount>400)log.firstChild.remove();
  log.scrollTop=log.scrollHeight;
}
function ui(){
  const online=peer?.open && !peer.disconnected;
  $("me").textContent=short;
  $("temporary-mode").disabled=$("permanent-mode").disabled=!!conn||modeChanging;
  $("temporary-mode").setAttribute("aria-pressed",mode==="temporary");$("permanent-mode").setAttribute("aria-pressed",mode==="permanent");
  $("temporary-fields").hidden=$("remote-fields").hidden=mode==="permanent";$("permanent-fields").hidden=mode!=="permanent";
  $("identity-label").textContent=identity?identity.id.slice(4,12)+".....":"Loading";$("my-qr").disabled=$("copy-permanent").disabled=!identity;
  for(const b of document.querySelectorAll(".contact-connect"))b.disabled=!!conn||modeChanging;
  $("go").hidden=!!conn;$("stop").hidden=!conn;
  $("stop").textContent=conn&&!linked()?"Cancel":"Disconnect";
  $("code").disabled=!!conn;
  $("code").hidden=$("remote-label").hidden=mode==="temporary"&&linked();
  $("remote-fields").dataset.linked=String(mode==="temporary"&&linked());
  $("permanent-stop").hidden=mode!=="permanent"||!conn;$("permanent-stop").textContent=conn&&!linked()?"Cancel":"Disconnect";
  $("status").textContent=linked()?"Linked":conn?"Linking":"Standby";
  document.body.classList.toggle("live",linked());
  $("ice").textContent=linked()?"Active":conn?"Linking":"Idle";
  $("srv").classList.toggle("online",!!online);
  $("retry").hidden=online||$("srv").textContent==="Starting";
  GLPresence.setContext({online:!!online,identity:mode==="permanent"?identity:null,session:presenceSession,connectedId:linked()&&conn.auth?conn.remoteId:null});
}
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
function mirror(){
  const t=$("text"),i=t.selectionStart,cur=document.createElement("span");
  cur.id="cur";const ch=Array.from(t.value.slice(i))[0];
  cur.textContent=ch&&ch!=="\n"?ch:" ";
  const after=t.value.slice(ch==="\n"?i:i+(ch?.length||0));
  $("mirror").classList.toggle("idle",!t.value);
  $("mirror").replaceChildren(...(t.value?[t.value.slice(0,i),cur,after]:["Type a message",cur]));
  $("mirror").scrollTop=t.scrollTop;
}
["input","keyup","click","scroll","focus"].forEach(n=>$("text").addEventListener(n,mirror));
document.addEventListener("selectionchange",mirror);
function send(){
  const t=$("text"),text=t.value.trim();if(!text)return;
  if(!linked())return notice("Connect to a peer first. Your draft is still here.");
  try{conn.send(text)}catch{return drop(conn,"Link closed. Message not sent.")}
  add(text,"out");$("tx").textContent=++tx;t.value="";mirror();
}
$("send").onclick=()=>{send();$("text").focus()};
$("text").onkeydown=e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing){e.preventDefault();send()}};
let samples = [], pings = new Map(), pingId = 0, lastPong = 0;
function plot() {
  const open = !!(linked()), n = samples.length;
  const top = Math.max(50, Math.ceil(Math.max(0, ...samples) * 1.2 / 50) * 50);
  for (const el of [$("wave"), $("wave2")]) {
    if (!el.offsetParent) continue;
    const g = el.getContext("2d"), w = el.width, h = el.height;
    g.clearRect(0, 0, w, h);
    if(!n && el.id==="wave")continue;
    g.fillStyle = "#746849";
    for (let x = 0; x < w; x += w / (el.id==="wave"?12:28)) g.fillRect(x, 0, 1, h);
    for (let y = 0; y < h; y += h / 5) g.fillRect(0, y, w, 1);
    g.fillStyle = g.strokeStyle = "#E8C99B"; g.lineWidth = 2;
    g.font = (el.id === "wave2" ? 24 : 14) + "px GL, monospace";
    if (!n) { g.fillStyle="#d6c095";g.fillRect(0,h/2,w,2); g.fillRect(w-7,h/2-2,6,6);continue; }
    g.textAlign = "left"; g.fillText(top + " ms", 4, el.id === "wave2" ? 22 : 13);
    g.beginPath();
    samples.forEach((v, i) => { const x = (60 - n + i) * (w - 4) / 59 + 2, y = h - 3 - v / top * (h - 6); i ? g.lineTo(x, y) : g.moveTo(x, y); if (n === 1) g.fillRect(x - 3, y - 3, 6, 6); });
    g.stroke();
  }
  const fmt = v => n ? Math.round(v) + " ms" : "--";
  const fresh = n && performance.now() - lastPong < 5000;
  $("cur_").textContent = $("rtt").textContent = fresh ? fmt(samples[n - 1]) : "--";
  $("min_").textContent = fmt(Math.min(...samples));
  $("avg_").textContent = fmt(samples.reduce((a, b) => a + b, 0) / n);
  $("max_").textContent = fmt(Math.max(...samples));
}
function resetRtt() { samples = []; pings.clear(); plot(); }

setInterval(async()=>{
  $("clock").textContent=stamp();
  $("up").textContent=new Date(since?Date.now()-since:0).toISOString().slice(11,19);
  if(!$("credits").hidden)syncCounters();
  if(!linked())return;
  const c=conn,now=performance.now();
  pings.forEach((t,id)=>{if(now-t>5000)pings.delete(id)});
  pings.set(++pingId,now);try{c.send({gl:"ping",id:pingId})}catch{return drop(c,"Link closed.")}plot();
  if(!c.pc||c.local)return;
  try{
    const stats=await c.pc.getStats();if(conn!==c)return;
    stats.forEach(r=>{
      if(r.type!=="candidate-pair"||!r.nominated||r.state!=="succeeded")return;
      $("route").textContent=[r.localCandidateId,r.remoteCandidateId].some(id=>stats.get(id)?.candidateType==="relay")?"Relayed":"Direct";
    });
  }catch{}
},1000);
// Generate once and shift the texture in discrete steps, without a render loop.
(function phosphorGrain(){
  const tile=document.createElement("canvas");
  const w=tile.width=373,h=tile.height=313;
  const g=tile.getContext("2d"),img=g.createImageData(w,h);
  for(let y=0;y<h;y++){
    const stripe=(Math.random()-.5)*32;
    for(let x=0;x<w;x++){
      const i=(y*w+x)*4;
      const n=(Math.random()+Math.random()-1)*128+stripe;
      const k=n>0?1:0;
      img.data[i]=k*255;img.data[i+1]=k*247;img.data[i+2]=k*228;
      img.data[i+3]=Math.abs(n)*(k?1.14:2.25);
    }
  }
  g.putImageData(img,0,0);
  $("noise").style.backgroundImage="url("+tile.toDataURL()+")";
})();
function syncCounters(){
  for(const k of ["up","tx","rx"])$("profile-"+k).textContent=$(k).textContent;
}
function view(credits) {
  if(credits)syncCounters();
  $("app").hidden = credits; $("credits").hidden = !credits;
  plot(); (credits ? $("back") : $("open")).focus();
}
$("open").onclick = () => view(true);
$("open").onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); view(true); } };
$("back").onclick = () => view(false);

$("help").onclick=()=>$("guide").showModal();
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("credits").hidden)view(false)});
if(window.visualViewport)visualViewport.onresize=()=>{
  if(visualViewport.scale!==1)return;const h=visualViewport.height;document.body.style.height=h+"px";
  document.body.classList.toggle("kb",h<500&&document.activeElement===$("text"));
  $("log").scrollTop=$("log").scrollHeight;
};
window.addEventListener("pagehide",()=>{if(conn)drop(conn,"Link closed.");peer?.destroy();GLPresence.close()});
window.addEventListener("pageshow",e=>{if(e.persisted)location.reload()});
$("tid").textContent="TRM-"+(100+random(900));$("clock").textContent=stamp();
mirror();plot();ui();
// Decorative scans are drawn locally. They do not represent a user's biometrics.
function drawPlates(){
  const g=$("print").getContext("2d"), h=$("motion").getContext("2d");
  const ink="#f5d4a3";
  let seed=51;
  const jitter=()=>((seed=seed*16807%2147483647)/2147483647);
  g.strokeStyle=ink;
  for(const x of [6,234])for(const y of [6,218]){
    g.lineWidth=2;g.beginPath();g.moveTo(x+(x<10?20:-20),y);g.lineTo(x,y);g.lineTo(x,y+(y<10?20:-20));g.stroke()
  }
  g.translate(120,114);g.rotate(.105);
  for(let r=3;r<74;r+=2.7){
    g.beginPath();g.lineWidth=1.2+jitter()*.9;
    for(let i=0;i<=360;i++){
      const t=i*Math.PI/180, a=r+Math.sin(3*t+r*.07)*1.9+Math.cos(5*t+r*.12)*1.4+jitter()*.45;
      const x=a*Math.cos(t)*(1+.1*Math.sin(t)), y=a*1.32*Math.sin(t)+Math.sin(r*.06)*7;
      if(!i||jitter()<.033)g.moveTo(x,y);else g.lineTo(x,y);
    }
    g.stroke()
  }
  h.lineJoin=h.lineCap="round";h.fillStyle=h.strokeStyle=ink;
  function stroke(w,pts){
    h.lineWidth=w;h.beginPath();pts.forEach(([x,y],i)=>i?h.lineTo(x,y):h.moveTo(x,y));h.stroke()
  }
  stroke(23,[[121,39],[113,68]]);
  stroke(28,[[91,144],[85,203],[37,257]]);
  stroke(31,[[94,141],[137,200],[151,265]]);
  stroke(13,[[148,274],[177,274]]);stroke(14,[[33,259],[43,279]]);
  stroke(40,[[105,75],[93,145]]);stroke(26,[[115,83],[98,136]]);
  stroke(16,[[112,71],[139,126],[172,144]]);
  stroke(18,[[103,68],[67,103],[48,145]]);
  h.beginPath();h.ellipse(125,34,20,25,.25,0,Math.PI*2);h.fill();
  const frame=h.getImageData(0,0,200,298);h.clearRect(0,0,200,298);
  for(let y=0;y<298;y++){
    const d=y%9<2?Math.floor(jitter()*32):0;
    for(let x=0;x<200;x++){
      if(frame.data[(200*y+x)*4+3]<64)continue;
      h.globalAlpha=.48+jitter()*.52;
      if(jitter()>.21)h.fillRect(x-d,y,1,1);
      if(jitter()>.81)h.fillRect(x-jitter()*110,y,2,1)
    }
  }
}
drawPlates();

// A short luminance dip, then static. Only the two display overlays animate.
(function phosphorPulse(){
  const reduce=matchMedia("(prefers-reduced-motion: reduce)");
  const glass=$("crt"),noise=$("noise");
  let timer,dim,burst;
  function pause(){
    clearTimeout(timer);dim?.cancel();burst?.cancel();
  }
  function cycle(){
    if(document.hidden||reduce.matches||!glass.animate)return;
    dim=glass.animate([
      {backgroundColor:"rgba(0,0,0,0)",offset:0},
      {backgroundColor:"rgba(0,0,0,.14)",offset:.17},
      {backgroundColor:"rgba(0,0,0,.025)",offset:.44},
      {backgroundColor:"rgba(0,0,0,.08)",offset:.71},
      {backgroundColor:"rgba(0,0,0,0)",offset:1}
    ],{duration:225,easing:"linear"});
    burst=noise.animate([
      {opacity:.13,offset:0},{opacity:.38,offset:.08},
      {opacity:.27,offset:.37},{opacity:.22,offset:.57},{opacity:.13,offset:1}
    ],{duration:490,delay:222,easing:"linear"});
    timer=setTimeout(cycle,9500+Math.random()*7800);
  }
  function resume(){
    pause();
    if(!document.hidden&&!reduce.matches)timer=setTimeout(cycle,1100);
  }
  document.addEventListener("visibilitychange",resume);
  reduce.addEventListener?.("change",resume);resume();
})();


// Contacts contain only public keys and user-assigned local names.
const CONTACT_KEY="ghostlink.contacts.v1", MODE_KEY="ghostlink.mode.v1";
function loadContacts(){
  try{
    const data=JSON.parse(localStorage.getItem(CONTACT_KEY)||"[]");
    return Array.isArray(data)?data.filter(x=>typeof x.name==="string"&&x.name.length<=48&&/^[A-Za-z0-9_-]{87}$/.test(x.pub)&&permanentId(x.id)).slice(0,200):[];
  }catch{return []}
}
function saveContacts(next){
  localStorage.setItem(CONTACT_KEY,JSON.stringify(next));contacts=next;renderContacts();
  if($("request").open)updateRequestName();
}
function paintPresence(el,state){
  el.dataset.state=state;el.textContent=({online:"Online",offline:"Offline",checking:"Checking",unknown:"Unknown"})[state]||"Unknown";
}
function renderContacts(){
  const list=$("contact-list");list.replaceChildren();
  $("contact-count").textContent=contacts.length;
  $("contact-empty").hidden=!!contacts.length;
  for(const item of contacts){
    const row=document.createElement("div"), name=document.createElement("strong"), key=document.createElement("small"), actions=document.createElement("div");
    row.className="contact-row";actions.className="contact-actions";
    name.textContent=item.name;key.textContent=item.id.slice(4,20);
    const head=document.createElement("div"),status=document.createElement("span");
    head.className="contact-head";status.className="contact-presence";status.dataset.presenceId=item.id;
    paintPresence(status,GLPresence.state(item.id));head.append(name,status);
    const button=(text,handler,cls)=>{const b=document.createElement("button");b.type="button";b.textContent=text;b.onclick=handler;if(cls)b.className=cls;actions.append(b)};
    button("Connect",()=>connectContact(item),"contact-connect");
    button("Edit",()=>openContact(item.pub,item.name));
    button("Remove",()=>{if(confirm("Remove "+item.name+" from your contacts?"))try{saveContacts(contacts.filter(c=>c.pub!==item.pub))}catch{notice("Could not save contacts.")}});
    row.append(head,key,actions);list.append(row);
  }
  GLPresence.setContacts(contacts);ui();
}
async function chooseMode(next){
  if(conn||modeChanging)return false;
  if(next===mode&& (next==="temporary"||identity))return true;
  modeChanging=true;ui();
  try{
    if(next==="permanent")identity=identity||await GI.identity();
    mode=next;
    try{localStorage.setItem(MODE_KEY,mode)}catch{}
    if(mode==="temporary")short=newCode();
    boot();
    return true;
  }catch{notice("Permanent identity unavailable. Use HTTPS and allow browser storage.");return false}
  finally{modeChanging=false;ui()}
}
async function connectContact(item){
  if(conn||modeChanging)return;
  if(!await chooseMode("permanent"))return;
  if(item.pub===identity.pub)return notice("This is your own identity.");
  // Wait for registration on the signaling server before dialing.
  const p=peer;
  if(!p?.open){
    notice("Registering permanent identity. Please wait...");
    await new Promise(resolve=>{let t=setTimeout(resolve,8500);p?.once("open",()=>{clearTimeout(t);resolve()})});
  }
  if(conn||mode!=="permanent"||peer!==p)return;
  if(!peer?.open||peer.disconnected)return notice("Signaling unavailable. Retry the server and reconnect.");
  const c={name:item.name,auth:true,expectedPub:item.pub,remoteId:item.id,modern:true,close(){}};
  reserve(c);
  try{attachRemote(peer.connect(item.id,{reliable:true}),c)}catch{drop(c,"Connection failed. Try again.")}
}
function openContact(pub="",name="",imported=false){
  $("contact-key").value=pub;$("contact-name").value=name;$("contact-error").textContent="";
  $("contact-dialog-title").textContent=imported?"Name contact":"Add contact";
  $("contact-key-fields").hidden=imported;
  $("contact-key").readOnly=imported;
  $("contact-import-note").hidden=!imported;
  $("save-contact").textContent=imported?"Save name":"Save contact";
  $("cancel-contact").textContent=imported?"Later":"Cancel";
  if(!$("contact-dialog").open)$("contact-dialog").showModal();
  if(imported)$("contact-name").focus();
}
// Import only after explicit consent; saving never opens a chat connection.
async function validateContact(value){
  const pub=GI.parse(value),id=await GI.idFor(pub);
  const own=identity?.pub||await GI.storedPublicKey().catch(()=>null);
  if(own===pub)throw Error("This is your own public identity.");
  return {pub,id};
}
async function showImportOffer(value){
  const item=await validateContact(value);
  pendingImport=item;
  const existing=loadContacts().find(c=>c.pub===item.pub);
  $("import-id").textContent=(existing?existing.name+" / ":"")+"Public ID: "+item.id.slice(4,20);
  $("import-status").textContent="Save this identity locally, or copy its public code.";
  if(!$("import-dialog").open)$("import-dialog").showModal();
}
async function saveAndName(value){
  const {pub,id}=await validateContact(value);
  contacts=loadContacts();
  const existing=contacts.find(c=>c.pub===pub);
  if(!existing){
    if(contacts.length>=200)throw Error("Contact limit reached.");
    saveContacts([...contacts,{pub,id,name:"Unnamed "+id.slice(4,12)}]);
  }else renderContacts();
  $("contact-details").open=true;
  if($("import-dialog").open)$("import-dialog").close();
  openContact(pub,existing?.name||"",true);
}
// Match the temporary-code selection/execCommand fallback on local Android files.
function legacyCopy(value,button){
  const host=button?.closest("dialog[open]")||document.querySelector("dialog[open]")||document.body;
  const selection=getSelection(),saved=[];
  if(selection)for(let i=0;i<selection.rangeCount;i++)saved.push(selection.getRangeAt(i).cloneRange());
  const span=document.createElement("span");
  span.textContent=value;span.style.cssText="position:fixed;inset:0 auto auto 0;opacity:0;pointer-events:none;white-space:pre;user-select:text;-webkit-user-select:text;max-width:none;z-index:100";
  host.append(span);
  let copied=false;
  try{
    const r=document.createRange();r.selectNodeContents(span);
    selection.removeAllRanges();selection.addRange(r);copied=document.execCommand("copy")===true;
  }catch{}
  finally{
    selection?.removeAllRanges();span.remove();
    for(const r of saved)try{selection.addRange(r)}catch{}
  }
  if(copied)return true;
  // Some mobile browsers only copy a selected editable control.
  const prev=document.activeElement,field=document.createElement("textarea");
  field.value=value;field.readOnly=true;field.style.cssText="position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px;pointer-events:none";
  host.append(field);
  try{field.focus({preventScroll:true});field.select();field.setSelectionRange(0,value.length);copied=document.execCommand("copy")===true}catch{}
  finally{field.remove();try{prev?.focus({preventScroll:true})}catch{}}
  return copied;
}
const copyTimers=new WeakMap();
function copyConfirmed(button,message){
  notice(message);
  if(!button)return;
  const label=button.querySelector("span")||button;
  if(!copyTimers.has(button))button.dataset.copyLabel=label.textContent;
  clearTimeout(copyTimers.get(button));button.dataset.copied="true";label.textContent="Copied";
  copyTimers.set(button,setTimeout(()=>{label.textContent=button.dataset.copyLabel;delete button.dataset.copied;delete button.dataset.copyLabel;copyTimers.delete(button)},1600));
}
async function copyPublicCode(value,message="Public code copied.",button=null){
  if(!value)return false;
  try{
    if(navigator.clipboard?.writeText){
      await navigator.clipboard.writeText(value);copyConfirmed(button,message);return true;
    }
  }catch{}
  if(legacyCopy(value,button)){copyConfirmed(button,message);return true}
  // Never report success if clipboard access failed. Offer a selectable value.
  const field=$("manual-copy-value");
  field.value=value;
  $("manual-copy-dialog").showModal();
  field.focus();field.select();
  $("manual-copy-status").textContent="Clipboard unavailable. Select and copy the complete value manually.";
  return false;
}
$("manual-copy-retry").onclick=()=>{
  const field=$("manual-copy-value");
  if(legacyCopy(field.value,$("manual-copy-retry"))){
    $("manual-copy-status").textContent="Copied.";
    copyConfirmed($("manual-copy-retry"),"Public code copied.");
  }else{field.focus();field.select();$("manual-copy-status").textContent="Select and copy the value manually."}
};
async function consumeContactLink(){
  const hash=location.hash;
  if(!hash.startsWith("#contact="))return;
  try{await showImportOffer(hash)}
  catch(e){notice(e.message||"Invalid contact QR.")}
  finally{if(location.hash===hash)try{history.replaceState(null,"",location.href.split("#")[0])}catch{}}
}
async function startIdentityUI(){
  GLPresence.onChange((id,state)=>{for(const el of document.querySelectorAll("[data-presence-id]"))if(el.dataset.presenceId===id)paintPresence(el,state)});
  $("contact-details").addEventListener("toggle",()=>GLPresence.setExpanded($("contact-details").open));
  $("import-save").onclick=async()=>{if(!pendingImport)return;const item=pendingImport;$("import-save").disabled=true;try{await saveAndName(item.pub)}catch(e){$("import-status").textContent=e.message||"Could not save contact."}finally{$("import-save").disabled=false}};
  $("import-copy").onclick=e=>{if(pendingImport)copyPublicCode(pendingImport.pub,"Public code copied.",e.currentTarget)};
  $("import-cancel").onclick=()=>$("import-dialog").close();
  $("request-save").onclick=async()=>{const c=conn;if(!c?.verified||!c.incoming)return;$("request-save").disabled=true;try{await saveAndName(c.remoteHello.pub)}catch(e){notice(e.message||"Could not save contact.")}finally{$("request-save").disabled=false}};
  if(!/^https?:$/.test(location.protocol))$("qr-intro").textContent="Scan to visit the hosted GHOSTLINK. Until this version is published there, copy the public code and paste it in Add Contact.";
  contacts=loadContacts();renderContacts();
  $("temporary-mode").onclick=()=>chooseMode("temporary");
  $("permanent-mode").onclick=()=>chooseMode("permanent");
  $("add-contact").onclick=()=>openContact();
  $("cancel-contact").onclick=()=>$("contact-dialog").close();
  $("contact-form").onsubmit=async e=>{
    e.preventDefault();
    $("save-contact").disabled=true;
    try{
      const {pub,id}=await validateContact($("contact-key").value), name=$("contact-name").value.trim();
      contacts=loadContacts();
      if(!name)throw Error("Enter a contact name.");
      if(identity?.pub===pub)throw Error("This is your own public identity.");
      if(contacts.length>=200&&!contacts.some(c=>c.pub===pub))throw Error("Contact limit reached.");
      saveContacts([...contacts.filter(c=>c.pub!==pub),{pub,id,name}]);
      $("contact-dialog").close();notice("Contact saved in this browser.");
    }catch(e){$("contact-error").textContent=e.message||"Could not save contact."}
    finally{$("save-contact").disabled=false}
  };
  $("my-qr").onclick=()=>{
    if(!identity)return;
    const qr=new GLQR.QRCode(-1,GLQR.level);qr.addData(GI.contactURL(identity.pub));qr.make();
    const n=qr.getModuleCount(), scale=6, canvas=$("identity-qr");canvas.width=canvas.height=(n+8)*scale;
    const g=canvas.getContext("2d");g.fillStyle="#fff";g.fillRect(0,0,canvas.width,canvas.height);g.fillStyle="#000";
    for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(qr.isDark(y,x))g.fillRect((x+4)*scale,(y+4)*scale,scale,scale);
    $("identity-fingerprint").textContent="Public ID: "+identity.id.slice(4);
    $("identity-dialog").showModal();
  };
  $("copy-identity").onclick=e=>{if(identity)copyPublicCode(GI.contactURL(identity.pub),"Contact link copied.",e.currentTarget)};
  $("copy-code").onclick=$("copy-permanent").onclick=e=>{if(identity)copyPublicCode(identity.pub,"Public code copied.",e.currentTarget)};
  const mobile=matchMedia("(max-width:780px), (orientation:portrait), (max-width:960px) and (max-height:450px) and (pointer:coarse)");
  function reposition(){
    if(mobile.matches)$("main").insertBefore($("transfer"),$("notice"));else $("tele").append($("transfer"));
    $("contact-details").open=!mobile.matches;
    $("network-details").open=!mobile.matches;
  }
  mobile.addEventListener("change",reposition);reposition();GLPresence.setExpanded($("contact-details").open);
  window.addEventListener("hashchange",consumeContactLink);
  window.addEventListener("storage",e=>{if(e.key===CONTACT_KEY){contacts=loadContacts();renderContacts()}});
  let saved;try{saved=localStorage.getItem(MODE_KEY)}catch{}
  if(saved!=="permanent"||!await chooseMode("permanent"))boot();
  consumeContactLink();
}
startIdentityUI();
