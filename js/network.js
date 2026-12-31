// PeerJS-shaped transport boundary. Trystero/Nostr is preferred; PeerJS stays
// registered for older clients and is dialed only if discovery has not committed.
// Rendezvous rooms are per destination, not public chats. Application identity,
// request consent, file limits, and session recovery still live above this layer.
(function(root){
"use strict";
const APP="vsx-d/ghostlink/rendezvous-v2";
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
    this.native=null;this.host=null;this.rooms=new Map();this.primaryReady=false;this.nativeReady=false;this.nativeRetry=null;this.nativeAttempts=0;
    if(!ROUTE.test(id))throw Error("Invalid signaling route");
    this.startNative();this.startHost();
    this.poll=setInterval(()=>this.status(),1000);
  }
  status(){
    if(this.destroyed)return;
    const sockets=safe(()=>Object.values(this.api.getRelaySockets()))||[];
    this.primaryReady=!!this.host?.ready&&sockets.some(socket=>socket.readyState===1);
    for(const h of this.rooms.values())if(h.pair)this.updatePair(h);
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
  // DAAK's targeted logical-channel discovery, with only ONE private recovery
  // pair permitted. Ordinary contacts are never joined or dialed automatically.
  room(route,listener=false,pair=null){
    const key=pair?"recovery:"+route:route;
    let h=this.rooms.get(key);
    if(h){clearTimeout(h.idle);h.idle=null;return h}
    if(this.rooms.size>=25){
      const idle=[...this.rooms.values()].find(x=>!x.listener&&!x.warm&&!x.links.size);
      if(idle)this.leaveRoom(idle);
    }
    if(this.rooms.size>=25)throw Error("Discovery room limit");
    const config={appId:APP,identity:"none",rtcConfig:this.options.config,maxUsers:pair?2:16,maxReceiveBytes:32768,
      relayConfig:this.relayConfig||{redundancy:3},...(pair?{password:"ghostlink-recovery-password-v1:"+pair.key}:{})};
    const room=this.api.joinRoom(config,pair?"recovery:"+pair.key:"inbox:"+route),action=room.makeAction("gl-wire-v1");
    h={key,room,route,listener,pair,warm:!!pair,links:new Map(),candidates:new Set(),available:false,ready:false,idle:null};
    this.rooms.set(key,h);
    const direct=id=>{const p=room.getPeers()[id];return p?.direct&&p.connection?p.connection:null};
    const send=(id,kind,sid,extra={},data=null)=>action.send(data,{target:id,metadata:{kind,sid,...extra}});
    const tell=(id,kind,extra={})=>discard(send(id,kind,"",extra));
    const release=(sid,l)=>{
      if(h.links.get(sid)===l)h.links.delete(sid);
      if(!h.listener&&!h.warm&&!h.links.size){clearTimeout(h.idle);h.idle=setTimeout(()=>{if(!h.links.size&&!h.warm)this.leaveRoom(h)},5000)}
    };
    const bind=(l,id,pc)=>{
      if(l.closed||l.remote)return false;
      l.remote=id;l.peerConnection=pc;l.committed=true;
      l.drain=l.ordered(d=>send(id,"wire",l.sid,{},d));return true
    };
    const cleanup=(l,notify)=>{
      clearTimeout(l.deadline);
      const finish=()=>release(l.sid,l);
      if(notify&&l.remote){
        const deadline=setTimeout(finish,1500);
        discard(l.drain().then(()=>send(l.remote,"close",l.sid)).finally(()=>{clearTimeout(deadline);finish()}));
      }else finish();
    };
    const dial=(l,id,pc)=>{
      if(!bind(l,id,pc))return;
      l.onCommit?.();
      send(id,"dial",l.sid,{route:this.id,label:l.label}).catch(()=>l.finish(false,"error"));
    };
    action.onReceive(ctx=>{
      const m=ctx.metadata;
      if(!m||!direct(ctx.peerId)||ctx.byteLength>32768)return false;
      if(m.kind==="wire"){const l=h.links.get(m.sid);return !!l&&!l.closed&&l.remote===ctx.peerId}
      return ctx.byteLength<=1024;
    });
    action.onMessage((data,{peerId,metadata:m})=>{
      const pc=direct(peerId);
      if(this.destroyed||this.rooms.get(key)!==h||!pc||!m||typeof m.kind!=="string")return;
      if(m.kind==="probe"&&(listener||h.warm)){tell(peerId,"listener",{route:this.id});return}
      if(m.kind==="listener"&&!listener&&m.route===route){
        if(h.warm){h.candidates.add(peerId);this.updatePair(h)}
        for(const l of h.links.values())if(l.outgoing&&!l.remote)dial(l,peerId,pc);
        return
      }
      if(!SID.test(m.sid))return;
      let l=h.links.get(m.sid);
      if(m.kind==="dial"&&(listener||(h.warm&&m.route===route))&&!l&&ROUTE.test(m.route)&&m.route!==this.id&&typeof m.label==="string"&&m.label.length<=64&&h.links.size<24){
        l=new Link(this,m.route,m.label,"trystero");l.sid=m.sid;l.outgoing=false;bind(l,peerId,pc);h.links.set(l.sid,l);
        l.cleanup=notify=>cleanup(l,notify);l.deadline=setTimeout(()=>l.finish(true,"error"),18000);
        this.emit("connection",l);
        if(!l.closed)send(peerId,"ack",l.sid).catch(()=>l.finish(false,"error"));
        return
      }
      if(!l||l.closed||l.remote!==peerId)return;
      if(m.kind==="ack"&&l.outgoing&&!l.open){
        // Keep READY ahead of subsequent application data on the same channel.
        // Send READY before exposing the channel to application callbacks.
        send(peerId,"ready",l.sid).then(()=>{clearTimeout(l.deadline);l.start(pc)}).catch(()=>l.finish(false,"error"));
      }else if(m.kind==="ready"&&!l.outgoing){clearTimeout(l.deadline);l.start(pc)}
      else if(m.kind==="wire")l.receive(data instanceof Uint8Array?data.slice().buffer:data);
      else if(m.kind==="close")l.finish();
    });
    room.onPeerJoin(({peerId})=>{
      if(!direct(peerId))return;
      if(listener||h.warm)tell(peerId,"listener",{route:this.id});
      if(!listener)tell(peerId,"probe");
    },{replay:true});
    room.onPeerLeave(({peerId})=>{
      h.candidates.delete(peerId);this.updatePair(h);
      for(const l of [...h.links.values()])if(l.remote===peerId)l.finish();
    });
    h.begin=l=>{
      if(h.links.size>=24)throw Error("Logical channel limit");
      h.links.set(l.sid,l);l.cleanupPrimary=notify=>cleanup(l,notify);
      l.deadline=setTimeout(()=>l.finish(true,"error"),18000);
      queueMicrotask(()=>{
        if(l.closed||l.transport==="peerjs")return;
        if(h.warm)for(const id of h.candidates){const pc=direct(id);if(pc){dial(l,id,pc);return}}
        for(const id of Object.keys(room.getPeers()))if(direct(id))tell(id,"probe");
      });
    };
    room.ready.then(()=>{h.ready=true;this.status()}).catch(()=>{if(this.rooms.get(key)===h&&!h.links.size)this.leaveRoom(h);this.status()});
    room.onError(()=>this.status());
    return h
  }
  updatePair(h){
    if(!h.pair)return;
    const peers=h.room.getPeers(),available=h.warm&&[...h.candidates].some(id=>peers[id]?.direct&&peers[id]?.connection);
    if(h.available!==available){h.available=available;queueMicrotask(()=>{if(!this.destroyed&&h.available===available)this.emit("pair",h.route,available)})}
  }
  setRecoveryPair(pair){
    for(const h of [...this.rooms.values()])if(h.pair){
      h.warm=!!pair&&h.route===pair.id&&h.pair.key===pair.key;this.updatePair(h);
      if(!h.warm&&!h.links.size)this.leaveRoom(h)
    }
    if(pair&&this.api)try{this.room(pair.id,false,pair)}catch{}
  }
  leaveRoom(h){
    if(this.rooms.get(h.key)!==h)return;
    clearTimeout(h.idle);this.rooms.delete(h.key);if(this.host===h)this.host=null;
    discard(h.room.leave());
  }
  startHost(){
    if(!this.api)return;
    try{this.host=this.room(this.id,true);this.status()}catch{}
  }
  connect(to,opts={}){
    if(this.destroyed||!ROUTE.test(to)||to===this.id)throw Error("Invalid remote route");
    const {transport,...nativeOpts}=opts,label=opts.label||"",l=new Link(this,to,label,"pending");
    l.sid=token();l.outgoing=true;
    let primary=null,nativeRaw=null,fallbackRequested=false,fallbackTimer=null;
    const fallback=()=>{
      if(l.closed||l.committed||nativeRaw)return;
      fallbackRequested=true;
      if(!this.nativeReady||!this.native?.open)return;
      clearTimeout(fallbackTimer);if(primary){l.cleanupPrimary?.(false);primary=null;clearTimeout(l.deadline)}
      l.transport="peerjs";l.committed=true;l.tryNative=null;
      try{
        nativeRaw=this.native.connect(to,nativeOpts);if(!nativeRaw)throw Error("Missing connection");
        l.peerConnection=nativeRaw.peerConnection;l.write=d=>nativeRaw.send(d);
        nativeRaw.on("data",d=>{if(!l.closed)l.receive(d)});
        nativeRaw.on("open",()=>l.start(nativeRaw.peerConnection));
        nativeRaw.on("close",()=>l.finish());nativeRaw.on("error",()=>l.finish(false,"error"));
        nativeRaw.on("iceStateChanged",s=>l.emit("iceStateChanged",s));
        if(nativeRaw.open)queueMicrotask(()=>l.start(nativeRaw.peerConnection));
      }catch{l.finish(false,"error")}
    };
    l.tryNative=()=>{if(fallbackRequested)fallback()};
    l.onCommit=()=>{clearTimeout(fallbackTimer);l.transport="trystero"};
    l.cleanup=notify=>{
      clearTimeout(fallbackTimer);l.tryNative=null;
      if(nativeRaw)safe(()=>nativeRaw.close());
      else if(primary)l.cleanupPrimary?.(notify);
    };
    if(!this.api||transport==="peerjs"){queueMicrotask(fallback);return l}
    // Fall back only before selecting a remote listener, never race a request.
    const delay=this.primaryTimeout??(label==="ghostlink-presence-v1"?4000:label.startsWith("ghostlink-resume")?5000:8000);
    if(transport!=="trystero")fallbackTimer=setTimeout(fallback,delay);
    try{
      const pair=this.rooms.get("recovery:"+to);
      // Presence and chat share the same Trystero inbox, as in DAAK.
      // PeerJS fallback retains the separate glp-* route for older clients.
      const route=label==="ghostlink-presence-v1"?to.replace(/^glp-/,"gl2-"):to;
      primary=pair?.warm&&pair.available?pair:this.room(route);
      primary.begin(l);
      primary.room.ready.catch(()=>transport==="trystero"?l.finish(false,"error"):fallback());
    }catch{if(transport==="trystero")queueMicrotask(()=>l.finish(false,"error"));else fallback()}
    return l
  }
  reconnect(){
    if(this.destroyed)return;
    safe(()=>this.native?.reconnect());if(!this.host)this.startHost();this.status();
  }
  destroy(){
    if(this.destroyed)return;this.destroyed=true;clearInterval(this.poll);clearTimeout(this.nativeRetry);
    for(const l of [...this.links])l.close();
    for(const h of [...this.rooms.values()])this.leaveRoom(h);this.host=null;safe(()=>this.native?.destroy());
    this.open=false;this.disconnected=true;this.emit("close");
  }
}
function create(id,options){return root.GLTrystero&&!root.GL_DISABLE_TRYSTERO?new HybridPeer(id,options):new root.Peer(id,options)}
const api={create,HybridPeer};
if(typeof module==="object"&&module.exports)module.exports=api;else root.GLNetwork=api;
})(typeof window==="object"?window:globalThis);
