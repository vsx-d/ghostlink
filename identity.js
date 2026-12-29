// Browser-local permanent identities. Private signing keys are non-extractable.
window.GLIdentity = (() => {
  const enc = new TextEncoder();
  const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
  const un64 = s => Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")), c=>c.charCodeAt(0));
  const algo = {name:"ECDSA",namedCurve:"P-256"};
  const sigAlgo = {name:"ECDSA",hash:"SHA-256"};
  function dbOpen(){
    return new Promise((resolve,reject)=>{
      const r=indexedDB.open("ghostlink-identity-v1",1);
      r.onupgradeneeded=()=>r.result.createObjectStore("identity");
      r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error("Identity storage blocked"));
    });
  }
  async function identity(){
    const db=await dbOpen();
    try{
      const candidate=await crypto.subtle.generateKey(algo,false,["sign","verify"]);
      // Atomic read-or-create, including when two tabs start concurrently.
      const keys=await new Promise((resolve,reject)=>{
        const tx=db.transaction("identity","readwrite"), store=tx.objectStore("identity"), r=store.get("keys");
        let result;
        r.onsuccess=()=>{result=r.result||candidate;if(!r.result)store.add(candidate,"keys")};
        tx.oncomplete=()=>resolve(result);tx.onabort=tx.onerror=()=>reject(tx.error);
      });
      const pub=b64(await crypto.subtle.exportKey("raw",keys.publicKey));
      return {...keys,pub,id:await idFor(pub)};
    }finally{db.close()}
  }
  // Read a pre-existing identity without generating a key or changing modes.
  async function storedPublicKey(){
    const db=await dbOpen();
    try{
      const keys=await new Promise((resolve,reject)=>{
        const r=db.transaction("identity","readonly").objectStore("identity").get("keys");
        r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
      });
      return keys?b64(await crypto.subtle.exportKey("raw",keys.publicKey)):null;
    }finally{db.close()}
  }
  async function publicKey(pub){
    if(typeof pub!=="string"||!/^[A-Za-z0-9_-]{87}$/.test(pub))throw Error("Invalid public key");
    const raw=un64(pub);
    if(raw.length!==65||raw[0]!==4||b64(raw)!==pub)throw Error("Invalid public key");
    return crypto.subtle.importKey("raw",raw,algo,true,["verify"]);
  }
  async function idFor(pub){
    await publicKey(pub);
    return "gl2-"+Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",un64(pub))),b=>b.toString(16).padStart(2,"0")).join("");
  }
  function fingerprints(desc){
    const values=[...(desc?.sdp||"").matchAll(/^a=fingerprint:sha-256 ([0-9A-Fa-f:]+)\r?$/gm)].map(m=>m[1].toLowerCase());
    const unique=[...new Set(values)];
    if(unique.length!==1||!/^([0-9a-f]{2}:){31}[0-9a-f]{2}$/.test(unique[0]))throw Error("Missing or ambiguous DTLS fingerprint");
    return unique[0];
  }
  // The sender signs both endpoints' fingerprints, identities and fresh nonces.
  // This prevents forwarding a proof onto a different WebRTC connection.
  function transcript(own,other,local,remote){
    return enc.encode(JSON.stringify(["GHOSTLINK-auth-v1",own.pub,other.pub,own.nonce,other.nonce,local,remote]));
  }
  function hello(identity){return {gl:"id-hello",pub:identity.pub,nonce:b64(crypto.getRandomValues(new Uint8Array(32)))}}
  async function proof(identity,own,other,pc){
    return {gl:"id-proof",sig:b64(await crypto.subtle.sign(sigAlgo,identity.privateKey,transcript(own,other,fingerprints(pc.localDescription),fingerprints(pc.remoteDescription))))};
  }
  async function verify(own,other,pc,sig){
    if(typeof sig!=="string"||!/^[A-Za-z0-9_-]{86}$/.test(sig))return false;
    return crypto.subtle.verify(sigAlgo,await publicKey(other.pub),un64(sig),transcript(other,own,fingerprints(pc.remoteDescription),fingerprints(pc.localDescription)));
  }
  const presenceNonce=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
  const validPresenceNonce=n=>typeof n==="string"&&/^[A-Za-z0-9_-]{43}$/.test(n);
  function presenceTranscript(pub,nonce,local,remote){
    if(!validPresenceNonce(nonce))throw Error("Invalid presence nonce");
    return enc.encode(JSON.stringify(["GHOSTLINK-presence-v1",pub,nonce,local,remote]));
  }
  async function presenceProof(identity,nonce,pc){
    return b64(await crypto.subtle.sign(sigAlgo,identity.privateKey,presenceTranscript(identity.pub,nonce,fingerprints(pc.localDescription),fingerprints(pc.remoteDescription))));
  }
  async function verifyPresence(pub,nonce,pc,sig){
    if(typeof sig!=="string"||!/^[A-Za-z0-9_-]{86}$/.test(sig))return false;
    return crypto.subtle.verify(sigAlgo,await publicKey(pub),un64(sig),presenceTranscript(pub,nonce,fingerprints(pc.remoteDescription),fingerprints(pc.localDescription)));
  }
  const contactURL=pub=>(/^https?:$/.test(location.protocol)||(!location.protocol&&/^https?:/.test(location.origin))
    ?location.origin+location.pathname:"https://vsx-d.github.io/ghostlink/")+"#contact="+pub;
  function parse(value){
    const s=value.trim();
    if(s.length>2048)throw Error("Invalid contact");
    const pub=s.match(/^[A-Za-z0-9_-]{87}$/)?.[0]||s.match(/#contact=([A-Za-z0-9_-]{87})$/)?.[1];
    if(!pub)throw Error("Paste a GHOSTLINK contact link or public key.");
    return pub;
  }
  return {identity,storedPublicKey,idFor,hello,proof,verify,presenceNonce,validPresenceNonce,presenceProof,verifyPresence,contactURL,parse};
})();
