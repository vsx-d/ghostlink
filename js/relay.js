// Private development configuration and per-chat file accounting.
// No TURN credentials are stored, logged, or committed by this module.
(function(root){
"use strict";
const DIRECT_FILE_MAX=200_000_000, RELAY_SESSION_MAX=20_000_000;
function meteredServers(username,credential,region="global"){
 if(!["global","standard"].includes(region)||typeof username!=="string"||typeof credential!=="string"||!username.trim()||!credential.trim()||username.length>256||credential.length>256)throw Error("Enter valid TURN credentials.");
 const host=region+".relay.metered.ca";
 return [{urls:"stun:stun.relay.metered.ca:80"},{urls:[
  "turn:"+host+":80","turn:"+host+":80?transport=tcp","turn:"+host+":443",
  "turn:"+host+":443?transport=tcp","turns:"+host+":443?transport=tcp"
 ],username:username.trim(),credential:credential.trim()}];
}
function selectedRoute(stats){
 if(!stats)return "unknown";
 let selected=[];
 stats.forEach(r=>{if(r.type==="transport"&&r.selectedCandidatePairId)selected.push(r.selectedCandidatePairId)});
 if(!selected.length)stats.forEach(r=>{if(r.type==="candidate-pair"&&r.nominated&&r.state==="succeeded")selected.push(r.id)});
 if(!selected.length)return "unknown";
 let unknown=false;
 for(const id of new Set(selected)){
  const pair=stats.get(id);
  if(!pair||pair.state!=="succeeded"){unknown=true;continue}
  const types=[stats.get(pair.localCandidateId)?.candidateType,stats.get(pair.remoteCandidateId)?.candidateType];
  if(types.includes("relay"))return "relay";
  if(types.some(t=>!["host","srflx","prflx"].includes(t)))unknown=true;
 }
 return unknown?"unknown":"direct";
}
function budget(local=false){
 let route=local?"local":"unknown",everRelay=false,used=0;
 const accepted=new Set();
 const restricted=()=>everRelay||route==="unknown"||route==="relay";
 const remaining=()=>restricted()?Math.max(0,RELAY_SESSION_MAX-used):DIRECT_FILE_MAX;
 return {
  setRoute(next){route=["direct","relay","local"].includes(next)?next:"unknown";if(route==="relay")everRelay=true},
  remaining, restricted,
  reserve(id,size){
   if(typeof id!=="string"||accepted.has(id)||!Number.isSafeInteger(size)||size<0||size>remaining()||remaining()===0)return false;
   if(!Number.isSafeInteger(used+size))return false;
   accepted.add(id);used+=size;return true;
  },
  overBudget:()=>restricted()&&used>RELAY_SESSION_MAX,
  view:()=>({route,restricted:restricted(),used,remaining:remaining(),limit:RELAY_SESSION_MAX})
 };
}
const api={meteredServers,selectedRoute,budget,DIRECT_FILE_MAX,RELAY_SESSION_MAX};
if(typeof module==="object"&&module.exports)module.exports=api;else root.GLRelay=api;
})(typeof window==="object"?window:globalThis);
