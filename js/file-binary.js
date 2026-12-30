// Reliable ordered file channel v2: 20-byte frame headers, raw byte payloads,
// bounded in-flight bytes, cumulative ACKs and throttled progress.
(function(root){
"use strict";
const LIMIT=200_000_000,HEADER=20,CHUNK=65536-HEADER,MIN_WINDOW=512*1024,MAX_WINDOW=4*1024*1024;
const HIGH=1024*1024,TIMEOUT=45000;
const idOk=x=>typeof x==="string"&&/^[a-f0-9]{32}$/.test(x);
const idBytes=x=>Uint8Array.from(x.match(/../g),h=>parseInt(h,16));
const newId=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("");
const safeName=s=>typeof s==="string"?s.replace(/[\\/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,"_").trim().slice(0,180)||"file":"file";
function create({change=()=>{},notify=()=>{},now=()=>Date.now(),accounting=null}={}){
 let transport=null,peerLimit=LIMIT,chunk=CHUNK,enabled=false,active=null,result=null,timer=null,uiTimer=null,lastUI=0;
 const availableBytes=()=>accounting?.remaining()??LIMIT;
 const maxFile=()=>Math.min(peerLimit,availableBytes());
 const reserve=s=>!accounting||accounting.reserve(s.id,s.size);
 function view(){
  const s=active||result,elapsed=s?.started?Math.max(.25,(now()-s.started)/1000):0;
  return {available:enabled&&!!transport&&!active&&!result?.blob&&availableBytes()>0,connected:!!transport,supported:true,max:maxFile(),protocol:"binary",
   state:s?{id:s.id,name:s.name,size:s.size,bytes:s.bytes,phase:s.phase,direction:s.direction,
   rate:elapsed?s.bytes/elapsed:0,blob:s.blob||null,reason:s.reason||""}:null};
 }
 function emit(force=true){
  if(force||now()-lastUI>=125){clearTimeout(uiTimer);uiTimer=null;lastUI=now();change(view())}
  else if(!uiTimer)uiTimer=setTimeout(()=>{uiTimer=null;emit()},125);
 }
 function ctrl(obj){transport.send(JSON.stringify(obj))}
 function safe(obj){try{ctrl(obj);return true}catch{return false}}
 function clear(s){clearTimeout(timer);clearTimeout(s?.ackTimer);clearTimeout(s?.pumpTimer)}
 function finish(s,phase,reason="",blob=null){
  if(active!==s)return;clear(s);active=null;
  result={id:s.id,name:s.name,size:s.size,bytes:s.bytes,phase,direction:s.direction,started:s.started,reason,blob};
  s.file=null;s.chunks=null;emit();
 }
 function touch(s){clearTimeout(timer);timer=setTimeout(()=>{if(active===s){safe({t:"cancel",id:s.id});finish(s,"failed","Transfer timed out.")}},TIMEOUT)}
 function connect(t,max=LIMIT,maxChunk=CHUNK){disconnect();transport=t;peerLimit=Math.min(LIMIT,max);chunk=Math.min(CHUNK,maxChunk,t.max);t.wake?.(()=>{if(active?.phase==="sending")pump(active)});emit()}
 function enable(max,otherChunk){peerLimit=Math.min(peerLimit,max);chunk=Math.min(chunk,otherChunk);enabled=chunk>=1024;emit()}
 function disconnect(){if(active)finish(active,"failed","Connection closed.");transport=null;enabled=false;clearTimeout(uiTimer);emit()}
 function dismiss(){if(!active){result=null;emit()}}
 function abort(s,reason="Transfer cancelled."){safe({t:"cancel",id:s.id});finish(s,"cancelled",reason)}
 function cancel(){if(active)abort(active)}
 function decline(){const s=active;if(s?.phase==="incoming"){safe({t:"decline",id:s.id});finish(s,"declined","File declined.")}}
 function accept(){
  const s=active;if(s?.phase!=="incoming")return;
  if(!reserve(s)){safe({t:"decline",id:s.id});return finish(s,"declined","Relay session file budget reached.")}
  s.phase="receiving";s.started=now();s.chunks=[];s.next=0;s.acked=0;touch(s);emit();
  if(!safe({t:"accept",id:s.id}))return finish(s,"failed","Connection closed.");
  if(!s.size)complete(s);
 }
 function offer(file){
  if(availableBytes()===0)return notify("Relay session file budget reached.");
  if(!view().available)return notify("File sharing is unavailable or busy.");
  if(!file||!Number.isSafeInteger(file.size)||file.size<0||file.size>maxFile())return notify("Maximum file size: "+(maxFile()/1e6).toFixed(maxFile()%1e6?2:0)+" MB.");
  const s=active={id:newId(),name:safeName(file.name),size:file.size,bytes:0,sent:0,next:0,acked:0,chunk,file,phase:"offered",direction:"out",window:MIN_WINDOW,started:0};
  s.key=idBytes(s.id);result=null;touch(s);emit();
  if(!safe({t:"offer",id:s.id,name:s.name,size:s.size,chunk:s.chunk}))finish(s,"failed","Connection closed.");
 }
 function schedule(s){if(active===s&&!s.pumpTimer)s.pumpTimer=setTimeout(()=>{s.pumpTimer=null;pump(s)},12)}
 async function pump(s){
  if(s.pumping||active!==s||s.phase!=="sending")return;s.pumping=true;
  try{
   while(active===s&&s.sent<s.size&&s.sent-s.bytes<s.window&&transport.buffered()<HIGH){
    const seq=s.next, start=s.sent,end=Math.min(start+s.chunk,s.size);
    const data=await s.file.slice(start,end).arrayBuffer();
    if(active!==s)return;
    const frame=new Uint8Array(HEADER+data.byteLength);frame.set(s.key);new DataView(frame.buffer).setUint32(16,seq);frame.set(new Uint8Array(data),HEADER);
    s.next++;s.sent=end;transport.send(frame.buffer);
   }
  }catch{if(active===s){safe({t:"cancel",id:s.id});finish(s,"failed","Could not read or send file.")}}
  finally{s.pumping=false;if(active===s&&s.sent<s.size&&s.sent-s.bytes<s.window)schedule(s)}
 }
 function ack(s){
  clearTimeout(s.ackTimer);s.ackTimer=null;
  if(active!==s||s.phase!=="receiving")return;
  s.acked=s.next;
  if(!safe({t:"ack",id:s.id,next:s.next,bytes:s.bytes}))finish(s,"failed","Connection closed.");
 }
 function complete(s){
  let blob;try{blob=new Blob(s.chunks,{type:"application/octet-stream"})}catch{safe({t:"cancel",id:s.id});return finish(s,"failed","Not enough browser memory.")}
  if(blob.size!==s.size)return abort(s,"File size mismatch.");
  if(!safe({t:"done",id:s.id,size:s.size}))return finish(s,"failed","Connection closed before confirmation.");
  finish(s,"complete","File received.",blob);
 }
 function receiveFrame(frame){
  const s=active;if(s?.phase!=="receiving")return;
  if(frame.byteLength<HEADER||frame.byteLength>HEADER+s.chunk)return abort(s,"Invalid file frame.");
  const b=new Uint8Array(frame),seq=new DataView(frame).getUint32(16);
  if(seq!==s.next||s.key.some((n,i)=>b[i]!==n)||b.length-HEADER!==Math.min(s.chunk,s.size-s.bytes))return abort(s,"Invalid file frame.");
  s.chunks.push(b.subarray(HEADER));s.bytes+=b.length-HEADER;s.next++;touch(s);emit(false);
  if(s.bytes===s.size){ack(s);if(active===s)complete(s)}
  else if(s.next-s.acked>=8)ack(s);
  else if(!s.ackTimer)s.ackTimer=setTimeout(()=>ack(s),60);
 }
 function message(d){
  if(!transport)return;
  if(d instanceof ArrayBuffer){receiveFrame(d);return}
  if(typeof d!=="string"||d.length>1024)return;
  try{d=JSON.parse(d)}catch{return}
  if(!idOk(d?.id))return;
  if(d.t==="offer"){
   if(!enabled||active||result?.blob||!Number.isSafeInteger(d.size)||d.size<0||d.size>availableBytes()||availableBytes()===0||!Number.isSafeInteger(d.chunk)||d.chunk<1024||d.chunk>chunk||typeof d.name!=="string"||d.name.length>180){safe({t:"decline",id:d.id});return}
   result=null;active={id:d.id,key:idBytes(d.id),name:safeName(d.name),size:d.size,chunk:d.chunk,bytes:0,phase:"incoming",direction:"in",started:0};touch(active);emit();return;
  }
  const s=active;if(s?.id!==d.id)return;
  if(d.t==="cancel")finish(s,"cancelled","Peer cancelled transfer.");
  else if(d.t==="decline"&&s.phase==="offered")finish(s,"declined","Peer declined file.");
  else if(d.t==="accept"&&s.phase==="offered"){if(!reserve(s)){safe({t:"cancel",id:s.id});return finish(s,"cancelled","Relay session file budget reached.")}s.phase="sending";s.started=now();touch(s);emit();pump(s)}
  else if(d.t==="ack"&&s.phase==="sending"){
   if(!Number.isSafeInteger(d.next)||d.next<=s.acked||d.next>s.next||d.bytes!==Math.min(d.next*s.chunk,s.size)||d.bytes>s.sent)return;
   s.acked=d.next;s.bytes=d.bytes;
   // Grow the window while ACKs arrive, bounded by 4 MiB and native backpressure.
   s.window=Math.min(MAX_WINDOW,s.window+128*1024);touch(s);emit(false);pump(s);
  }else if(d.t==="done"&&s.phase==="sending"&&d.size===s.size&&s.sent===s.size&&s.bytes===s.size)finish(s,"complete","File delivered.");
 }
 function enforceLimit(){
  const s=active;if(!s)return;
  if((["offered","incoming"].includes(s.phase)&&(s.size>availableBytes()||availableBytes()===0))||
   (["sending","receiving"].includes(s.phase)&&accounting?.overBudget()))abort(s,"Relay session file budget reached.");
 }
 return {connect,enable,disconnect,dismiss,cancel,decline,accept,offer,message,view,enforceLimit};
}
const api={create,LIMIT,CHUNK};if(typeof module==="object"&&module.exports)module.exports=api;else root.GLFileBinary=api;
})(typeof window==="object"?window:globalThis);
