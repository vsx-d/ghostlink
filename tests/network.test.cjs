const test=require('node:test'),assert=require('node:assert/strict');
const {HybridPeer}=require('../js/network.js');
const {EventEmitter}=require('node:events');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const event=(o,k)=>new Promise(r=>o.once(k,r));
const A='vchat-maple1234',B='vchat-cloud4567';
function harness(){
 const rooms=new Map(),nodes=new Map();let seq=0,nativeDials=0;
 const api={
  getRelaySockets:()=>({relay:{readyState:1}}),
  joinRoom(config,route){
   const list=rooms.get(route)||new Map();rooms.set(route,list);
   const id=String(++seq),r={id,ready:Promise.resolve(),join:[],left:[],recv:null,
    makeAction(){return {onReceive(){},onMessage(fn){r.recv=fn},async send(data,{target,metadata}){const other=list.get(target);if(!other)throw Error('gone');await Promise.resolve();other.recv(data,{peerId:id,metadata})}}},
    onPeerJoin(fn){r.join.push(fn)},onPeerLeave(fn){r.left.push(fn)},onError(){},
    getPeers(){return Object.fromEntries([...list].filter(([k])=>k!==id).map(([k])=>[k,{direct:true,connection:{close(){}}}]))},
    leave(){if(list.delete(id))for(const other of list.values())other.left.forEach(fn=>fn({peerId:id}));return Promise.resolve()}
   };
   list.set(id,r);queueMicrotask(()=>{for(const other of list.values())if(other!==r){other.join.forEach(fn=>fn({peerId:id}));r.join.forEach(fn=>fn({peerId:other.id}))}});return r
  }
 };
 class Native extends EventEmitter{
  constructor(id){super();this.id=id;nodes.set(id,this);queueMicrotask(()=>{this.open=true;this.emit('open')})}
  connect(to,opts){
   nativeDials++;const r=new EventEmitter();r.peer=to;r.label=opts.label;r.peerConnection={close(){}};
   r.send=()=>{};r.close=()=>r.emit('close');queueMicrotask(()=>{r.open=true;r.emit('open')});return r
  }
  destroy(){this.open=false;nodes.delete(this.id);this.emit('close')}
 }
 const make=(id,opts={})=>new HybridPeer(id,{}, {api,Native,primaryTimeout:30,...opts});
 return {make,api,Native,rooms,get nativeDials(){return nativeDials}}
}
test('Trystero preferred: one consent flow, targeted ordered data and cleanup',async()=>{
 const h=harness(),a=h.make(A),b=h.make(B);try{
  await Promise.all([event(a,'open'),event(b,'open')]);
  const pending=event(b,'connection'),out=a.connect(B,{label:'test'});
  const inc=await pending;const seen=[];inc.on('data',d=>seen.push(d));
  await Promise.all([event(out,'open'),event(inc,'open')]);
  assert.equal(out.transport,'trystero');assert.equal(inc.peer,A);assert.equal(inc.label,'test');
  out.send('one');out.send({gl:'ping'});await sleep(60);assert.deepEqual(seen,['one',{gl:'ping'}]);assert.equal(h.nativeDials,0);
  const closed=event(inc,'close');out.close();await closed;assert.equal(a.links.size,0);assert.equal(b.links.size,0)
 }finally{a.destroy();b.destroy()}
});
test('No host: fallback to PeerJS once, with no delayed duplicate',async()=>{
 const h=harness(),a=h.make(A);try{
  await event(a,'open');const out=a.connect(B);await event(out,'open');assert.equal(out.transport,'peerjs');
  const b=h.make(B);try{await sleep(60);assert.equal(h.nativeDials,1);assert.equal(b.links.size,0)}finally{b.destroy()}
 }finally{a.destroy()}
});
test('Cancel while discovering prevents any fallback or incoming request',async()=>{
 const h=harness(),a=h.make(A);try{
  await event(a,'open');const out=a.connect(B);out.close();await sleep(70);assert.equal(h.nativeDials,0);assert.equal(a.links.size,0)
 }finally{a.destroy()}
});
test('Only explicit dials create logical links; discovery rooms are reused',async()=>{
 const h=harness(),a=h.make(A),b=h.make(B);
 try{
  await Promise.all([event(a,'open'),event(b,'open')]);
  await sleep(50);assert.equal(a.links.size,0);assert.equal(b.links.size,0);
  assert.equal(a.rooms.size,1);assert.equal(b.rooms.size,1);
  let incoming=event(b,'connection'),out=a.connect(B,{label:'presence'});
  let inc=await incoming;await Promise.all([event(out,'open'),event(inc,'open')]);
  const pooled=a.rooms.get(B),closed=event(inc,'close');out.close();await closed;
  await sleep(5);
  incoming=event(b,'connection');out=a.connect(B,{label:'chat'});inc=await incoming;
  await Promise.all([event(out,'open'),event(inc,'open')]);
  assert.equal(a.rooms.get(B),pooled);assert.equal(h.nativeDials,0);
 }finally{a.destroy();b.destroy()}
});
test('Private recovery pair is one session, event-driven, and creates no chat by itself',async()=>{
 const h=harness(),a=h.make(A),b=h.make(B),key='aa'.repeat(32);
 try{
  await Promise.all([event(a,'open'),event(b,'open')]);
  const found=event(a,'pair');
  a.setRecoveryPair({id:B,key});b.setRecoveryPair({id:A,key});
  await found;
  assert.equal(a.rooms.get('recovery:'+B).available,true);
  assert.equal(a.links.size,0);assert.equal(b.links.size,0);
  const incoming=event(b,'connection'),out=a.connect(B,{label:'ghostlink-resume-presence-v1'});
  const inc=await incoming;await Promise.all([event(out,'open'),event(inc,'open')]);
  assert.equal(a.rooms.has(B),false);
  const closed=event(inc,'close');out.close();await closed;await sleep(5);
  a.setRecoveryPair(null);b.setRecoveryPair(null);
  assert.equal(a.rooms.size,1);assert.equal(b.rooms.size,1);
 }finally{a.destroy();b.destroy()}
});
test('Signed presence and manual chat share one modern destination inbox',async()=>{
 const h=harness(),id='gl2-'+'ab'.repeat(32),a=h.make(A),b=h.make(id);
 try{
  await Promise.all([event(a,'open'),event(b,'open')]);
  let incoming=event(b,'connection'),out=a.connect(id.replace('gl2-','glp-'),{label:'ghostlink-presence-v1'});
  let inc=await incoming;await Promise.all([event(out,'open'),event(inc,'open')]);
  assert.equal(inc.label,'ghostlink-presence-v1');
  const entry=a.rooms.get(id),closed=event(inc,'close');out.close();await closed;
  await sleep(5);
  incoming=event(b,'connection');out=a.connect(id);inc=await incoming;
  await Promise.all([event(out,'open'),event(inc,'open')]);
  assert.equal(a.rooms.get(id),entry);assert.equal(a.rooms.size,2);assert.equal(h.nativeDials,0);
 }finally{a.destroy();b.destroy()}
});
