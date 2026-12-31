// PeerJS-shaped transport boundary. Trystero/Nostr is preferred; PeerJS stays
// registered for older clients and is dialed only if discovery has not committed.
// Rendezvous rooms are per destination, not public chats. Application identity,
// request consent, file limits, and session recovery still live above this layer.
(function(root){
"use strict";
const APP="vsx-d/ghostlink/rendezvous-v1";
const ROUTE=/^(?:vchat-[a-z]{3,7}\d{2,4}|gl2-[a-f0-9]{64}|glp-(?:[a-f0-9]{64}|check-[a-f0-9]{32}))$/;
const SID=/^[a-f0-9]{32}$/;
const token=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("");
const safe=(fn)=>{try{return fn()}catch{}};
const discard=p=>Promise.resolve(p).catch(()=>{});
class Events {
  constructor(){this.events=new Map()}
  on(k,f){if(!this.events.has(k))this.events.set(k,new Set());this.events.get(k).add(f);return this}
  once(k,f){const listener=(...a)=>{this.events.get(k)?.delete(listener);f(...a)};return this.on(k,listener)}
  emit(k,...a){for(const f of [...(this.events.get(k)||[])])f(...a)}
}
class Link extends Events {
  constructor(owner,peer,label,transport){super();Object.assign(this,{owner,peer,label,transport,open:false,closed:false,peerConnection:null,pending:[]});owner.links.add(this)}
  start(pc){if(this.closed||this.open)return;this.peerConnection=pc;this.open=true;this.emit("open");for(const d of this.pending.splice(0))if(!this.closed)this.emit("data",d)}
  receive(d){if(this.closed)return;if(this.open)this.emit("data",d);else if(this.pending.length<16)this.pending.push(d);else this.finish(false,"error")}
  send(d){if(!this.open||this.closed)throw Error("Data channel closed");this.write(d)}
  ordered(send){let tail=Promise.resolve();this.write=d=>{tail=tail.then(()=>send(d));tail.catch(()=>this.finish(false,"error"))};return ()=>tail.catch(()=>{})}
  close(){this.finish(true)}
  finish(notify=false,reason="close"){
    if(this.closed)return;this.closed=true;this.open=false;this.owner.links.delete(this);
    safe(()=>this.cleanup?.(notify));this.emit(reason);
  }
}
class HybridPeer extends Events {
  constructor(id,options={},deps={}){
    super();this.id=id;this.options=options;this.links=new Set();this.open=false;this.disconnected=false;this.destroyed=false;
    this.api=deps.api||root.GLTrystero;this.Native=deps.Native||root.Peer;
    this.relayConfig=deps.relayConfig;this.primaryTimeout=deps.primaryTimeout;
    this.native=null;this.host=null;this.primaryReady=false;this.nativeReady=false;this.nativeRetry=null;this.nativeAttempts=0;
    if(!ROUTE.test(id))throw Error("Invalid signaling route");
    this.startNative();this.startHost();
    this.poll=setInterval(()=>this.status(),1000);
  }
  status(){
    if(this.destroyed)return;
    const sockets=safe(()=>Object.values(this.api.getRelaySockets()))||[];
    this.primaryReady=!!this.host?.ready&&sockets.some(socket=>socket.readyState===1);
    const was=this.open;this.open=this.primaryReady||this.nativeReady;this.disconnected=!this.open;
    if(this.open&&!was)this.emit("open",this.id);
    else if(!this.open&&was)this.emit("disconnected");
  }
  startNative(){
    if(!this.Native)return;
    try{
      const p=this.native=new this.Native(this.id,this.options);
      p.on("open",()=>{if(this.destroyed||this.native!==p)return;clearTimeout(this.nativeRetry);this.nativeRetry=null;this.nativeAttempts=0;this.nativeReady=true;this.status();for(const link of this.links)link.tryNative?.()});
      p.on("connection",raw=>{if(this.destroyed)return raw.close();raw.transport="peerjs";this.emit("connection",raw)});
      const offline=()=>{if(this.native!==p||this.destroyed)return;this.nativeReady=false;this.status();this.retryNative(p)};
      p.on("disconnected",offline);p.on("close",offline);
      p.on("error",e=>{
        if(this.native!==p||this.destroyed)return;
        if(e.type==="peer-unavailable"){
          const target=e.peer||String(e.message||"").match(/(?:vchat-[a-z]{3,7}\d{2,4}|gl2-[a-f0-9]{64}|glp-[a-f0-9]{64})/)?.[0];
          for(const l of [...this.links])if(l.transport==="peerjs"&&!l.open&&target===l.peer)l.finish(false,"error");
          return;
        }
        if(e.type==="unavailable-id"){this.nativeReady=false;this.status();if(this.id.startsWith("vchat-"))this.emit("error",e);return}
        if(!p.open)offline();
      });
    }catch{}
  }
  retryNative(p){
    if(this.destroyed||this.nativeRetry)return;
    this.nativeRetry=setTimeout(()=>{this.nativeRetry=null;if(this.destroyed||this.native!==p||p.open)return;
      if(p.destroyed){this.startNative();return}
      safe(()=>p.reconnect());if(!p.open)this.retryNative(p);
    },Math.min(1500*2**Math.min(this.nativeAttempts++,5),30000));
  }
  room(route){
    // Use an ephemeral Trystero identity; GHOSTLINK's stored key is the only
    // persistent identity used to authorize permanent contacts.
    const config={appId:APP,identity:"none",rtcConfig:this.options.config,
      ...(this.relayConfig?{relayConfig:this.relayConfig}:{})};
    const room=this.api.joinRoom(config,route);
    const action=room.makeAction("gl-wire-v1");
    action.onReceive(({byteLength})=>byteLength<=32768);
    const send=(peerId,msg)=>action.send(msg,{target:peerId});
    return {room,action,send,ready:false,leave(){discard(room.leave())}};
  }
  startHost(){
    if(!this.api)return;
    let h;
    try{h=this.host=this.room(this.id)}catch{return}
    const offers=new Map(),links=new Map();
    h.action.onMessage((msg,{peerId})=>{
      if(this.destroyed||this.host!==h||!msg||!SID.test(msg.sid))return;
      const pc=h.room.getPeers()[peerId]?.connection;
      if(!pc)return;
      if(msg.t==="probe"){
        if(msg.to!==this.id||!ROUTE.test(msg.from)||msg.from===this.id||typeof msg.label!=="string"||msg.label.length>64)return;
        if(offers.size>=32&&!offers.has(peerId))return;
        offers.set(peerId,{sid:msg.sid,from:msg.from,label:msg.label});
        discard(h.send(peerId,{t:"offer",sid:msg.sid,from:this.id}));return;
      }
      const offer=offers.get(peerId),link=links.get(peerId);
      if(msg.t==="dial"&&offer?.sid===msg.sid&&!link){
        offers.delete(peerId);
        const l=new Link(this,offer.from,offer.label,"trystero");l.peerConnection=pc;l._sid=msg.sid;links.set(peerId,l);
        const drain=l.ordered(d=>h.send(peerId,{t:"data",sid:msg.sid,d}));
        l.cleanup=notify=>{links.delete(peerId);if(notify){discard(drain().then(()=>h.send(peerId,{t:"close",sid:msg.sid})));setTimeout(()=>{if(!links.has(peerId)&&h.room.getPeers()[peerId]?.connection===pc)safe(()=>pc.close())},2000)}};
        this.emit("connection",l);
        if(!l.closed)h.send(peerId,{t:"ready",sid:msg.sid}).then(()=>l.start(pc)).catch(()=>l.finish(false,"error"));
        return;
      }
      if(!link||link.closed||link._sid!==msg.sid)return;
      if(msg.t==="data")link.receive(msg.d);
      if(msg.t==="close")link.finish();
    });
    // Bind each logical session to the offered nonce before delivering anything.
    // (The host's link is created synchronously before the ready packet.)
    h.room.onPeerLeave(({peerId})=>{offers.delete(peerId);links.get(peerId)?.finish()});
    h.room.ready.then(()=>{if(this.host===h&&!this.destroyed){h.ready=true;this.status()}}).catch(()=>{if(this.host===h){h.leave();this.host=null;this.status()}});
    h.room.onError(()=>this.status());
  }
  connect(to,opts={}){
    if(this.destroyed||!ROUTE.test(to)||to===this.id)throw Error("Invalid remote route");
    const label=opts.label||"",l=new Link(this,to,label,"pending"),sid=token();
    let room=null,remote=null,fallbackTimer=null,nativeRaw=null,committed=false,fallbackRequested=false,drain=()=>Promise.resolve();
    const cleanupRoom=()=>{if(room){const old=room;room=null;old.leave()}};
    const fallback=()=>{
      if(l.closed||committed||nativeRaw)return;
      fallbackRequested=true;
      if(!this.nativeReady||!this.native?.open)return;
      cleanupRoom();l.transport="peerjs";
      committed=true;l.tryNative=null;
      try{
        nativeRaw=this.native.connect(to,opts);if(!nativeRaw)throw Error("Missing connection");
        l.peerConnection=nativeRaw.peerConnection;l.write=d=>nativeRaw.send(d);
        nativeRaw.on("data",d=>{if(!l.closed)l.receive(d)});
        nativeRaw.on("open",()=>l.start(nativeRaw.peerConnection));
        nativeRaw.on("close",()=>l.finish());nativeRaw.on("error",()=>l.finish(false,"error"));
        nativeRaw.on("iceStateChanged",s=>l.emit("iceStateChanged",s));
        if(nativeRaw.open)queueMicrotask(()=>l.start(nativeRaw.peerConnection));
      }catch{l.finish(false,"error")}
    };
    l.tryNative=()=>{if(fallbackRequested)fallback()};
    l.cleanup=notify=>{
      clearTimeout(fallbackTimer);l.tryNative=null;
      if(nativeRaw){safe(()=>nativeRaw.close());return}
      if(room&&remote&&notify){const r=room;room=null;discard(drain().then(()=>r.send(remote,{t:"close",sid})).finally(()=>r.leave()));setTimeout(()=>r.leave(),750)}
      else cleanupRoom();
    };
    if(!this.api){queueMicrotask(fallback);return l}
    // Presence checks and recovery have shorter existing application deadlines.
    const delay=this.primaryTimeout??(label==="ghostlink-presence-v1"?4000:label==="ghostlink-resume-v1"?5000:8000);
    fallbackTimer=setTimeout(fallback,delay);
    try{
      const r=room=this.room(to);
      const probe=peerId=>{if(room===r&&!committed&&!l.closed)discard(r.send(peerId,{t:"probe",sid,from:this.id,to,label}))};
      r.action.onMessage((msg,{peerId})=>{
        if(room!==r||l.closed||msg?.sid!==sid)return;
        const pc=r.room.getPeers()[peerId]?.connection;
        if(!pc)return;
        if(msg.t==="offer"&&!committed&&msg.from===to){
          // Once the remote host is selected, never race a second consent request.
          committed=true;remote=peerId;clearTimeout(fallbackTimer);l.transport="trystero";l.peerConnection=pc;
          drain=l.ordered(d=>r.send(remote,{t:"data",sid,d}));
          r.send(remote,{t:"dial",sid}).catch(()=>l.finish(false,"error"));return;
        }
        if(peerId!==remote)return;
        if(msg.t==="ready")l.start(pc);
        else if(msg.t==="data")l.receive(msg.d);
        else if(msg.t==="close")l.finish();
      });
      r.room.onPeerJoin(({peerId})=>probe(peerId),{replay:true});
      r.room.onPeerLeave(({peerId})=>{if(peerId===remote)l.finish()});
      r.room.ready.catch(()=>fallback());
    }catch{fallback()}
    return l;
  }
  reconnect(){
    if(this.destroyed)return;
    safe(()=>this.native?.reconnect());if(!this.host)this.startHost();this.status();
  }
  destroy(){
    if(this.destroyed)return;this.destroyed=true;clearInterval(this.poll);clearTimeout(this.nativeRetry);
    for(const l of [...this.links])l.close();
    this.host?.leave();this.host=null;safe(()=>this.native?.destroy());
    this.open=false;this.disconnected=true;this.emit("close");
  }
}
function create(id,options){return root.GLTrystero&&!root.GL_DISABLE_TRYSTERO?new HybridPeer(id,options):new root.Peer(id,options)}
const api={create,HybridPeer};
if(typeof module==="object"&&module.exports)module.exports=api;else root.GLNetwork=api;
})(typeof window==="object"?window:globalThis);
