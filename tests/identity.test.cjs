const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
global.window=global;
global.location={origin:'https://vsx-d.github.io',pathname:'/ghostlink/'};
vm.runInThisContext(fs.readFileSync('identity.js','utf8'));
vm.runInThisContext(fs.readFileSync('vendor/qr.js','utf8'));
const GI=global.GLIdentity;
const b64=b=>Buffer.from(b).toString('base64url');
async function key(){
 const k=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
 const pub=b64(await crypto.subtle.exportKey('raw',k.publicKey));
 return {...k,pub,id:await GI.idFor(pub)};
}
const sdp=(v)=>({sdp:'v=0\r\na=fingerprint:sha-256 '+Array(32).fill(v).join(':')+'\r\n'});
test('persistent identity format and non-exportable private key',async()=>{
 const k=await key();
 assert.match(k.id,/^gl2-[a-f0-9]{64}$/);
 assert.equal(k.privateKey.extractable,false);
 assert.equal(await GI.idFor(k.pub),k.id);
 await assert.rejects(crypto.subtle.exportKey('pkcs8',k.privateKey));
 await assert.rejects(GI.idFor('x'.repeat(87)));
});
test('mutual proof, replay, wrong key and fingerprint substitution',async()=>{
 const a=await key(),b=await key(),attacker=await key();
 const ah=GI.hello(a),bh=GI.hello(b);
 const ap={localDescription:sdp('aa'),remoteDescription:sdp('bb')};
 const bp={localDescription:sdp('bb'),remoteDescription:sdp('aa')};
 const pa=await GI.proof(a,ah,bh,ap),pb=await GI.proof(b,bh,ah,bp);
 assert.equal(await GI.verify(bh,ah,bp,pa.sig),true);
 assert.equal(await GI.verify(ah,bh,ap,pb.sig),true);
 assert.equal(await GI.verify(GI.hello(b),ah,bp,pa.sig),false);
 assert.equal(await GI.verify(bh,{...ah,pub:attacker.pub},bp,pa.sig),false);
 assert.equal(await GI.verify(bh,ah,{...bp,remoteDescription:sdp('cc')},pa.sig),false);
 await assert.rejects(GI.proof(a,ah,bh,{...ap,localDescription:{sdp:''}}));
});
test('contact link and QR generation',async()=>{
 const a=await key(),url=GI.contactURL(a.pub);
 assert.equal(GI.parse(url),a.pub);assert.equal(GI.parse(a.pub),a.pub);
 assert.throws(()=>GI.parse('bad'));
 const qr=new GLQR.QRCode(-1,GLQR.level);qr.addData(url);qr.make();
 assert.ok(qr.getModuleCount()>21);assert.equal(qr.isDark(0,0),true);
});
test('presence proof authenticates key, challenge and transport',async()=>{
 const a=await key(),b=await key(),nonce=GI.presenceNonce();
 const ap={localDescription:sdp('aa'),remoteDescription:sdp('bb')};
 const bp={localDescription:sdp('bb'),remoteDescription:sdp('aa')};
 const sig=await GI.presenceProof(a,nonce,ap);
 assert.equal(await GI.verifyPresence(a.pub,nonce,bp,sig),true);
 assert.equal(await GI.verifyPresence(b.pub,nonce,bp,sig),false);
 assert.equal(await GI.verifyPresence(a.pub,GI.presenceNonce(),bp,sig),false);
 assert.equal(await GI.verifyPresence(a.pub,nonce,{...bp,remoteDescription:sdp('cc')},sig),false);
});
test('bundled QR decoder reads a generated contact URL',async()=>{
 const jsQR=require('../vendor/jsQR.js'),k=await key(),url=GI.contactURL(k.pub);
 const qr=new GLQR.QRCode(-1,GLQR.level);qr.addData(url);qr.make();
 const n=qr.getModuleCount(),scale=6,w=(n+8)*scale,rgba=new Uint8ClampedArray(w*w*4).fill(255);
 for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(qr.isDark(y,x))for(let dy=0;dy<scale;dy++)for(let dx=0;dx<scale;dx++){
  const i=4*((y+4)*scale*w+dy*w+(x+4)*scale+dx);rgba[i]=rgba[i+1]=rgba[i+2]=0;
 }
 assert.equal(jsQR(rgba,w,w).data,url);
});
