const terminalFiles=GLFiles.create({send:(c,d)=>c.send(d),change:renderTransfer,notify:notice});
const prettySize=n=>n>=1e6?(n/1e6).toFixed(1)+" MB":n>=1000?(n/1000).toFixed(1)+" KB":n+" B";
function renderTransfer(v){
  const s=v.state;GN.transfer(s);
  const busy=!!s&&["offered","incoming","sending","receiving"].includes(s.phase);
  $("attach").disabled=!v.available;
  const restricted=v.budget?.restricted,remaining=v.budget?.remaining||0;
  $("transfer-limit").textContent=restricted?"20 MB/session":"200 MB max";
  $("relay-budget").hidden=!restricted;
  $("relay-budget").textContent=restricted?prettySize(remaining)+" of 20 MB left"+(v.budget.route==="unknown"?" (checking route)":""):"";
  $("attach").setAttribute("aria-label",restricted?"Attach file, "+prettySize(remaining)+" relay session budget remaining":"Attach file, maximum 200 MB");
  $("attach").title=v.available?"Attach file ("+prettySize(v.max)+" max)":restricted&&remaining===0?"Relay session file budget reached":v.connected?(v.supported?"Finish the current file transfer":"Peer does not support file sharing"):"Connect to a peer to share files";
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
$("file-input").onchange=async e=>{const f=e.target.files?.[0],c=conn;e.target.value="";if(!f||!c)return;await refreshFileRoute(c);if(conn===c)terminalFiles.offer(f)};
$("file-accept").onclick=async()=>{const c=conn;if(!c)return;await refreshFileRoute(c);if(conn===c)terminalFiles.accept()};
$("file-decline").onclick=()=>terminalFiles.decline();
$("file-cancel").onclick=()=>terminalFiles.cancel();
$("file-dismiss").onclick=()=>terminalFiles.dismiss();
$("file-download").onclick=()=>{
  const s=terminalFiles.view().state;if(!s?.blob)return;
  const a=document.createElement("a"),url=URL.createObjectURL(s.blob);
  a.href=url;a.download=s.name;a.rel="noopener";document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
};
function add(text,kind="sys") {
  const log=$("log"), p=document.createElement("p"), head=document.createElement("small"), body=document.createElement("span");
  p.className="msg "+kind;
  head.textContent = "["+stamp()+"] "+({in:senderName(),out:"LOCAL",sys:"SYSTEM"})[kind];
  body.textContent=text;
  p.append(head,body);log.append(p);
  if(log.childElementCount>400)log.firstChild.remove();
  log.scrollTop=log.scrollHeight;
}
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
  try{conn.send(text)}catch{return lost(conn,"Link closed. Message not sent.")}
  add(text,"out");$("tx").textContent=++tx;t.value="";mirror();
}
$("send").onclick=()=>{send();$("text").focus()};
$("text").onkeydown=e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing){e.preventDefault();send()}};
