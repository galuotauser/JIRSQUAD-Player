"use strict";
const Studio = (() => {
  // base, sidebar, cards, raised surfaces, outline, primary, secondary, text, secondary text
  const mono=["AMOLED","#000000","#050505","#0c0c0e","#18181b","#343438","#ff995e","#ff995e","#f6f6f8","#a0a1a8"];
  let inkColor=mono[8], palette=mono, signature="", nativeColor="";
  const icon=playing=>'<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">'+
    (playing?'<rect x="5" y="4" width="5" height="16" rx="1.5"/><rect x="14" y="4" width="5" height="16" rx="1.5"/>':
    '<path d="M6 4.7A1.5 1.5 0 0 1 8.3 3.4l12 7.3a1.5 1.5 0 0 1 0 2.6l-12 7.3A1.5 1.5 0 0 1 6 19.3Z"/>')+'</svg>';
  let buttonTimer=0;
  function buttons(changing=false){
    clearTimeout(buttonTimer);
    // Don't flash the play glyph for the tiny silent gap between tracks.
    if(changing && !state.playing && !motionLimited() && $("#playBtn").classList.contains("playing-now")){
      buttonTimer=setTimeout(()=>buttons(),170);
      return;
    }
    for(const b of [$("#playBtn"),$("#fsPlayBtn")]){
      if(!b.childElementCount)b.innerHTML=icon(false)+icon(true);
      b.classList.toggle("playing-now",!!state.playing);
      b.setAttribute("aria-label",state.playing?"Пауза":"Играть");
    }
  }
  async function windowAction(action) {
    try {
      const wasMini=document.body.classList.contains("mini-mode");
      const result=await desktop("window",{action,pinned:!!uiSettings.miniPinned,anchor:uiSettings.miniAnchor});
      document.body.classList.toggle("mini-mode",!!result.mini);
      document.body.classList.toggle("app-fullscreen",result.fullscreen);
      $("#miniPin").setAttribute("aria-pressed",!!result.pinned);
      if(action==="mini-pin" && result.mini){uiSettings.miniPinned=!!result.pinned;persistUi();}
      if(wasMini!==!!result.mini){
        if(result.mini){
          $("#trackMenu").hidePopover();$("#shelf").hidePopover();$("#lookDock").hidePopover();
          setPlayerPanel();
          closeFs();$("#miniRestore").focus({preventScroll:true});
        }else $("#miniBtn").focus({preventScroll:true});
        Score.mini();
      }
      $("#windowBar").classList.toggle("maximized",result.maximized);
      restartVisuals();
      return result;
    } catch (e) {toast(e.message);}
  }
  function label(name) {
    $("#windowLabel").textContent=({home:"Главная",search:"Поиск",spotify:"Spotify",find:"Найти запись",services:"Настройки",library:"Вся медиатека",liked:"Понравившиеся",
      playlist:"Плейлист",album:"Альбом",artists:"Исполнители",artist:"Исполнитель",local:"Мои файлы",history:"Недавние"})[name]||"";
  }
  function setTokens(accent,mode){
    const scheme=Focus.mode(mode);
    palette=Focus.palette(accent,scheme);
    inkColor=palette[7];
    const body=document.body;
    if(body.dataset.scheme!==scheme || body.dataset.font!==Focus.fixed.font)
      Object.assign(body.dataset,{scheme,font:Focus.fixed.font,theme:scheme==="light"?"paper":"graphite"});
    ["bg","bg2","panel","panel2","border","accent","accent2","text","muted"]
      .forEach((key,i)=>body.style.setProperty("--"+key,palette[i+1]));
    Focus.apply(accent,inkColor);
  }
  {
    let old;
    try{old=JSON.parse(localStorage.getItem("nw_ui"));}catch{}
    const saved=Focus.settings(old);
    setTokens(saved.uiAccent,saved.colorMode);
    document.body.classList.toggle("game-mode",!!saved.game);
    document.body.dataset.motion=saved.motion;
    const launch=document.getElementById("launch");
    launch.querySelector("img").decode().then(()=>launch.classList.add("loaded"),()=>launch.remove());
  }
  function appearance(preview=false){
    setTokens(uiSettings.uiAccent,uiSettings.colorMode);
    if(preview)return;
    const colors=palette.slice(1).join("");
    if(nativeColor!==colors){
      nativeColor=colors;
      desktop("window",{action:"palette",color:palette[5],canvas:palette[1],panel:palette[3],hover:palette[4],accent:palette[7],text:palette[8],muted:palette[9]}).catch(()=>{});
    }
    // Reading canvas dimensions here would synchronously lay out the entire theme.
    if(!Score.sleeping())requestAnimationFrame(drawProgress);
  }
  function sync(){
    const t=state.current, wrap=$("#waveArtwork");
    const inMix=!!(state.waveActive && t);
    Cinema.queueCover(t);
    show("#waveArtwork",inMix);
    show("#visualizer",!inMix);
    $(".hero").classList.toggle("mix-active",inMix);
    if(!t){signature="";return;}
    const now=key(t)+"@"+coverSource(t);
    if(signature===now)return;
    signature=now;
    wrap.innerHTML=coverImg(t,"wave-picture",true);
    wrap.title=t.title+" · "+t.artist;
    clearBeat();
  }
  function surface(cv,ceiling=2,ribbon=null) {
    if(ribbon?.frame && ribbon.dpr===devicePixelRatio){
      const {ctx,w,h}=ribbon.frame;
      ctx.clearRect(0,0,w,h);
      return ribbon.frame;
    }
    const w=cv.clientWidth,h=cv.clientHeight;
    if(!w||!h) return null;
    const box=cv.closest(".transport-rail") ? cv.getBoundingClientRect() : {width:w,height:h};
    const dpr=Math.min(devicePixelRatio||1,ceiling);
    const width=Math.round(box.width*dpr),height=Math.round(box.height*dpr);
    if(!width||!height)return null;
    const ctx=cv.getContext("2d");
    if(cv.width!==width||cv.height!==height){
      cv.width=width;cv.height=height;
    }
    ctx.setTransform(cv.width/w,0,0,cv.height/h,0,0);
    ctx.clearRect(0,0,w,h);
    const frame={ctx,w,h};
    if(ribbon){ribbon.frame=frame;ribbon.dpr=devicePixelRatio;}
    return frame;
  }
  const lastProgress=new WeakMap();
  const ribbons=new WeakMap();
  function drawRibbon(bar,ratio,pr){
    if(["line","pulse"].includes(document.body.dataset.seek))return;
    const ribbon=ribbons.get(bar);
    if(!ribbon || Score.sleeping())return;
    const frame=surface(ribbon.canvas,2,ribbon);
    if(!frame)return;
    if(Listening.bars(frame,ratio,pr))return;
    const {ctx,w,h}=frame;
    const drag=bar.classList.contains("scrubbing");
    const motion=!motionLimited() && !Score.restrained();
    const now=performance.now(),dt=Math.min(.034,(now-ribbon.last)/1000);
    ribbon.last=now;
    const target=motion && pr.seekable ? (drag ? 1.65 : state.playing ? 1 : ribbon.hover ? .65 : 0) : 0;
    if(!motion || ribbon.sequence!==playSequence){
      ribbon.sequence=playSequence;
      ribbon.position=ratio;
      ribbon.velocity=0;
      ribbon.energy=target;
    }
    ribbon.velocity=(ribbon.velocity+(ratio-ribbon.position)*210*dt)*Math.exp(-20*dt);
    ribbon.position+=ribbon.velocity*dt;
    ribbon.energy+=(target-ribbon.energy)*Math.min(1,dt*9);
    const energy=ribbon.energy;
    const light=document.body.dataset.scheme==="light";
    const head=1+Math.max(0,Math.min(1,ribbon.position))*(w-2);
    const scale=Math.min(1,h/78),y=h*.58,t=now/1000;
    const width=Math.min(1,w/340);
    const lift=x=>{
      const d=(x-head)/width;
      const bell=Math.exp(-((d/36)**2));
      return y+scale*energy*(-bell*(9.8+1.2*Math.sin(t*2.7))+
        Math.sin(d*.12-t*5)*Math.exp(-Math.abs(d)/45)*1.6);
    };
    const line=(end,color,weight)=>{
      ctx.beginPath();ctx.moveTo(1,lift(1));
      for(let x=Math.max(2,head-160*width);x<Math.min(end,head+160*width);x+=1.3)ctx.lineTo(x,lift(x));
      ctx.lineTo(end,lift(end));
      ctx.strokeStyle=color;ctx.lineWidth=weight;ctx.lineCap="round";ctx.stroke();
    };
    const steps=w<250?20:40;
    for(let i=0;i<=steps;i++){
      const x=1+(w-2)*i/steps;
      ctx.fillStyle=light?"#34343d":x<head?"#babac1":"#929299";
      ctx.globalAlpha=i%5===0 ? .58 : .27;
      ctx.fillRect(x,y+15*scale,1,Math.max(1,(i%5===0?5:3)*scale));
    }
    ctx.globalAlpha=1;
    line(w-1,light?"#33343c40":"#ffffff34",1.8);
    if(pr.dur){
      const trail=ctx.createLinearGradient(0,0,head,0);
      trail.addColorStop(0,light?"#888891":"#86868e");
      trail.addColorStop(.7,light?"#575761":"#c3c3ca");
      trail.addColorStop(1,light?"#24242d":"#fff");
      line(head,trail,2.4);
      const left=Math.max(1,head-(75+energy*12)*width),right=Math.min(w-1,head+44*width);
      const thickness=x=>Math.exp(-(((x-head)/(23*width))**2))*(3+energy*4)*Math.max(.55,scale);
      ctx.beginPath();
      for(let x=left;x<=right;x++)ctx.lineTo(x,lift(x)-thickness(x));
      for(let x=right;x>=left;x--)ctx.lineTo(x,lift(x)+thickness(x)*.6);
      ctx.closePath();
      const metal=ctx.createLinearGradient(0,y-27*scale,0,y+13*scale);
      metal.addColorStop(0,light?"#23232a":"#fff");
      metal.addColorStop(.28,light?"#46464f":"#fff");
      metal.addColorStop(.52,light?"#9797a0":"#b3b3bb");
      metal.addColorStop(.7,light?"#3d3d44":"#f1f1f3");
      metal.addColorStop(1,light?"#15151b":"#606068");
      ctx.fillStyle=metal;ctx.shadowColor="#ffffff55";ctx.shadowBlur=energy*6*scale;
      ctx.fill();ctx.shadowBlur=0;
      const needle=lift(head),size=Math.max(5,9*scale);
      ctx.strokeStyle=light?"#111118":"#fff";ctx.lineWidth=1.5;
      ctx.beginPath();ctx.moveTo(head,Math.max(1,needle-size));ctx.lineTo(head,needle+size);ctx.stroke();
    }
    if(!ribbon.pending && motion && (!state.playing || state.sdkActive) &&
       (target>0 || Math.abs(energy-target)>.01 || Math.abs(ribbon.position-ratio)*w>.2 || Math.abs(ribbon.velocity)*w>1)){
      ribbon.pending=requestAnimationFrame(()=>{
        ribbon.pending=0;
        if(!Score.sleeping())drawProgress();
      });
    }
  }
  function progress(bar,ratio,pr,current,duration){
    const value=String(Math.round(ratio*100));
    const description=current+" из "+duration;
    const disabled=pr.seekable?"false":"true";
    const old=lastProgress.get(bar);
    if(!window.MobileAudio)drawRibbon(bar,ratio,pr);
    if(old?.ratio!==ratio){
      bar.style.setProperty("--seek-ratio",ratio.toFixed(5));
      bar.style.setProperty("--seek-position",(ratio*100).toFixed(3)+"%");
    }
    if(old?.value!==value)bar.setAttribute("aria-valuenow",value);
    if(old?.text!==description)bar.setAttribute("aria-valuetext",description);
    if(old?.disabled!==disabled)bar.setAttribute("aria-disabled",disabled);
    if(!old||old.ratio!==ratio||old.text!==description||old.disabled!==disabled)
      lastProgress.set(bar,{ratio,value,text:description,disabled});
  }
  function drawProgress(){
    const pr=displayProgress(), ratio=pr.dur?Math.max(0,Math.min(1,pr.cur/pr.dur)):0;
    const current=fmt(pr.cur),duration=fmt(Math.round(pr.dur));
    Atlas.progress(ratio);
    if($("#fsView").classList.contains("hidden"))progress($("#waveBar"),ratio,pr,current,duration);
    else progress($("#fsBar"),ratio,pr,current,duration);
    for(const id of ["#curTime","#fsCur"])if($(id).textContent!==current)$(id).textContent=current;
    for(const id of ["#durTime","#fsDur"])if($(id).textContent!==duration)$(id).textContent=duration;
  }
  let last=0, stars=[];
  function clearBeat(fade=false){
    Score.release(fade);
    if(!stars.length)return;
    stars=[];last=0;
    const cv=$("#fsStars");cv.getContext("2d").clearRect(0,0,cv.width,cv.height);
  }
  function particles(ts,pulse){
    const c=surface($("#fsStars"),1);if(!c)return;
    const {ctx,w,h}=c;
    if(pulse && ts-last>260 && stars.length<10){
      last=ts;
      for(let i=0;i<4;i++){
        const angle=Math.random()*Math.PI*2, x=Math.cos(angle),y=Math.sin(angle);
        stars.push({x,y,r:0.257/Math.max(Math.abs(x),Math.abs(y)),ts,
          life:520+Math.random()*360,size:2+Math.random()*2.7,speed:.09+Math.random()*.06});
      }
    }
    stars=stars.filter(s=>ts-s.ts<s.life);
    for(const s of stars) {
      const p=(ts-s.ts)/s.life, radius=w*(s.r+s.speed*(1-(1-p)**2));
      ctx.save();ctx.translate(w/2+s.x*radius,h/2+s.y*radius);ctx.rotate(p*.9);
      ctx.globalAlpha=.55*Math.min(1,p*9)*(1-p*p);ctx.fillStyle=palette[7];
      ctx.beginPath();
      for(let i=0;i<8;i++){
        const r=s.size*(i%2?.28:1)*(1-p*.45), a=i*Math.PI/4;
        ctx.lineTo(Math.cos(a)*r,Math.sin(a)*r);
      }
      ctx.fill();ctx.restore();
    }
  }
  function beat(ts,spectrum,sampleRate,fftSize,home){
    if(!spectrum || motionLimited() || state.sdkActive){
      if(stars.length || Score.stats().energy)clearBeat();
      return;
    }
    const level=Score.pulse(ts,spectrum,sampleRate,fftSize,home);
    if(!$("#fsView").matches(".hidden,.with-queue") && (stars.length || level>.48)){
      particles(ts,!Score.restrained() && level>.48);
    }
  }
  function init() {
    buttons();
    $("#waveArtwork").onclick=openFs;
    $("#fsRepeatBtn").onclick=()=>$("#repeatBtn").click();
    for(const btn of $$("[data-window]"))btn.onclick=()=>windowAction(btn.dataset.window);
    $("#miniBtn").hidden=!window.chrome?.webview;
    document.addEventListener("keydown",event=>{
      if(event.key==="Escape" && $("dialog[open],:popover-open"))return;
      if (event.key==="Escape" && document.body.classList.contains("mini-mode") && !$("#modalRoot").childElementCount){
        event.preventDefault();event.stopPropagation();windowAction("mini");
      }
      else if(event.key==="F11" && !event.repeat){event.preventDefault();windowAction("fullscreen");}
      else if(event.key==="Escape" && document.body.classList.contains("app-fullscreen") &&
        $("#fsView").classList.contains("hidden") && !$("#modalRoot").childElementCount &&
        $("#eqPanel").classList.contains("hidden") && $("#queueDrawer").classList.contains("hidden")){
        windowAction("fullscreen");
      }
    },true);
    const resize=new ResizeObserver(entries=>{
      for(const {target} of entries){
        const ribbon=ribbons.get(target.closest(".transport-seek"));
        if(ribbon)ribbon.frame=null;
      }
      if(!Score.sleeping())drawProgress();
    });
    for(const bar of [$("#fsBar"),$("#waveBar")]){
      const canvas=bar.querySelector("canvas");
      const ribbon={canvas,position:0,velocity:0,energy:0,last:0,hover:false,pending:0};
      ribbons.set(bar,ribbon);
      bar.addEventListener("pointerdown",()=>bar.classList.remove("settling"));
      bar.addEventListener("pointerup",event=>{
        if(event.button===0 && bar.hasPointerCapture(event.pointerId) && !motionLimited() && document.body.dataset.seek==="pulse")
          bar.classList.add("settling");
      });
      bar.addEventListener("animationend",e=>{if(e.animationName==="seekRelease")bar.classList.remove("settling");});
      resize.observe(canvas);
      bar.addEventListener("pointermove",event=>{
        if(window.MobileAudio)return; // Touch scrubbing already updates the time bubble.
        const pr=displayProgress();
        if(!pr.seekable)return;
        const box=canvas.getBoundingClientRect();
        const x=Math.max(0,Math.min(box.width,event.clientX-box.left));
        ribbon.hover=true;
        bar.dataset.time=fmt(pr.dur*x/box.width);
        bar.style.setProperty("--hover-x",x*canvas.clientWidth/box.width+"px");
        if(!state.playing)drawProgress();
      });
      const leave=()=>{
        ribbon.hover=false;
        delete bar.dataset.time;
        drawProgress();
      };
      bar.addEventListener("pointerleave",leave);
      bar.addEventListener("pointercancel",leave);
      bar.addEventListener("pointerup",event=>{if(event.pointerType!=="mouse")leave();});
      bar.onkeydown=event=>{
        if(event.ctrlKey || event.altKey || event.metaKey ||
           !["ArrowRight","ArrowLeft","ArrowUp","ArrowDown","Home","End","PageUp","PageDown"].includes(event.key))return;
        event.preventDefault();event.stopPropagation();
        const {cur,dur,seekable}=displayProgress();
        const step=/^Page/.test(event.key)?15:5;
        if(seekable)seekToRatio(event.key==="Home"?0:event.key==="End"?1:
          (cur+(/Left|ArrowDown|PageDown/.test(event.key)?-step:step))/dur);
      };
    }
  }
  function restoreColors(){Focus.apply(uiSettings.uiAccent);}
  return {init,buttons,label,icon,sync,appearance,drawProgress,beat,clearBeat,windowAction,restoreColors,
    accent:()=>palette[6],secondary:()=>palette[7]};
})();
