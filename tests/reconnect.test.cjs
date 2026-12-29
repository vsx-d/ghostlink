const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('js/reconnect.js','utf8');
const load=()=>vm.createContext({crypto:require('node:crypto').webcrypto,TextEncoder,setTimeout,clearTimeout,Date,conn:null,add(){},ui(){},drop(){},linked(){return false}});
const sdp=v=>({sdp:'v=0\r\na=fingerprint:sha-256 '+Array(32).fill(v).join(':')+'\r\n'});
test('recovery proofs bind secret, nonce, role and new transport',async()=>{
 const c=load();vm.runInContext(source,c);
 const a={resumeKey:'ab'.repeat(32),challenge:'cd'.repeat(32),pc:{localDescription:sdp('aa'),remoteDescription:sdp('bb')}};
 const b={...a,pc:{localDescription:sdp('bb'),remoteDescription:sdp('aa')}};
 c.a=a;c.b=b;
 const proof=await vm.runInContext('resumeProof(a,"initiator")',c);
 assert.equal(proof,await vm.runInContext('resumeProof(b,"initiator")',c));
 assert.notEqual(proof,await vm.runInContext('resumeProof(b,"receiver")',c));
 for(const patch of [{resumeKey:'ef'.repeat(32)},{challenge:'fe'.repeat(32)},{pc:{localDescription:sdp('bb'),remoteDescription:sdp('cc')}}]){
  c.b={...b,...patch};assert.notEqual(proof,await vm.runInContext('resumeProof(b,"initiator")',c));
 }
 c.b={...b,pc:{}};await assert.rejects(vm.runInContext('resumeProof(b,"initiator")',c));
});
test('recovery candidate requires previous receiver consent and exact route',()=>{
 const c=load();vm.runInContext(source,c);
 c.r={incoming:true,until:Date.now()+120000,auth:true,remoteId:'gl2-abc',pub:'previous public key',key:'ab'.repeat(32),local:false};
 c.candidate={auth:true,remoteId:'gl2-abc',incoming:true,local:false};
 vm.runInContext('recovery=r',c);
 assert.equal(vm.runInContext('recoveryCandidate(candidate)',c),true);
 assert.equal(c.candidate.expectedPub,c.r.pub);
 assert.equal(c.candidate.resumeKey,c.r.key);
 c.candidate={...c.candidate,remoteId:'wrong'};
 assert.equal(vm.runInContext('recoveryCandidate(candidate)',c),false);
 c.candidate.remoteId=c.r.remoteId;c.r.until=Date.now()-1;
 assert.equal(vm.runInContext('recoveryCandidate(candidate)',c),false);
 vm.runInContext('clearRecovery()',c);
 assert.equal(vm.runInContext('recoveryCandidate(candidate)',c),false);
});
test('local channel recovery binds session identifiers',async()=>{
 const c=load();vm.runInContext(source,c);
 c.a={resumeKey:'ab'.repeat(32),challenge:'cd'.repeat(32),local:true,id:'one'};
 c.b={...c.a,id:'two'};
 assert.notEqual(await vm.runInContext('resumeProof(a,"receiver")',c),await vm.runInContext('resumeProof(b,"receiver")',c));
});
test('automatic receiver recovery preserves the same file budget object',()=>{
 const c=load();vm.runInContext(source,c);
 c.budget={remaining:9_000_000};
 c.r={incoming:true,until:Date.now()+120000,auth:true,remoteId:'gl2-abc',pub:'public',key:'ab'.repeat(32),local:false,fileBudget:c.budget};
 c.candidate={auth:true,remoteId:'gl2-abc',incoming:true,local:false};
 vm.runInContext('recovery=r',c);
 assert.equal(vm.runInContext('recoveryCandidate(candidate)',c),true);
 assert.equal(c.candidate.fileBudget,c.budget);
});
test('cancel clears pending automatic retries and retains no consent',()=>{
 const c=load();vm.runInContext(source,c);
 c.events=[]; c.add=x=>c.events.push(x);
 vm.runInContext('recovery={incoming:false,until:Date.now()+120000,attempt:0};scheduleRecovery();intentionalStop("Cancelled")',c);
 assert.equal(vm.runInContext('recovery',c),null);
 assert.equal(vm.runInContext('recoveryTimer',c),null);
 assert.deepEqual(c.events,['Cancelled']);
});
