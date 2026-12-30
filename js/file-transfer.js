// Select the new dedicated binary channel only when both peers support it.
// Old GHOSTLINK builds retain the original base64 protocol.
window.GLFiles=(()=>{
 function create({send,change=()=>{},notify=()=>{}}){
  let c=null,t=null,budget=null,mode="waiting",remoteReady=null,localReady=false,timeout=null,remoteMax=200_000_000,pendingFrame=null;
  const accounting={remaining:()=>budget?.remaining()??GLRelay.DIRECT_FILE_MAX,reserve:(id,size)=>budget?budget.reserve(id,size):false,overBudget:()=>!!budget?.overBudget()};
  const legacy=GLFilesLegacy.create({accounting,send:(owner,d)=>send(owner,d.gl==="file-cap"&&GLTransport.supported(owner)?{...d,binary:2}:d),change:()=>{if(mode==="legacy")emit()},notify});
  const binary=GLFileBinary.create({accounting,change:()=>{if(mode==="binary")emit()},notify});
  function view(){
   const v=mode==="binary"?binary.view():legacy.view();
   return {...v,available:mode!=="waiting"&&v.available,protocol:mode==="waiting"?"negotiating":mode,budget:budget?.view()??null};
  }
  function emit(){change(view())}
  function wire(d){if(c)try{send(c,d)}catch{}}
  function fallback(tell=true){
   if(!c||mode==="legacy")return;
   if(tell)wire({gl:"file2-fallback"});
   clearTimeout(timeout);mode="legacy";binary.disconnect();t?.close();t=null;emit();
  }
  function activate(){
   if(mode!=="waiting"||!localReady||!remoteReady)return;
   clearTimeout(timeout);mode="binary";binary.enable(remoteReady.max,remoteReady.chunk);if(pendingFrame){binary.message(pendingFrame);pendingFrame=null}emit();
  }
  function start(){
   if(t||mode!=="waiting")return;
   try{
    t=GLTransport.create(c,{open:channel=>{
     if(!c||mode!=="waiting")return;
     if(channel.max<1024)return fallback();
     binary.connect(channel,remoteMax,channel.max);localReady=true;wire({gl:"file2-ready",max:200_000_000,chunk:channel.max});activate();
    },message:d=>{if(mode==="binary")binary.message(d);else if(mode==="waiting"&&typeof d==="string"&&d.length<=1024&&!pendingFrame)pendingFrame=d},closed:()=>{if(mode==="waiting")fallback();else if(mode==="binary"){binary.disconnect();emit()}}});
   }catch{fallback()}
  }
  function connect(owner){
   disconnect();c=owner;budget=c.fileBudget||(c.fileBudget=GLRelay.budget(c.local));budget.setRoute(c.local?"local":"unknown");mode="waiting";remoteReady=null;localReady=false;remoteMax=200_000_000;pendingFrame=null;
   timeout=setTimeout(()=>fallback(),10000);legacy.connect(owner);emit();
  }
  function disconnect(){
   clearTimeout(timeout);c=null;budget=null;legacy.disconnect();binary.disconnect();t?.close();t=null;emit();
  }
  function message(owner,d){
   if(owner!==c||typeof d?.gl!=="string")return false;
   if(d.gl==="file-cap"){
    legacy.message(owner,d);
    if(mode==="waiting"){if(d.v===1&&d.binary===2&&GLTransport.supported(c)){remoteMax=Number.isSafeInteger(d.max)?Math.max(1,Math.min(200_000_000,d.max)):200_000_000;start()}else fallback(false)}
    return true;
   }
   if(d.gl==="file2-ready"){
    if(mode==="waiting"&&Number.isSafeInteger(d.max)&&d.max>0&&Number.isSafeInteger(d.chunk)&&d.chunk>=1024&&d.chunk<=65516){remoteReady=d;activate()}
    return true;
   }
   if(d.gl==="file2-fallback"){if(mode==="waiting")fallback(false);return true}
   if(d.gl.startsWith("file-")){if(mode==="waiting")fallback(false);if(mode==="legacy")legacy.message(owner,d);return true}
   return false;
  }
  const route=(name,...args)=>{if(mode==="binary")return binary[name](...args);if(mode==="legacy")return legacy[name](...args)};
  function setRoute(owner,route){if(owner!==c||!budget)return;budget.setRoute(route);legacy.enforceLimit();binary.enforceLimit();emit()}
  return {connect,disconnect,message,view,setRoute,offer:f=>route("offer",f),accept:()=>route("accept"),decline:()=>route("decline"),cancel:()=>route("cancel"),dismiss:()=>route("dismiss")};
 }
 return {create};
})();
