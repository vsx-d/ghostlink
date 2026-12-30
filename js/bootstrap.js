function view(credits) {
  if(credits)syncCounters();
  $("app").hidden = credits; $("credits").hidden = !credits;
  plot(); (credits ? $("back") : $("open")).focus();
}
$("open").onclick = () => view(true);
$("open").onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); view(true); } };
$("back").onclick = () => view(false);

// Mobile-only collapse state is independent of the active connection.
const connectionMobile=matchMedia("(max-width:780px), (orientation:portrait) and (pointer:coarse), (max-width:960px) and (max-height:450px) and (pointer:coarse)");
let connectionMinimized=false;
function syncConnectionPanel(){
  const minimized=connectionMobile.matches&&connectionMinimized;
  $("conn").dataset.collapsed=String(minimized);
  const toggle=$("connection-toggle"), label=minimized?"Expand connection":"Minimize connection";
  toggle.setAttribute("aria-expanded",String(!minimized));
  toggle.setAttribute("aria-label",label);toggle.title=label;
  if(minimized)$("conn").scrollTop=0;
}
$("connection-toggle").onclick=()=>{if(!connectionMobile.matches)return;connectionMinimized=!connectionMinimized;syncConnectionPanel()};
connectionMobile.addEventListener("change",syncConnectionPanel);
syncConnectionPanel();

$("help").onclick=()=>{GN.refresh();$("guide").showModal()};
function turnStatus(message=""){
  $("turn-status").textContent=message||(privateTurn?"Private TURN configured for this tab.":"Using default ICE servers.");
}
$("turn-setup").onclick=()=>{
  if(busyLink()||modeChanging)return notice("Disconnect before changing TURN settings.");
  $("guide").close();turnStatus();$("turn-dialog").showModal();
};
function clearTurnFields(){ $("turn-user").value="";$("turn-password").value=""; }
$("turn-dialog").addEventListener("close",clearTurnFields);
$("turn-close").onclick=()=>$("turn-dialog").close();
$("turn-form").onsubmit=e=>{
  e.preventDefault();if(busyLink()||modeChanging)return turnStatus("Disconnect before changing TURN settings.");
  const username=$("turn-user").value,credential=$("turn-password").value,region=$("turn-region").value;
  try{GLRelay.meteredServers(username,credential,region)}catch{return turnStatus("Enter valid TURN username and password.")}
  privateTurn={username,credential,region};clearTurnFields();$("turn-dialog").close();boot();notice("Private TURN enabled. Wait for Server Online.");
};
$("turn-clear").onclick=()=>{
  if(busyLink()||modeChanging)return turnStatus("Disconnect before changing TURN settings.");
  privateTurn=null;clearTurnFields();$("turn-dialog").close();boot();notice("Private TURN cleared.");
};
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("credits").hidden)view(false)});
if(window.visualViewport)visualViewport.onresize=()=>{
  if(visualViewport.scale!==1)return;const h=visualViewport.height;document.body.style.height=h+"px";
  document.body.classList.toggle("kb",h<500&&document.activeElement===$("text"));
  $("log").scrollTop=$("log").scrollHeight;
};
window.addEventListener("pagehide",()=>{shuttingDown=true;clearTimeout(signalRetryTimer);if(busyLink())intentionalStop("Link closed.");peer?.destroy();GLPresence.close()});
window.addEventListener("pageshow",e=>{if(e.persisted)location.reload()});
$("tid").textContent="TRM-"+(100+random(900));$("clock").textContent=stamp();
mirror();plot();ui();

GN.init();
startIdentityUI();
if(location.protocol==="https:"||location.hostname==="localhost"||location.hostname==="127.0.0.1"){navigator.serviceWorker?.register("./sw.js").catch(()=>{});}
