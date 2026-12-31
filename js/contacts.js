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
  if(busyLink()||modeChanging)return false;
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
  if(busyLink()||modeChanging)return;
  if(!await chooseMode("permanent"))return;
  if(item.pub===identity.pub)return notice("This is your own identity.");
  // Wait for registration on the signaling server before dialing.
  const p=peer;
  if(!p?.open){
    notice("Registering permanent identity. Please wait...");
    await new Promise(resolve=>{let t=setTimeout(resolve,8500);p?.once("open",()=>{clearTimeout(t);resolve()})});
  }
  if(busyLink()||mode!=="permanent"||peer!==p)return;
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
  const contactDetails=$("contact-details");
  let contactCheckRequested=false;
  contactDetails.querySelector("summary").addEventListener("click",()=>{
    contactCheckRequested=!contactDetails.open;
  });
  contactDetails.addEventListener("toggle",()=>{
    if(!contactDetails.open)contactCheckRequested=false;
    GLPresence.setExpanded(contactDetails.open&&contactCheckRequested);
  });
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
    // Preserve the existing desktop layout, but do not sweep the contact
    // list on startup or after a viewport change.
    contactCheckRequested=false;GLPresence.setExpanded(false);
    contactDetails.open=!mobile.matches;
    $("network-details").open=!mobile.matches;
  }
  mobile.addEventListener("change",reposition);reposition();
  window.addEventListener("hashchange",consumeContactLink);
  window.addEventListener("storage",e=>{if(e.key===CONTACT_KEY){contacts=loadContacts();renderContacts()}});
  let saved;try{saved=localStorage.getItem(MODE_KEY)}catch{}
  if(saved!=="permanent"||!await chooseMode("permanent"))boot();
  consumeContactLink();
}
