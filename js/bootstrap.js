function view(credits) {
  if(credits)syncCounters();
  $("app").hidden = credits; $("credits").hidden = !credits;
  plot(); (credits ? $("back") : $("open")).focus();
}
$("open").onclick = () => view(true);
$("open").onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); view(true); } };
$("back").onclick = () => view(false);

$("help").onclick=()=>{GN.refresh();$("guide").showModal()};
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
