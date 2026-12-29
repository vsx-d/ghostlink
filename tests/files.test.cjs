const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const digest=async blob=>{const h=createHash('sha256');for await(const chunk of blob.stream())h.update(chunk);return h.digest('hex')};
const {create,LIMIT,CHUNK}=require('../js/file-legacy.js');
const wait=async fn=>{const until=Date.now()+180000;while(!fn()){if(Date.now()>until)throw Error('Timed out');await new Promise(r=>setTimeout(r,5))}};
function pair(){
 const aConn={},bConn={},notices=[];
 const a=create({send:(_,d)=>setImmediate(()=>b.message(bConn,d)),notify:x=>notices.push(x)});
 const b=create({send:(_,d)=>setImmediate(()=>a.message(aConn,d)),notify:x=>notices.push(x)});
 a.connect(aConn);b.connect(bConn);
 return {a,b,aConn,bConn,notices,close(){a.disconnect();b.disconnect()}};
}
const file=(bytes,name='test.bin')=>Object.assign(new Blob([bytes]),{name});
test('200 MB limit, consent and full byte-for-byte transfer',async()=>{
 const p=pair();try{
  await wait(()=>p.a.view().available&&p.b.view().available);
  p.a.offer({name:'too-big.bin',size:LIMIT+1});
  assert.match(p.notices[0],/200 MB/);
  assert.equal(p.a.view().state,null);
  assert.equal(LIMIT,200_000_000);
  const pattern=new Uint8Array(1_000_000);for(let i=0;i<pattern.length;i++)pattern[i]=(i*31+i%17)%256;
  const input=Object.assign(new Blob(Array.from({length:LIMIT/pattern.length},()=>pattern)),{name:'limit.bin'});
  p.a.offer(input);await wait(()=>p.b.view().state?.phase==='incoming');
  assert.equal(p.b.view().state.bytes,0);assert.equal(p.a.view().state.phase,'offered');
  p.b.accept();await wait(()=>p.a.view().state?.phase==='complete'&&p.b.view().state?.phase==='complete');
  assert.equal(p.b.view().state.blob.size,LIMIT);
  assert.equal(await digest(p.b.view().state.blob),await digest(input));
  assert.equal(p.b.view().available,false);p.b.dismiss();assert.equal(p.b.view().available,true);
 }finally{p.close()}
});
test('decline, cancellation, empty files and malformed chunks',async()=>{
 const p=pair();try{
  await wait(()=>p.a.view().available);
  p.a.offer(file(new Uint8Array(CHUNK*3)));await wait(()=>p.b.view().state?.phase==='incoming');
  p.b.decline();await wait(()=>p.a.view().state?.phase==='declined');assert.equal(p.b.view().state.blob,null);
  p.a.offer(file(new Uint8Array(CHUNK*3)));await wait(()=>p.b.view().state?.phase==='incoming');
  p.a.cancel();await wait(()=>p.b.view().state?.phase==='cancelled');
  p.a.offer(file(new Uint8Array(0)));await wait(()=>p.b.view().state?.phase==='incoming');p.b.accept();
  await wait(()=>p.a.view().state?.phase==='complete');assert.equal(p.b.view().state.blob.size,0);p.b.dismiss();
  p.a.offer(file(new Uint8Array(CHUNK)));await wait(()=>p.b.view().state?.phase==='incoming');p.b.accept();
  const id=p.b.view().state.id;
  p.b.message(p.bConn,{gl:'file-chunk',id,seq:0,data:'bad'});
  assert.equal(p.b.view().state.phase,'cancelled');
  await wait(()=>p.a.view().state?.phase==='cancelled');
 }finally{p.close()}
});
test('unaccepted offers and disconnected peers cannot deliver a file',async()=>{
 const p=pair();try{
  await wait(()=>p.a.view().available);
  p.a.offer(file(new Uint8Array(CHUNK)));await wait(()=>p.b.view().state?.phase==='incoming');
  p.b.message(p.bConn,{gl:'file-chunk',id:p.b.view().state.id,seq:0,data:'AAAA'});
  assert.equal(p.b.view().state.bytes,0);assert.equal(p.b.view().state.phase,'incoming');
  p.b.disconnect();assert.equal(p.b.view().state.phase,'failed');
 }finally{p.close()}
});

test('older file-sharing peers advertise the previous limit implicitly',()=>{
 const c={}, notices=[],sent=[];
 const a=create({send:(_,d)=>sent.push(d),notify:m=>notices.push(m)});
 a.connect(c);a.message(c,{gl:'file-cap',v:1});
 assert.equal(a.view().max,50_000_000);
 a.offer({size:50_000_001,name:'too-large-for-old-peer'});
 assert.match(notices[0],/50 MB/);
 assert.equal(a.view().state,null);
 a.disconnect();
});
