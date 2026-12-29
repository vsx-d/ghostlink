// Generate once and shift the texture in discrete steps, without a render loop.
(function phosphorGrain(){
  const tile=document.createElement("canvas");
  const w=tile.width=373,h=tile.height=313;
  const g=tile.getContext("2d"),img=g.createImageData(w,h);
  for(let y=0;y<h;y++){
    const stripe=(Math.random()-.5)*32;
    for(let x=0;x<w;x++){
      const i=(y*w+x)*4;
      const n=(Math.random()+Math.random()-1)*128+stripe;
      const k=n>0?1:0;
      img.data[i]=k*255;img.data[i+1]=k*247;img.data[i+2]=k*228;
      img.data[i+3]=Math.abs(n)*(k?1.14:2.25);
    }
  }
  g.putImageData(img,0,0);
  $("noise").style.backgroundImage="url("+tile.toDataURL()+")";
})();
// Decorative scans are drawn locally. They do not represent a user's biometrics.
function drawPlates(){
  const g=$("print").getContext("2d"), h=$("motion").getContext("2d");
  const ink="#f5d4a3";
  let seed=51;
  const jitter=()=>((seed=seed*16807%2147483647)/2147483647);
  g.strokeStyle=ink;
  for(const x of [6,234])for(const y of [6,218]){
    g.lineWidth=2;g.beginPath();g.moveTo(x+(x<10?20:-20),y);g.lineTo(x,y);g.lineTo(x,y+(y<10?20:-20));g.stroke()
  }
  g.translate(120,114);g.rotate(.105);
  for(let r=3;r<74;r+=2.7){
    g.beginPath();g.lineWidth=1.2+jitter()*.9;
    for(let i=0;i<=360;i++){
      const t=i*Math.PI/180, a=r+Math.sin(3*t+r*.07)*1.9+Math.cos(5*t+r*.12)*1.4+jitter()*.45;
      const x=a*Math.cos(t)*(1+.1*Math.sin(t)), y=a*1.32*Math.sin(t)+Math.sin(r*.06)*7;
      if(!i||jitter()<.033)g.moveTo(x,y);else g.lineTo(x,y);
    }
    g.stroke()
  }
  h.lineJoin=h.lineCap="round";h.fillStyle=h.strokeStyle=ink;
  function stroke(w,pts){
    h.lineWidth=w;h.beginPath();pts.forEach(([x,y],i)=>i?h.lineTo(x,y):h.moveTo(x,y));h.stroke()
  }
  stroke(23,[[121,39],[113,68]]);
  stroke(28,[[91,144],[85,203],[37,257]]);
  stroke(31,[[94,141],[137,200],[151,265]]);
  stroke(13,[[148,274],[177,274]]);stroke(14,[[33,259],[43,279]]);
  stroke(40,[[105,75],[93,145]]);stroke(26,[[115,83],[98,136]]);
  stroke(16,[[112,71],[139,126],[172,144]]);
  stroke(18,[[103,68],[67,103],[48,145]]);
  h.beginPath();h.ellipse(125,34,20,25,.25,0,Math.PI*2);h.fill();
  const frame=h.getImageData(0,0,200,298);h.clearRect(0,0,200,298);
  for(let y=0;y<298;y++){
    const d=y%9<2?Math.floor(jitter()*32):0;
    for(let x=0;x<200;x++){
      if(frame.data[(200*y+x)*4+3]<64)continue;
      h.globalAlpha=.48+jitter()*.52;
      if(jitter()>.21)h.fillRect(x-d,y,1,1);
      if(jitter()>.81)h.fillRect(x-jitter()*110,y,2,1)
    }
  }
}
drawPlates();

// A short luminance dip, then static. Only the two display overlays animate.
(function phosphorPulse(){
  const reduce=matchMedia("(prefers-reduced-motion: reduce)");
  const glass=$("crt"),noise=$("noise");
  let timer,dim,burst;
  function pause(){
    clearTimeout(timer);dim?.cancel();burst?.cancel();
  }
  function cycle(){
    if(document.hidden||reduce.matches||!glass.animate)return;
    dim=glass.animate([
      {backgroundColor:"rgba(0,0,0,0)",offset:0},
      {backgroundColor:"rgba(0,0,0,.14)",offset:.17},
      {backgroundColor:"rgba(0,0,0,.025)",offset:.44},
      {backgroundColor:"rgba(0,0,0,.08)",offset:.71},
      {backgroundColor:"rgba(0,0,0,0)",offset:1}
    ],{duration:225,easing:"linear"});
    burst=noise.animate([
      {opacity:.13,offset:0},{opacity:.38,offset:.08},
      {opacity:.27,offset:.37},{opacity:.22,offset:.57},{opacity:.13,offset:1}
    ],{duration:490,delay:222,easing:"linear"});
    timer=setTimeout(cycle,9500+Math.random()*7800);
  }
  function resume(){
    pause();
    if(!document.hidden&&!reduce.matches)timer=setTimeout(cycle,1100);
  }
  document.addEventListener("visibilitychange",resume);
  reduce.addEventListener?.("change",resume);resume();
})();


