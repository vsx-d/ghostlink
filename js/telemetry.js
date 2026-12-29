let samples = [], pings = new Map(), pingId = 0, lastPong = 0;
function plot() {
  const open = !!(linked()), n = samples.length;
  const top = Math.max(50, Math.ceil(Math.max(0, ...samples) * 1.2 / 50) * 50);
  for (const el of [$("wave"), $("wave2")]) {
    if (!el.offsetParent) continue;
    const g = el.getContext("2d"), w = el.width, h = el.height;
    g.clearRect(0, 0, w, h);
    if(!n && el.id==="wave")continue;
    g.fillStyle = "#746849";
    for (let x = 0; x < w; x += w / (el.id==="wave"?12:28)) g.fillRect(x, 0, 1, h);
    for (let y = 0; y < h; y += h / 5) g.fillRect(0, y, w, 1);
    g.fillStyle = g.strokeStyle = "#E8C99B"; g.lineWidth = 2;
    g.font = (el.id === "wave2" ? 24 : 14) + "px GL, monospace";
    if (!n) { g.fillStyle="#d6c095";g.fillRect(0,h/2,w,2); g.fillRect(w-7,h/2-2,6,6);continue; }
    g.textAlign = "left"; g.fillText(top + " ms", 4, el.id === "wave2" ? 22 : 13);
    g.beginPath();
    samples.forEach((v, i) => { const x = (60 - n + i) * (w - 4) / 59 + 2, y = h - 3 - v / top * (h - 6); i ? g.lineTo(x, y) : g.moveTo(x, y); if (n === 1) g.fillRect(x - 3, y - 3, 6, 6); });
    g.stroke();
  }
  const fmt = v => n ? Math.round(v) + " ms" : "--";
  const fresh = n && performance.now() - lastPong < 5000;
  $("cur_").textContent = $("rtt").textContent = fresh ? fmt(samples[n - 1]) : "--";
  $("min_").textContent = fmt(Math.min(...samples));
  $("avg_").textContent = fmt(samples.reduce((a, b) => a + b, 0) / n);
  $("max_").textContent = fmt(Math.max(...samples));
}
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&linked())conn.connectedAt=performance.now()});
function resetRtt() { samples = []; pings.clear(); lastPong=0; plot(); }

async function refreshFileRoute(c){
 if(!c?.accepted)return;
 if(c.local){terminalFiles.setRoute(c,"local");return}
 const run=c.statsRun=(c.statsRun||0)+1;
 let route="unknown";
 try{if(c.pc&&["connected","completed"].includes(c.pc.iceConnectionState))route=GLRelay.selectedRoute(await c.pc.getStats())}catch{}
 if(conn!==c||run!==c.statsRun)return;
 if(c.pc&&!["connected","completed"].includes(c.pc.iceConnectionState))route="unknown";
 $("route").textContent=route==="relay"?"Relayed":route==="direct"?"Direct":"Checking";
 terminalFiles.setRoute(c,route);
}
setInterval(async()=>{
  $("clock").textContent=stamp();
  $("up").textContent=new Date(since?Date.now()-since:0).toISOString().slice(11,19);
  if(!$("credits").hidden)syncCounters();
  if(!linked())return;
  const c=conn,now=performance.now();
  if(!document.hidden&&now-(lastPong||c.connectedAt)>30000&&now-c.connectedAt>30000)return lost(c,"Peer stopped responding.");
  pings.forEach((t,id)=>{if(now-t>5000)pings.delete(id)});
  pings.set(++pingId,now);try{c.send({gl:"ping",id:pingId})}catch{return lost(c,"Link closed.")}plot();
  refreshFileRoute(c);
},1000);
function syncCounters(){
  for(const k of ["up","tx","rx"])$("profile-"+k).textContent=$(k).textContent;
}
