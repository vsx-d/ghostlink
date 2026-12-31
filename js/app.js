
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
function notice(s) {
  clearTimeout(alertTimer);
  $("notice").hidden = !s;
  $("notice").textContent = s;
  alertTimer = setTimeout(() => $("notice").hidden=true,5500);
}
function ui(){
  const online=peer?.open && !peer.disconnected;
  const busy=busyLink();
  $("me").textContent=short;
  $("temporary-mode").disabled=$("permanent-mode").disabled=busy||modeChanging;
  $("temporary-mode").setAttribute("aria-pressed",mode==="temporary");$("permanent-mode").setAttribute("aria-pressed",mode==="permanent");
  $("temporary-fields").hidden=$("remote-fields").hidden=mode==="permanent";$("permanent-fields").hidden=mode!=="permanent";
  $("identity-label").textContent=identity?identity.id.slice(4,12)+".....":"Loading";$("my-qr").disabled=$("copy-permanent").disabled=!identity;
  for(const b of document.querySelectorAll(".contact-connect"))b.disabled=busy||modeChanging;
  $("go").hidden=busy;$("stop").hidden=!busy;
  $("stop").textContent=busy&&!linked()?"Cancel":"Disconnect";
  $("code").disabled=busy;
  $("code").hidden=$("remote-label").hidden=mode==="temporary"&&linked();
  $("remote-fields").dataset.linked=String(mode==="temporary"&&linked());
  $("permanent-stop").hidden=mode!=="permanent"||!busy;$("permanent-stop").textContent=busy&&!linked()?"Cancel":"Disconnect";
  const state=linked()?"Linked":recovery?"Reconnecting":conn?"Linking":"Standby";
  const status=$("status"),phase=state.toLowerCase();
  if(status.dataset.state!==phase){status.textContent=state;status.dataset.state=phase}
  $("status").dataset.recovering=String(!!recovery&&!linked());
  document.body.classList.toggle("live",linked());
  $("ice").textContent=linked()?"Active":recovery?"Reconnecting":conn?"Linking":"Idle";
  $("srv").classList.toggle("online",!!online);
  $("retry").hidden=online||$("srv").textContent==="Starting";
  GLPresence.setContext({online:!!online,identity:mode==="permanent"?identity:null,session:presenceSession,connectedId:linked()&&conn.auth?conn.remoteId:null});
}
