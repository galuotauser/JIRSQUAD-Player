"use strict";
const SurfaceUI=(()=>{
  // A pair of low resolution buffers keeps artwork transitions independent of
  // the source size. No animation loop, readback or export of album pixels.
  let previous="",revision=0,front=0;
  async function cover(track){
    const source=coverSource(track);
    const image=source===APP_ART ? $("#visualizer") : $("#npCover");
    if(source===previous)return;
    previous=source;
    const ticket=++revision;
    try{
      const art=image.getAttribute("src")===source ? image : new Image();
      if(art!==image)art.src=source;
      await art.decode();
      if(ticket!==revision)return;
      const buffers=$$("#ambient canvas");
      const next=buffers[1-front];
      const ctx=next.getContext("2d");
      ctx.clearRect(0,0,next.width,next.height);
      // Filter the tiny buffer once instead of blurring two window-sized layers.
      ctx.filter="blur(1.9px) saturate(1.25)";
      ctx.drawImage(art,0,0,next.width,next.height);
      next.classList.add("visible");
      buffers[front].classList.remove("visible");
      front=1-front;
    }catch{
      if(ticket===revision && source!==APP_ART)cover(null);
    }
  }

  // Only the local accent follows the pointer. The panel and text stay still.
  function cursorAccent(){
    let frame=0,active=null,x,y;
    function reset(){
      if(frame)cancelAnimationFrame(frame);
      frame=0;
      active?.classList.remove("lit");
      active=null;
    }
    function paint(){
      frame=0;
      if(!active?.isConnected || motionLimited()){reset();return;}
      const rect=active.getBoundingClientRect();
      active.style.setProperty("--px",Math.round(x-rect.left+active.scrollLeft)+"px");
      active.style.setProperty("--py",Math.round(y-rect.top+active.scrollTop)+"px");
      active.classList.add("lit");
    }
    document.addEventListener("pointermove",e=>{
      if(motionLimited() || e.pointerType==="touch"){reset();return;}
      const next=e.target.closest?.(".surface");
      if(active!==next){reset();active=next;}
      if(!active)return;
      x=e.clientX;y=e.clientY;
      if(!frame)frame=requestAnimationFrame(paint);
    },{passive:true});
    document.addEventListener("pointerleave",reset);
    document.addEventListener("pointercancel",reset);
    window.addEventListener("blur",reset);
    reduceMotion.addEventListener("change",reset);
    $("#gameMode").addEventListener("change",reset);
  }

  function init(){
    const layout=$("#mixLayout");
    function setLayout(cards){
      $("#view-home").classList.toggle("show-sleeves",cards);
      const label=cards?"Показать списком":"Показать обложки";
      layout.title=label;
      layout.setAttribute("aria-label",label);
      layout.setAttribute("aria-pressed",cards);
    }
    setLayout(!!uiSettings.waveCards);
    layout.onclick=()=>{
      uiSettings.waveCards=!uiSettings.waveCards;
      setLayout(uiSettings.waveCards);
      persistUi();
    };
    $("#shelf").addEventListener("toggle",e=>{
      if(e.newState==="open")$("#shelf .active")?.scrollIntoView({block:"nearest"});
    });
    cursorAccent();
  }
  return {init,cover};
})();
