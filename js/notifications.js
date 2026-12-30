// Local notifications only. Nothing is pushed to any notification server.
const GN=(()=>{
  const KEY="ghostlink.notifications.v1";let enabled=false,busy=false,active=new Map(),last=new Map(),transferEvents=new Set();
  try{enabled=localStorage.getItem(KEY)==="1"}catch{}
  const api=()=>typeof Notification!=="undefined"&&window.isSecureContext;
  function paint(){
    const button=$("notifications-toggle"), status=$("notifications-status");
    if(!button||!status)return;
    button.disabled=busy||!api()||Notification.permission==="denied";
    const on=api()&&Notification.permission==="granted"&&enabled;
    button.textContent=on?"Notifications: on":"Enable notifications";
    button.setAttribute("aria-pressed",String(on));
    status.textContent=!api()?"Notifications require a supported HTTPS browser.":Notification.permission==="denied"?"Blocked by browser. Change site permissions to enable.":on?"Alerts enabled while this terminal is open.":"Off. Alerts contain no message text or codes.";
  }
  async function toggle(){
    if(!api()||busy)return;
    if(enabled&&Notification.permission==="granted"){enabled=false;persist();clear();paint();return}
    busy=true;paint();
    try{enabled=(await Notification.requestPermission())==="granted";persist()}
    catch{enabled=false;persist()}
    finally{busy=false;paint()}
  }
  function persist(){try{localStorage.setItem(KEY,enabled?"1":"0")}catch{}}
  function clear(){
    for(const n of active.values())try{n.close()}catch{}active.clear();
    navigator.serviceWorker?.getRegistration().then(r=>r?.getNotifications()).then(ns=>ns?.filter(n=>n.tag.startsWith("ghostlink-")).forEach(n=>n.close())).catch(()=>{});
  }
  async function alert(kind){
    if(!enabled||!api()||Notification.permission!=="granted"||(!document.hidden&&document.hasFocus()))return;
    const now=Date.now();
    if(kind==="message"&&now-(last.get(kind)||0)<1500)return;last.set(kind,now);
    const body={message:"New message received.",request:"Incoming connection request. Open GHOSTLINK to review.",file:"Incoming file offer. Open GHOSTLINK to review.",received:"File received. Open GHOSTLINK to download.",delivered:"File transfer completed.",reconnected:"Peer reconnected."}[kind];
    if(!body)return;
    const options={body,tag:"ghostlink-"+kind,icon:new URL("./assets/icons/icon-192.png",location.href).href,renotify:false};
    try{
      const registration=await navigator.serviceWorker?.getRegistration();
      if(!enabled||Notification.permission!=="granted"||(!document.hidden&&document.hasFocus()))return;
      if(registration?.active){await registration.showNotification("GHOSTLINK",options);return}
      const n=new Notification("GHOSTLINK",options);active.get(kind)?.close();active.set(kind,n);
      n.onclick=()=>{window.focus();n.close()};
    }catch{} // Some mobile browsers require an activated service worker.
  }
  // A transfer view is emitted on every progress/route update. Notify only
  // once per validated offer or completed transfer, not on every re-render.
  function transfer(s){
    if(!s?.id)return;
    const kind=s.phase==="incoming"?"file":s.phase==="complete"?(s.direction==="in"?"received":"delivered"):null;
    if(!kind)return;
    const key=s.id+"|"+kind;
    if(transferEvents.has(key))return;
    transferEvents.add(key);
    if(transferEvents.size>128)transferEvents.delete(transferEvents.values().next().value);
    return alert(kind);
  }
  function init(){
    $("notifications-toggle").onclick=toggle;paint();
    window.addEventListener("focus",()=>{paint();clear()});
    document.addEventListener("visibilitychange",()=>{if(!document.hidden){paint();clear()}});
  }
  return {init,alert,transfer,clear,refresh:paint};
})();
