const {test}=require('node:test');
const assert=require('node:assert/strict');
const {budget,meteredServers,selectedRoute,RELAY_SESSION_MAX}=require('../js/relay.js');
const binary=require('../js/file-binary.js'),legacy=require('../js/file-legacy.js');
const wait=async fn=>{const until=Date.now()+10000;while(!fn()){if(Date.now()>until)throw Error('Timed out');await new Promise(r=>setTimeout(r,5))}};
test('private Metered ICE includes UDP, TCP and TLS without mutating defaults',()=>{
 const servers=meteredServers('fixture-user','fixture-pass','global');
 assert.equal(servers[0].urls,'stun:stun.relay.metered.ca:80');
 assert.ok(servers[1].urls.includes('turns:global.relay.metered.ca:443?transport=tcp'));
 assert.ok(servers[1].urls.includes('turn:global.relay.metered.ca:80?transport=tcp'));
 assert.ok(meteredServers('a','b','standard')[1].urls[0].includes('standard.relay.metered.ca'));
 assert.throws(()=>meteredServers('a','b','untrusted'));assert.throws(()=>meteredServers('a',''));
});
test('route uses selected pair, identifies relay on either side, unknown is conservative',()=>{
 const stats=(a,b)=>new Map([['t',{id:'t',type:'transport',selectedCandidatePairId:'pair'}],['pair',{id:'pair',type:'candidate-pair',state:'succeeded',localCandidateId:'a',remoteCandidateId:'b'}],['a',{candidateType:a}],['b',{candidateType:b}],['old',{id:'old',type:'candidate-pair',nominated:true,state:'succeeded',localCandidateId:'relay',remoteCandidateId:'b'}],['relay',{candidateType:'relay'}]]);
 assert.equal(selectedRoute(stats('srflx','host')),'direct');
 assert.equal(selectedRoute(stats('relay','host')),'relay');
 assert.equal(selectedRoute(stats('host','relay')),'relay');
 assert.equal(selectedRoute(stats('host',undefined)),'unknown');
 assert.equal(selectedRoute(new Map()),'unknown');
});
test('per-session budget permits arbitrary file counts, exactly 20 MB total, sticks across route changes',()=>{
 const a=budget();assert.equal(a.remaining(),RELAY_SESSION_MAX);a.setRoute('relay');
 for(let i=0;i<20;i++)assert.ok(a.reserve('id'+i,1_000_000));
 assert.equal(a.remaining(),0);assert.equal(a.reserve('new',1),false);
 a.setRoute('direct');assert.equal(a.remaining(),0);
 a.setRoute('unknown');assert.equal(a.remaining(),0);
 const b=budget();b.setRoute('direct');assert.ok(b.reserve('big',200_000_000));assert.ok(b.reserve('big2',200_000_000));
 b.setRoute('relay');assert.equal(b.overBudget(),true);assert.equal(b.remaining(),0);
 const local=budget(true);assert.ok(local.reserve('big',200_000_000));
 assert.equal(local.remaining(),200_000_000);
});
test('accepted or cancelled files reserve bytes once; duplicate ids and invalid sizes rejected',()=>{
 const a=budget();a.setRoute('relay');
 assert.ok(a.reserve('one',7_000_000));assert.equal(a.reserve('one',7_000_000),false);
 assert.equal(a.remaining(),13_000_000);assert.equal(a.reserve('two',13_000_001),false);
 assert.equal(a.reserve('bad',-1),false);assert.ok(a.reserve('two',13_000_000));
 assert.equal(a.view().used,20_000_000);
});
function pair(engine){
 const budgets=[budget(),budget()];budgets.forEach(b=>b.setRoute('relay'));
 const [aa,bb]=budgets;
 const ac={},bc={},notices=[];
 let a,b;
 if(engine==='binary'){
  a=binary.create({accounting:aa,notify:x=>notices.push(x)});b=binary.create({accounting:bb,notify:x=>notices.push(x)});
  const make=target=>({max:binary.CHUNK,buffered:()=>0,wake(){},send:d=>setImmediate(()=>target.message(d))});
  a.connect(make(b));b.connect(make(a));a.enable(binary.LIMIT,binary.CHUNK);b.enable(binary.LIMIT,binary.CHUNK);
 }else{
  a=legacy.create({accounting:aa,send:(_,d)=>setImmediate(()=>b.message(bc,d)),notify:x=>notices.push(x)});
  b=legacy.create({accounting:bb,send:(_,d)=>setImmediate(()=>a.message(ac,d)),notify:x=>notices.push(x)});
  a.connect(ac);b.connect(bc);
 }
 return {a,b,aa,bb,notices,ac,bc,close(){a.disconnect();b.disconnect()}};
}
const file=n=>Object.assign(new Blob([new Uint8Array(n)]),{name:'fixture.bin'});
for(const engine of ['binary','legacy']){
 test(engine+' combined total across both directions and more than two files',async()=>{
  const p=pair(engine);try{
   await wait(()=>p.a.view().available&&p.b.view().available);
   p.a.offer({name:'oversize',size:RELAY_SESSION_MAX+1});
   assert.equal(p.a.view().state,null);assert.match(p.notices.at(-1),/20 MB/);
   // Multiple accepted transfers in BOTH directions, not a two-file cap.
   for(const [sender,receiver,size] of [[p.a,p.b,5_000_000],[p.b,p.a,6_000_000],[p.a,p.b,9_000_000]]){
    sender.offer(file(size));await wait(()=>receiver.view().state?.phase==='incoming');receiver.accept();
    await wait(()=>sender.view().state?.phase==='complete'&&receiver.view().state?.phase==='complete');
    assert.equal(receiver.view().state.blob.size,size);sender.dismiss();receiver.dismiss();
   }
   assert.equal(p.aa.remaining(),0);assert.equal(p.bb.remaining(),0);
   assert.equal(p.a.view().available,false);assert.equal(p.b.view().available,false);
   p.a.offer(file(1));assert.match(p.notices.at(-1),/budget reached/i);
  }finally{p.close()}
 });
 test(engine+' incoming oversize and declines do not consume allowance',async()=>{
  const p=pair(engine);try{
   await wait(()=>p.a.view().available&&p.b.view().available);
   p.a.offer(file(100));await wait(()=>p.b.view().state?.phase==='incoming');
   p.b.decline();await wait(()=>p.a.view().state?.phase==='declined');assert.equal(p.aa.remaining(),20_000_000);assert.equal(p.bb.remaining(),20_000_000);
   p.a.dismiss();p.b.dismiss();
   const id='ab'.repeat(16);
   if(engine==='binary')p.b.message(JSON.stringify({t:'offer',id,name:'too big',size:20_000_001,chunk:binary.CHUNK}));
   else p.b.message(p.bc,{gl:'file-offer',id,name:'too big',size:20_000_001});
   assert.equal(p.b.view().state,null);assert.equal(p.bb.remaining(),20_000_000);
  }finally{p.close()}
 });
}
