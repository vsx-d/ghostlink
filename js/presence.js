// Separate signaling identity and data channels for presence. Never use a chat
// route for a status probe: older clients must not display incoming requests.
window.GLPresence = (() => {
  const LABEL="ghostlink-presence-v1", route=id=>"glp-"+id.slice(4);
  const states=new Map(), active=new Map(), inbound=new Set();
  let context={}, contacts=[], expanded=false, p=null, currentId="", interval=null, queue=[], generation=0, changed=()=>{};
  const publish=(id,state)=>{states.set(id,state);changed(id,state)};
  const disposeRaw=raw=>{try{raw.close()}catch{};try{if(raw.transport!=="trystero")raw.peerConnection?.close()}catch{}};
  function stopChecks(reset=false){
    generation++;queue=[];
    for(const x of [...active.values()])x.finish("unknown");
    active.clear();
    if(reset)for(const c of contacts)publish(c.id,"unknown");
  }
  function destroy(){
    stopChecks(true);
    for(const raw of [...inbound])disposeRaw(raw);
    inbound.clear();const old=p;p=null;currentId="";try{old?.destroy()}catch{}
  }
  function responder(raw,owner,own){
    if(!own||raw.label!==LABEL||inbound.size>=6){disposeRaw(raw);return}
    inbound.add(raw);
    let answered=false,done=false;
    const timer=setTimeout(close,8000);
    function close(){if(done)return;done=true;clearTimeout(timer);inbound.delete(raw);disposeRaw(raw)}
    raw.on("close",close);raw.on("error",close);
    raw.on("data",async d=>{
      if(done||answered||d?.gl!=="presence-challenge"||!GLIdentity.validPresenceNonce(d.nonce))return close();
      answered=true;
      try{
        const sig=await GLIdentity.presenceProof(own,d.nonce,raw.peerConnection);
        if(!done&&p===owner&&context.identity?.id===own.id&&context.online){
          raw.send({gl:"presence-proof",pub:own.pub,sig});
          // Receiver closes once verified; timeout closes unresponsive peers.
        }else close();
      }catch{close()}
    });
  }
  function sync(){
    const desired=!context.online?"":context.identity?route(context.identity.id):expanded&&contacts.length?"glp-check-"+context.session:"";
    if(desired===currentId&&p&&!p.destroyed&&!p.disconnected)return;
    destroy();
    if(!desired||(!window.Peer&&!window.GLTrystero))return;
    const own=context.identity;
    try{
      const owner=p=GLNetwork.create(desired,peerOptions());currentId=desired;
      owner.on("open",()=>{if(p===owner&&expanded)refresh()});
      owner.on("connection",raw=>{if(p!==owner)disposeRaw(raw);else responder(raw,owner,own)});
      owner.on("disconnected",()=>{if(p===owner)stopChecks(true)});
      owner.on("error",err=>{
        if(p!==owner)return;
        if(err.type==="peer-unavailable"){
          const target=String(err.peer||err.message||"").match(/glp-[a-f0-9]{64}/)?.[0];
          for(const [id,x] of active)if(route(id)===target){x.finish("offline");return}
          return;
        }
        if(!owner.open)stopChecks(true);
      });
    }catch{destroy()}
  }
  function probe(item,run){
    if(!expanded||!p?.open||run!==generation)return;
    if(context.connectedId===item.id){publish(item.id,"online");return}
    if(item.id===context.identity?.id){publish(item.id,"online");return}
    if(active.has(item.id))return;
    const owner=p, nonce=GLIdentity.presenceNonce();
    let raw,done=false,verifying=false;
    const timeout=setTimeout(()=>finish("unknown"),8500);
    function finish(state){
      if(done)return;done=true;clearTimeout(timeout);active.delete(item.id);
      if(raw)disposeRaw(raw);
      if(expanded&&run===generation){publish(item.id,state);pump(run)}
    }
    active.set(item.id,{finish});publish(item.id,"checking");
    try{
      raw=owner.connect(route(item.id),{label:LABEL,reliable:true});
      if(!raw)return finish("unknown");
      raw.on("open",()=>{if(!done)try{raw.send({gl:"presence-challenge",nonce})}catch{finish("unknown")}});
      raw.on("data",async d=>{
        if(done||verifying)return;
        if(d?.gl!=="presence-proof"||d.pub!==item.pub)return finish("unknown");
        verifying=true;
        try{finish(await GLIdentity.verifyPresence(item.pub,nonce,raw.peerConnection,d.sig)?"online":"unknown")}catch{finish("unknown")}
      });
      raw.on("error",()=>finish("unknown"));raw.on("close",()=>{if(!verifying)finish("unknown")});
      raw.on("iceStateChanged",s=>{if(s==="failed")finish("unknown")});
    }catch{finish("unknown")}
  }
  function pump(run){
    if(run!==generation||!expanded||!p?.open)return;
    while(active.size<3&&queue.length)probe(queue.shift(),run);
  }
  function refresh(){
    if(!expanded)return;
    if(!p?.open||p.disconnected){
      for(const c of contacts)publish(c.id,"unknown");return;
    }
    if(active.size||queue.length)return;
    const run=++generation;
    queue=contacts.slice();pump(run);
  }
  function setContacts(items){
    contacts=items.filter(x=>/^gl2-[a-f0-9]{64}$/.test(x.id));
    const ids=new Set(contacts.map(c=>c.id));
    for(const id of states.keys())if(!ids.has(id))states.delete(id);
    if(expanded){sync();refresh()}
  }
  function setContext(next){
    const changedIdentity=context.identity?.id!==next.identity?.id||context.online!==next.online||context.session!==next.session;
    context=next;
    if(changedIdentity)sync();
    if(expanded&&context.connectedId)publish(context.connectedId,"online");
  }
  function setExpanded(value){
    if(expanded===value)return;
    expanded=value;clearInterval(interval);interval=null;
    if(expanded){sync();refresh();interval=setInterval(refresh,30000)}
    else{stopChecks(true);if(!context.identity)destroy()}
  }
  return {setContext,setContacts,setExpanded,refresh,state:id=>states.get(id)||"unknown",onChange:fn=>changed=fn,
    close(){expanded=false;clearInterval(interval);interval=null;destroy()}};
})();
