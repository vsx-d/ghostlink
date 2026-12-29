// Local decoder, with no camera frames leaving the browser.
window.GLScanner=(()=>{
  let stream=null,serial=0,clock=null,claimed=false,reading=false;
  const $=id=>document.getElementById(id);
  const stop=()=>{
    serial++;clearTimeout(clock);clock=null;reading=false;
    if(stream){for(const track of stream.getTracks())track.stop();stream=null}
    const v=$("scanner-video");v.pause();v.srcObject=null;v.hidden=true;
  };
  function decode(source,w,h,max){
    if(!w||!h)return null;
    const scale=Math.min(1,max/Math.max(w,h)), canvas=$("scanner-canvas");
    canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
    const ctx=canvas.getContext("2d",{willReadFrequently:true});
    ctx.drawImage(source,0,0,canvas.width,canvas.height);
    const im=ctx.getImageData(0,0,canvas.width,canvas.height);
    return window.jsQR(im.data,im.width,im.height,{inversionAttempts:"attemptBoth"})?.data||null;
  }
  function init(onResult){
    const dlg=$("scanner-dialog"),video=$("scanner-video"),msg=$("scanner-status");
    function text(s){msg.textContent=s}
    async function accept(value){
      if(claimed||!dlg.open)return false;
      try{
        const pub=GLIdentity.parse(value);await GLIdentity.idFor(pub);
        if(claimed||!dlg.open)return false;
        claimed=true;stop();dlg.close();await onResult(pub);return true;
      }catch{text("Not a valid GHOSTLINK identity. Try another QR.");return false}
    }
    async function start(){
      stop();claimed=false;const run=serial;
      if(!navigator.mediaDevices?.getUserMedia){text("Camera unavailable. Choose an image instead.");return}
      text("Requesting camera access…");
      try{
        const s=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:"environment"}}});
        if(run!==serial||!dlg.open){for(const t of s.getTracks())t.stop();return}
        stream=s;video.srcObject=s;video.hidden=false;await video.play();
        if(run!==serial)return;
        text("Align the QR code inside the frame.");
        async function tick(){
          if(run!==serial||!dlg.open)return;
          if(video.readyState>=2&&!reading){
            reading=true;
            try{const data=decode(video,video.videoWidth,video.videoHeight,800);if(data&&await accept(data))return}catch{}finally{reading=false}
          }
          if(run===serial&&dlg.open)clock=setTimeout(tick,240);
        }
        tick();
      }catch{if(run===serial){stop();text("Camera unavailable or permission denied. Choose an image instead.")}}
    }
    $("scan-qr").onclick=()=>{if(dlg.open)return;claimed=false;text("Choose a camera or image.");dlg.showModal();start()};
    $("scanner-start").onclick=start;
    $("scanner-file").onchange=async e=>{
      const file=e.target.files?.[0];e.target.value="";
      if(!file||!dlg.open)return;
      stop();claimed=false;const run=serial;
      text("Reading image…");
      let image,url;
      try{
        if(file.size>25*1024*1024)throw Error("Choose an image smaller than 25 MB.");
        if(window.createImageBitmap){try{image=await createImageBitmap(file)}catch{}}
        if(!image){url=URL.createObjectURL(file);image=new Image();image.src=url;await image.decode()}
        if(run!==serial||!dlg.open)return;
        const data=decode(image,image.width||image.naturalWidth,image.height||image.naturalHeight,1600);
        if(!data)text("No QR found. Try a clearer image.");
        else await accept(data);
      }catch(e){if(run===serial)text(e.message||"Could not read the image.")}
      finally{image?.close?.();if(url)URL.revokeObjectURL(url)}
    };
    $("scanner-close").onclick=()=>dlg.close();
    dlg.addEventListener("close",stop);
    document.addEventListener("visibilitychange",()=>{if(document.hidden&&dlg.open){stop();text("Camera paused. Tap Start camera to resume.")}});
    window.addEventListener("pagehide",stop);
  }
  return {init};
})();
