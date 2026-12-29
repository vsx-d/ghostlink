// GHOSTLINK file protocol. All payloads travel on the accepted chat channel.
// 10 KiB chunks encoded as base64 keep each wire message below 16 KiB.
(function(root){
"use strict";
const LIMIT=200_000_000, CHUNK=10*1024, WINDOW=32, TIMEOUT=45000;
const idOk=s=>typeof s==="string"&&/^[a-f0-9]{32}$/.test(s);
const safeName=s=>typeof s==="string"?s.replace(/[\\/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,"_").trim().slice(0,180)||"file":"file";
const encode=b=>{const a=new Uint8Array(b);return typeof a.toBase64==="function"?a.toBase64():btoa(String.fromCharCode(...a))};
const decode=s=>{if(typeof Uint8Array.fromBase64==="function")return Uint8Array.fromBase64(s);
 const raw=atob(s),a=new Uint8Array(raw.length);for(let i=0;i<a.length;i++)a[i]=raw.charCodeAt(i);return a};
const makeId=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,"0")).join("");
function create({send,change=()=>{},notify=()=>{},now=()=>Date.now(),accounting=null}){
 let connection=null,supported=false,peerLimit=50_000_000,active=null,result=null,clock=null;
 const availableBytes=()=>accounting?.remaining()??LIMIT;
 const maxFile=()=>Math.min(peerLimit,availableBytes());
 const reserve=s=>!accounting||accounting.reserve(s.id,s.size);
 function view(){
  const s=active||result;
  const elapsed=s?.started?Math.max(0.25,(now()-s.started)/1000):0;
  return {available:!!connection&&supported&&!active&&!result?.blob&&availableBytes()>0,connected:!!connection,supported,max:maxFile(),
    state:s?{id:s.id,name:s.name,size:s.size,bytes:s.bytes,phase:s.phase,direction:s.direction,
      rate:elapsed?s.bytes/elapsed:0,blob:s.blob||null,reason:s.reason||""}:null};
 }
 function emit(){change(view())}
 function wire(d){if(!connection)throw Error("Disconnected");send(connection,d)}
 function safeWire(d){try{wire(d);return true}catch{return false}}
 function touch(s){
  clearTimeout(clock);clock=setTimeout(()=>{if(active===s){safeWire({gl:"file-cancel",id:s.id});finish(s,"failed","Transfer timed out.")}},TIMEOUT);
 }
 function finish(s,phase,reason="",blob=null){
  if(active!==s)return;
  clearTimeout(clock);active=null;
  result={id:s.id,name:s.name,size:s.size,bytes:s.bytes,phase,direction:s.direction,started:s.started,reason,blob};
  s.file=null;s.chunks=null;s.inflight?.clear();emit();
 }
 function connect(c){
  disconnect();connection=c;supported=false;peerLimit=50_000_000;emit();safeWire({gl:"file-cap",v:1,max:LIMIT});
 }
 function disconnect(){
  if(active)finish(active,"failed","Connection closed.");
  connection=null;supported=false;emit();
 }
 function dismiss(){if(!active){result=null;emit()}}
 function cancel(){
  const s=active;if(!s)return;
  safeWire({gl:"file-cancel",id:s.id});finish(s,"cancelled","Transfer cancelled.");
 }
 function decline(){
  const s=active;if(s?.phase!=="incoming")return;
  safeWire({gl:"file-decline",id:s.id});finish(s,"declined","File declined.");
 }
 function accept(){
  const s=active;if(s?.phase!=="incoming")return;
  if(!reserve(s)){safeWire({gl:"file-decline",id:s.id});return finish(s,"declined","Relay session file budget reached.")}
  s.phase="receiving";s.started=now();s.chunks=new Array(s.total);touch(s);emit();
  if(!safeWire({gl:"file-accept",id:s.id}))return finish(s,"failed","Connection closed.");
  if(!s.total)completeReceive(s);
 }
 function offer(file){
  if(availableBytes()===0)return notify("Relay session file budget reached.");
  if(!connection||!supported||active||result?.blob)return notify("File sharing is unavailable or busy.");
  if(!file||!Number.isSafeInteger(file.size)||file.size<0||file.size>LIMIT)return notify("Maximum file size: 200 MB.");
  if(file.size>maxFile())return notify("This peer or remaining session budget accepts a maximum of "+(maxFile()/1e6).toFixed(maxFile()%1e6?2:0)+" MB.");
  const s=active={id:makeId(),name:safeName(file.name),size:file.size,bytes:0,total:Math.ceil(file.size/CHUNK),file,
    phase:"offered",direction:"out",inflight:new Map(),next:0,pumping:false,started:0};
  result=null;touch(s);emit();
  if(!safeWire({gl:"file-offer",id:s.id,name:s.name,size:s.size}))finish(s,"failed","Connection closed.");
 }
 async function pump(s){
  if(s.pumping||active!==s||s.phase!=="sending")return;
  s.pumping=true;
  try{
   while(active===s&&s.next<s.total&&s.inflight.size<WINDOW){
    const seq=s.next++, start=seq*CHUNK, end=Math.min(start+CHUNK,s.size);
    const b=await s.file.slice(start,end).arrayBuffer();
    if(active!==s)return;
    s.inflight.set(seq,b.byteLength);
    wire({gl:"file-chunk",id:s.id,seq,data:encode(b)});
   }
  }catch{if(active===s){safeWire({gl:"file-cancel",id:s.id});finish(s,"failed","Could not read or send file.")}}
  finally{s.pumping=false}
 }
 function completeReceive(s){
  if(active!==s)return;
  // Never interpret received data as executable content. Download is a user action.
  let blob;try{blob=new Blob(s.chunks,{type:"application/octet-stream"})}catch{safeWire({gl:"file-cancel",id:s.id});return finish(s,"failed","Not enough browser memory to finish this file.")}
  if(blob.size!==s.size){safeWire({gl:"file-cancel",id:s.id});return finish(s,"failed","File size mismatch.")}
  if(!safeWire({gl:"file-done",id:s.id,size:s.size}))return finish(s,"failed","Connection closed before confirmation.");
  finish(s,"complete","File received.",blob);
 }
 function message(c,d){
  if(c!==connection||typeof d?.gl!=="string"||!d.gl.startsWith("file-"))return false;
  if(d.gl==="file-cap"&&d.v===1){supported=true;peerLimit=Number.isSafeInteger(d.max)&&d.max>0?Math.min(LIMIT,d.max):50_000_000;emit();return true}
  if(!supported||!idOk(d.id))return true;
  if(d.gl==="file-offer"){
   if(active||result?.blob||!Number.isSafeInteger(d.size)||d.size<0||d.size>availableBytes()||availableBytes()===0||typeof d.name!=="string"||d.name.length>180){
    safeWire({gl:"file-decline",id:d.id});return true;
   }
   result=null;active={id:d.id,name:safeName(d.name),size:d.size,total:Math.ceil(d.size/CHUNK),bytes:0,
    direction:"in",phase:"incoming",started:0};touch(active);emit();return true;
  }
  const s=active;if(s?.id!==d.id)return true;
  if(d.gl==="file-cancel")finish(s,"cancelled","Peer cancelled transfer.");
  else if(d.gl==="file-decline"&&s.phase==="offered")finish(s,"declined","Peer declined file.");
  else if(d.gl==="file-accept"&&s.phase==="offered"){if(!reserve(s)){safeWire({gl:"file-cancel",id:s.id});return finish(s,"cancelled","Relay session file budget reached.")}s.phase="sending";s.started=now();touch(s);emit();pump(s)}
  else if(d.gl==="file-chunk"&&s.phase==="receiving"){
   const seq=d.seq;
   if(!Number.isSafeInteger(seq)||seq<0||seq>=s.total||typeof d.data!=="string"||d.data.length>4*Math.ceil(CHUNK/3)){
    cancel();return true;
   }
   const expected=Math.min(CHUNK,s.size-seq*CHUNK);
   if(d.data.length!==4*Math.ceil(expected/3)){cancel();return true}
   if(s.chunks[seq]){safeWire({gl:"file-ack",id:s.id,seq});return true}
   let b;try{b=decode(d.data)}catch{cancel();return true}
   if(b.byteLength!==expected){cancel();return true}
   s.chunks[seq]=b;s.bytes+=b.byteLength;touch(s);emit();
   if(!safeWire({gl:"file-ack",id:s.id,seq}))finish(s,"failed","Connection closed.");
   else if(s.bytes===s.size)completeReceive(s);
  }else if(d.gl==="file-ack"&&s.phase==="sending"){
   const n=s.inflight.get(d.seq);
   if(n!==undefined){s.inflight.delete(d.seq);s.bytes+=n;touch(s);emit();pump(s)}
  }else if(d.gl==="file-done"&&s.phase==="sending"&&d.size===s.size&&s.next===s.total&&s.bytes===s.size){
   s.bytes=s.size;finish(s,"complete","File delivered.");
  }
  return true;
 }
 function enforceLimit(){
  const s=active;if(!s)return;
  if((["offered","incoming"].includes(s.phase)&&(s.size>availableBytes()||availableBytes()===0))||
   (["sending","receiving"].includes(s.phase)&&accounting?.overBudget())){
   safeWire({gl:"file-cancel",id:s.id});finish(s,"cancelled","Relay session file budget reached.");
  }
 }
 return {connect,disconnect,offer,accept,decline,cancel,dismiss,message,view,enforceLimit};
}
const api={create,LIMIT,CHUNK,safeName};
if(typeof module==="object"&&module.exports)module.exports=api;else root.GLFilesLegacy=api;
})(typeof window==="object"?window:globalThis);
