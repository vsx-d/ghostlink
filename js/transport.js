// A second SCTP data channel on the existing, already-authenticated WebRTC PC.
// Both sides negotiate the same fixed ID only after agreeing to file protocol v2.
(function(root){
 const HEADER=20,MAX_FRAME=65536,HIGH=1024*1024,LOW=256*1024;
 function supported(c){return !!(c?.local&&c.id&&typeof BroadcastChannel==="function"||c?.pc?.createDataChannel)}
 function create(c,{open,message,closed}){
  let dc,disposed=false,channel,api;
  const fail=()=>{if(!disposed)closed()};
  if(c.local){
   channel=new BroadcastChannel("ghostlink-files-v2-"+c.id);
   channel.onmessage=e=>{if(!disposed)message(e.data)};
   api={max:MAX_FRAME-HEADER,buffered:()=>0,send:d=>channel.postMessage(d),close(){disposed=true;channel.close()},wake:()=>{}};
   queueMicrotask(()=>{if(!disposed)open(api)});return api;
  }
  // Negotiated channels do not trigger PeerJS's incoming-connection handler.
  dc=c.pc.createDataChannel("ghostlink-files-v2",{negotiated:true,id:6,ordered:true});
  dc.binaryType="arraybuffer";dc.bufferedAmountLowThreshold=LOW;
  const size=()=>{const m=c.pc.sctp?.maxMessageSize;return Math.max(0,Math.min(MAX_FRAME,m>0?m:MAX_FRAME)-HEADER)};
  api={get max(){return size()},buffered:()=>dc.bufferedAmount,send:d=>{if(dc.readyState!=="open")throw Error("File channel closed");dc.send(d)},
   close(){disposed=true;try{dc.close()}catch{}},wake:fn=>{dc.onbufferedamountlow=fn}};
  dc.onopen=()=>{if(!disposed)open(api)};dc.onmessage=e=>{if(!disposed)message(e.data)};
  dc.onclose=dc.onerror=fail;
  if(dc.readyState==="open")queueMicrotask(()=>{if(!disposed)open(api)});
  return api;
 }
 root.GLTransport={supported,create,HEADER,MAX_FRAME,HIGH,LOW};
})(typeof window==="object"?window:globalThis);
