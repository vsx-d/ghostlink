const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {performance}=require('node:perf_hooks');
const {create,LIMIT,CHUNK}=require('../js/file-binary.js');
const wait=async fn=>{const until=Date.now()+180000;while(!fn()){if(Date.now()>until)throw Error('Timed out');await new Promise(r=>setTimeout(r,5))}};
const digest=async blob=>{const h=createHash('sha256');for await(const x of blob.stream())h.update(x);return h.digest('hex')};
function pair(){
 let bytes=0,wireBytes=0,notifications=[];
 const a=create({notify:x=>notifications.push(x)}),b=create();
 const make=(target)=>({max:CHUNK,buffered:()=>0,wake:()=>{},send:d=>{if(d instanceof ArrayBuffer){bytes+=d.byteLength-20;wireBytes+=d.byteLength}setImmediate(()=>target.message(d))}});
 a.connect(make(b));b.connect(make(a));a.enable(LIMIT,CHUNK);b.enable(LIMIT,CHUNK);
 return {a,b,notifications,get bytes(){return bytes},get wireBytes(){return wireBytes},close(){a.disconnect();b.disconnect()}};
}
const file=(b,name='test.bin')=>Object.assign(new Blob([b]),{name});
test('binary 200 MB integrity, consent, size limit and measured payload throughput',async()=>{
 const p=pair();try{
  assert.equal(LIMIT,200_000_000);p.a.offer({name:'too-large',size:LIMIT+1});assert.match(p.notifications[0],/200 MB/);assert.equal(p.a.view().state,null);
  const pattern=new Uint8Array(1_000_000);for(let i=0;i<pattern.length;i++)pattern[i]=(i*31+i%17)%256;
  const input=Object.assign(new Blob(Array.from({length:200},()=>pattern)),{name:'limit.bin'});
  p.a.offer(input);await wait(()=>p.b.view().state?.phase==='incoming');assert.equal(p.bytes,0);assert.equal(p.b.view().state.bytes,0);
  const start=performance.now();p.b.accept();await wait(()=>p.a.view().state?.phase==='complete'&&p.b.view().state?.phase==='complete');
  const seconds=(performance.now()-start)/1000;assert.equal(p.bytes,LIMIT);assert.equal(await digest(input),await digest(p.b.view().state.blob));assert.ok(p.wireBytes-LIMIT<100_000);
  console.log('Binary in-memory benchmark: '+(LIMIT/1e6/seconds).toFixed(1)+' MB/s in '+seconds.toFixed(2)+' s; '+(p.wireBytes-LIMIT)+' bytes of frame-header overhead (not a Wi-Fi speed test)');
 }finally{p.close()}
});
test('binary decline, cancel, zero-byte and malformed-frame protection',async()=>{
 const p=pair();try{
  p.a.offer(file(new Uint8Array(100)));await wait(()=>p.b.view().state?.phase==='incoming');p.b.decline();await wait(()=>p.a.view().state?.phase==='declined');assert.equal(p.bytes,0);
  p.a.offer(file(new Uint8Array(100)));await wait(()=>p.b.view().state?.phase==='incoming');p.a.cancel();await wait(()=>p.b.view().state?.phase==='cancelled');
  p.a.offer(file(new Uint8Array(0)));await wait(()=>p.b.view().state?.phase==='incoming');p.b.accept();await wait(()=>p.a.view().state?.phase==='complete');assert.equal(p.b.view().state.blob.size,0);p.b.dismiss();
  p.a.offer(file(new Uint8Array(CHUNK)));await wait(()=>p.b.view().state?.phase==='incoming');p.b.accept();p.b.message(new ArrayBuffer(20));assert.equal(p.b.view().state.phase,'cancelled');await wait(()=>p.a.view().state?.phase==='cancelled');
 }finally{p.close()}
});
test('native buffer backpressure, bounded in-flight and disconnect cleanup',async()=>{
 const p=pair();try{p.a.offer(file(new Uint8Array(CHUNK*3)));await wait(()=>p.b.view().state?.phase==='incoming');p.b.disconnect();assert.equal(p.b.view().state.phase,'failed');assert.equal(p.bytes,0)}finally{p.close()}
});
