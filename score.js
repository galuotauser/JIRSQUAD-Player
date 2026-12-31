"use strict";
/* MACLOURIER · Score. The animation clock never drives playback.
   All time constants below are specified in physical time, not frame counts. */
const ScoreMath=(()=>{
  // Step response of an under-damped oscillator. Sample once for CSS/WAAPI;
  // the compositor interpolates between samples at the display's refresh rate.
  function spring(damping=.78, frequency=10, samples=32){
    const wd=frequency*Math.sqrt(1-damping*damping);
    const points=Array.from({length:samples+1},(_,i)=>{
      if(i===0 || i===samples)return i/samples;
      const t=i/samples;
      return +(1-Math.exp(-frequency*damping*t)*
        (Math.cos(wd*t)+frequency*damping/wd*Math.sin(wd*t))).toFixed(4);
    });
    return "linear("+points.join(",")+")";
  }
  function bass(){
    let last=null, floor=0, previous=0, level=0;
    function reset(){last=null;floor=previous=level=0;}
    function read(ts,spectrum,sampleRate,fftSize){
      if(!spectrum?.length || !(sampleRate>0) || !(fftSize>0)){
        reset();return 0;
      }
      const lo=Math.max(1,Math.ceil(35*fftSize/sampleRate));
      const hi=Math.min(spectrum.length-1,Math.floor(145*fftSize/sampleRate));
      if(hi<lo){reset();return 0;}
      let sum=0;
      for(let i=lo;i<=hi;i++)sum+=spectrum[i]*spectrum[i];
      const energy=Math.sqrt(sum/(hi-lo+1))/255;
      const dt=last===null?16.7:Math.max(0,ts-last);
      last=ts;
      const rise=Math.max(0,energy-previous);
      const onset=energy<.14?0:Math.min(1,Math.max(0,energy-floor-.025)*4.3+rise*2.7);
      previous=energy;
      floor+=(energy-floor)*(1-Math.exp(-dt/(energy>floor?125:90)));
      level=Math.max(onset,level*Math.exp(-dt/137));
      return level<.012?0:level;
    }
    return {read,reset};
  }
  // Estimate frame pressure over a whole second. Hysteresis prevents rapid
  // quality changes; tab switches, window drags and wall-clock gaps are not FPS.
  function governor(){
    let last=0,start=0,n=0,late=0,slow=0,good=0,saver=false,fastest=16.67;
    function reset(){last=start=n=late=slow=good=0;fastest=16.67;}
    function observe(ts){
      const dt=ts-last;
      if(!last || dt>350 || dt<=0){reset();last=start=ts;return saver;}
      last=ts;
      // An isolated early rAF on a 60 Hz panel is not a switch to 240 Hz.
      if(dt>3.5 && dt<fastest)fastest+=(dt-fastest)*.16;
      n++;
      if(dt>Math.max(12,fastest*1.55) || dt>24)late++;
      if(ts-start>=1000){
        const pressure=late/n;
        slow=pressure>.20?slow+1:0;
        good=pressure<.07?good+1:0;
        if(slow>=2)saver=true;
        if(good>=4)saver=false;
        n=late=0;start=ts;fastest=16.67;
      }
      return saver;
    }
    return {observe,reset};
  }
  return {spring,bass,governor};
})();
if(typeof module==="object")module.exports=ScoreMath;

// Keep at most one animation per channel. If a direction is reversed, read
// the visible pose first and then replace the effect, without a playback await.
const Score=(()=>{
  const spring=ScoreMath.spring(), settle=ScoreMath.spring(.87,8.2);
  const out="cubic-bezier(.18,.75,.22,1)";
  const timing={touch:130,menu:190,page:250,disc:375};
  const runs=new Map(), lows=ScoreMath.bass(), pressure=ScoreMath.governor();
  let active=false, nativeVisible=true, economy=false, lastId="", lastArt="", guard=0;
  let homeLight, stageLight, reflection, cursorFrame=0, cursorTime=0;
  let currentArt=null, energy=0, lastDraw=0, returnToWave=false;
  const sleeping=()=>document.hidden||!nativeVisible;
  const allowed=()=>active&&!sleeping()&&!motionLimited();
  const restrained=()=>!!window.MobileAudio||economy||uiSettings.motion==="quiet";
  function stop(channel){
    const run=runs.get(channel);
    if(!run)return;
    runs.delete(channel);
    run.anim.cancel();
    run.clean?.();
  }
  function animate(channel,node,frames,duration,easing=out,clean=null,delay=0){
    stop(channel);
    if(!node || !allowed() || !node.isConnected){clean?.();return;}
    const anim=node.animate(frames,{duration,easing,delay,fill:"backwards"});
    const run={anim,clean};
    runs.set(channel,run);
    const release=()=>{
      if(runs.get(channel)!==run)return;
      runs.delete(channel);clean?.();
    };
    anim.onfinish=anim.oncancel=release;
  }
  // A single shared plate behind the rail's stationary, focusable controls.
  // Read geometry on navigation/resize only. Compositor timelines do the flying.
  let rail, railPlate, railSmear, railBox, railButton;
  const railSelector=":is(.nav-item,#shelfButton)";
  function buttonBox(button){
    let x=0,y=0,node=button;
    while(node && node!==rail){
      x+=node.offsetLeft;y+=node.offsetTop;
      node=node.offsetParent;
      if(node && node!==rail){x+=node.clientLeft-node.scrollLeft;y+=node.clientTop-node.scrollTop;}
    }
    const w=button.offsetWidth,h=button.offsetHeight;
    return node===rail && w && h ? {x,y,w,h} : null;
  }
  function placeRail(fly=false){
    if(!railPlate)return;
    const button=rail.querySelector(railSelector+"[aria-current=page]");
    const box=button&&buttonBox(button);
    if(!box){
      if(!railBox)return;
      stop("rail");stop("rail-smear");
      railBox=railButton=null;
      railPlate.hidden=true;
      delete rail.dataset.scoreRail;
      return;
    }
    if(railButton===button && railBox && ["x","y","w","h"].every(k=>railBox[k]===box[k]))return;
    const old=railBox;
    // Interrupt from the actual composited pose, not the previous destination.
    const pose=fly && old && railButton!==button && allowed()
      ? new DOMMatrixReadOnly(getComputedStyle(railPlate).transform) : null;
    stop("rail");stop("rail-smear");
    railBox=box;railButton=button;
    railPlate.hidden=false;
    rail.dataset.scoreRail="";
    const position=(x,y,sx=1,sy=1)=>"translate3d("+x+"px,"+y+"px,0) scale("+sx+","+sy+")";
    const destination=position(box.x,box.y);
    Object.assign(railPlate.style,{width:box.w+"px",height:box.h+"px",
      borderRadius:getComputedStyle(button).borderRadius,transform:destination});
    if(!pose)return;
    const fromW=old.w*pose.a,fromH=old.h*pose.d;
    const dx=box.x+box.w/2-(pose.e+fromW/2),dy=box.y+box.h/2-(pose.f+fromH/2);
    const distance=Math.hypot(dx,dy);
    if(distance<.75)return;
    const duration=window.MobileAudio?210:Math.round(217+Math.min(132,distance*.37));
    animate("rail",railPlate,[
      {transform:position(pose.e,pose.f,fromW/box.w,fromH/box.h)},
      {transform:destination}
    ],duration,"cubic-bezier(.27,.02,.22,1)");
    if(restrained())return;
    // An isolated soft stamp behind the plate. Stretch its blur along travel
    // and trail against the direction of motion. Never filter the controls.
    const vertical=Math.abs(dy)>=Math.abs(dx);
    const direction=Math.sign(vertical?dy:dx);
    const reach=Math.min(19,distance*.18);
    const shutter=(offset,strength,opacity)=>{
      const shift=-direction*reach*strength, stretch=1+.64*strength;
      return {offset,opacity,transform:vertical?position(0,shift,1,stretch):position(shift,0,stretch,1)};
    };
    animate("rail-smear",railSmear,[
      shutter(0,0,0),shutter(.15,.43,.42),shutter(.33,1,.95),
      shutter(.51,.68,.69),shutter(.76,.19,.29),shutter(1,0,0)
    ],duration,"linear");
  }
  function initRail(){
    if(window.MobileAudio)return;
    rail=$("#sidebar");
    if(!rail || typeof DOMMatrixReadOnly!=="function")return;
    railPlate=document.createElement("span");
    railSmear=document.createElement("span");
    railPlate.className="score-rail-plate";
    railPlate.setAttribute("aria-hidden","true");
    railPlate.hidden=true;
    railSmear.className="score-rail-smear";
    railPlate.append(railSmear);
    rail.prepend(railPlate);
    placeRail();
    if(typeof ResizeObserver==="function"){
      const observer=new ResizeObserver(()=>placeRail());
      for(const node of [rail,...rail.querySelectorAll(railSelector+",.nav,.side-foot")])observer.observe(node);
    }else window.addEventListener("resize",()=>placeRail(),{passive:true});
  }
  function page(view,previous){
    placeRail(true);
    if(!view||previous===view||!allowed())return;
    // Opacity on an ancestor isolates backdrop-filter from the wallpaper.
    if(document.body.classList.contains("personal-glass")){
      stop("page");
      if(!restrained())animate("page",view,[{translate:"0 5px"},{translate:"0 0"}],timing.page,settle);
      return;
    }
    if(restrained()){
      animate("page",view,[{opacity:.68},{opacity:1}],145);return;
    }
    const back=previous && !!(previous.compareDocumentPosition(view)&Node.DOCUMENT_POSITION_PRECEDING);
    const direction=back?-1:1;
    animate("page",view,[
      {opacity:.55,translate:(direction*7)+"px 3px"},{opacity:1,translate:"0 0"}
    ],timing.page,settle);
    // Stagger the first visual phrase only, never the entire library.
    let first=view.querySelector(".track-card,.track-row,.artist-tile,.settings-card,.collection-empty,.mode-card");
    for(let i=0;i<5;i++){
      const channel="entrance"+i;
      if(first){
        animate(channel,first,[{translate:"0 7px",opacity:.54},{translate:"0 0",opacity:1}],195,out,null,16*i);
        first=first.nextElementSibling;
      }else stop(channel);
    }
  }
  function mini(){
    const bar=$("#playerBar");
    animate("mini",bar,restrained()?[{opacity:.74},{opacity:1}]:[
      {opacity:.55,scale:".964",translate:"0 5px"},{opacity:1,scale:"1",translate:"0 0"}
    ],restrained()?135:360,spring);
  }
  function queueOrigin(from,to){
    if(!allowed()||restrained())return null;
    const rect=$("#queueList").getBoundingClientRect();
    const points=[];
    for(const row of $$("#queueList .track-row")){
      const idx=+row.dataset.idx;
      if(idx<Math.min(from,to)||idx>Math.max(from,to))continue;
      const r=row.getBoundingClientRect();
      if(r.bottom<rect.top || r.top>rect.bottom)continue;
      points.push([idx===from?to:idx+Math.sign(from-to),r.top]);
      if(points.length>=18)break;
    }
    return points;
  }
  function queueSettle(points){
    if(!points || !allowed())return;
    const moved=[];
    for(const [idx,before] of points){
      const target=$('#queueList .track-row[data-idx="'+idx+'"]');
      if(!target)continue;
      const delta=(before-target.getBoundingClientRect().top)/uiZoom();
      if(Math.abs(delta)>.3)moved.push([target,delta]);
    }
    for(const [target,dy] of moved){
      animate("row"+target.dataset.idx,target,[{translate:"0 "+dy+"px"},{translate:"0 0"}],250,spring);
    }
  }
  function favorite(t,add,button){
    if(!allowed())return;
    const index=button?.dataset.idx, list=button?.dataset.list;
    let heart;
    if(list!=null && index!=null && state.lists[list]?.[index]===t){
      // Resolve after a re-render; never reanimate every heart already on screen.
      const id=CSS.escape(list), n=CSS.escape(index);
      heart=$('.view.active button[data-action=like][data-list="'+id+'"][data-idx="'+n+'"] svg');
    }
    if(!heart && state.current && key(t)===key(state.current)){
      heart=$($("#fsView").classList.contains("hidden")?"#npLikeBtn svg":"#fsLikeBtn svg");
    }
    if(!heart)return;
    animate("heart",heart,[
      {scale:"1",rotate:"0deg"},{scale:add?"1.22":".82",rotate:add?"-8deg":"5deg",offset:.37},
      {scale:"1",rotate:"0deg"}
    ],215,out);
  }

  // Capture an already decoded frame only. No cloned image requests, unbounded
  // canvas pool, cross-origin pixel reads, or timers holding obsolete artwork.
  function coverPixels(img,ceiling){
    if(!img?.complete || !img.naturalWidth || !img.naturalHeight)return null;
    const cv=document.createElement("canvas");
    const w=img.naturalWidth, h=img.naturalHeight, edge=Math.min(w,h);
    const size=cv.width=cv.height=Math.max(1,Math.min(edge,ceiling));
    const ctx=cv.getContext("2d");
    if(!ctx)return null;
    try{ctx.drawImage(img,(w-edge)/2,(h-edge)/2,edge,edge,0,0,size,size);}
    catch{return null;}
    return cv;
  }
  // Fixed animation layers live in the same zoomed document as their targets.
  function localRect(rect){
    const scale=uiZoom();
    return {left:rect.left/scale,top:rect.top/scale,width:rect.width/scale,height:rect.height/scale};
  }
  function snapshot(img,rect){
    if(!rect.width || !rect.height)return null;
    const cv=coverPixels(img,Math.min(560,Math.ceil(rect.width*Math.min(1.5,devicePixelRatio||1))));
    if(!cv)return null;
    cv.className="score-echo";
    cv.setAttribute("aria-hidden","true");
    rect=localRect(rect);
    Object.assign(cv.style,{left:rect.left+"px",top:rect.top+"px",width:rect.width+"px",
      height:rect.height+"px",borderRadius:getComputedStyle(img.id==="fsCover"?$("#fsArt"):img).borderRadius});
    return cv;
  }
  function glint(direction){
    if(!allowed()||restrained())return;
    const mark=$("#view-home.active .sun-mark"), brand=$(".brand-cap img");
    const deck=$("#fsView:not(.hidden) .fs-eyebrow img");
    for(const [name,img] of [["sun",mark],["brand",deck||brand]]){
      if(!img || (name==="sun" && !$("#fsView").classList.contains("hidden")))continue;
      const rect=img.getBoundingClientRect();
      if(!rect.width || rect.bottom<0 || rect.top>innerHeight)continue;
      const box=localRect(rect);
      const shine=document.createElement("span");
      shine.className="score-glint";shine.setAttribute("aria-hidden","true");
      Object.assign(shine.style,{left:box.left+"px",top:box.top+"px",
        width:box.width+"px",height:box.height+"px"});
      document.body.append(shine);
      animate("glint-"+name,shine,[
        {backgroundPosition:(direction>0?"110%":"-10%")+" 50%",opacity:0},
        {opacity:.93,offset:.46},{backgroundPosition:(direction>0?"-10%":"110%")+" 50%",opacity:0}
      ],435,"cubic-bezier(.36,.1,.42,.96)",()=>shine.remove());
      animate("shine-"+name,img,[
        {scale:"1",rotate:"0deg"},{scale:"1.035",rotate:(direction*4)+"deg",offset:.4},
        {scale:"1",rotate:"0deg"}
      ],410,out);
    }
  }
  function primary(){
    if(!$("#fsView").classList.contains("hidden"))return $("#fsCover");
    return ($("#main").scrollTop<440 && $("#view-home.active #waveArtwork:not(.hidden) img"))||$("#npCover");
  }
  function track(t,direction=1){
    const id=t?key(t):"", src=t?coverSource(t):"";
    if(id===lastId && src===lastArt)return;
    if(stageFlight?.identity!==stageIdentity(t))stopStage();
    const changed=id!==lastId, had=!!lastId;
    lastId=id;lastArt=src;
    const ticket=++guard;
    if(!t || !allowed()){
      stop("exit");stop("arrival");return;
    }
    const muted=restrained(), old=primary();
    const echo=had && changed && !muted && old ? snapshot(old,old.getBoundingClientRect()):null;
    const rendered=()=>{
      if(ticket!==guard||!allowed())return;
      const image=primary();
      if(!image)return;
      const full=image.id==="fsCover";
      if(echo){
        document.body.append(echo);
        echo.style.transformOrigin="50% 50%";
        animate("exit",echo,[
          {opacity:.97,transform:"translateX(0) scale(1)"},
          {opacity:.48,offset:.52,transform:"translateX("+(-5*direction)+"%) scale(.921)"},
          {opacity:0,transform:"translateX("+(-13*direction)+"%) scale(.875)"}
        ],280,out,()=>echo.remove());
      }else stop("exit");
      const simple=muted||!changed;
      animate("arrival",image,simple?[{opacity:.52},{opacity:1}]:[
        {opacity:.14,translate:(14*direction)+"% 3%",scale:".93"},
        {opacity:1,translate:"0 0",scale:"1"}
      ],simple?155:timing.disc,simple?out:settle);
      if(!changed)return;
      const copy=full?["#fsTitle","#fsArtist"]:["#npTitle","#npArtist"];
      copy.forEach((selector,i)=>animate("credit"+i,$(selector),[
        {opacity:.25,translate:(muted?0:direction*(9+i*3))+"px 0"},
        {opacity:1,translate:"0 0"}
      ],muted?125:275,out,null,muted?0:32*i));
      glint(direction);
    };
    // Never queue a new title behind a visual delay or wait for network artwork.
    queueMicrotask(rendered);
  }

  // Three logical states, one travelling artwork.
  // No layout property animates: measure once before/after the DOM commit.
  const stageDuration={open:380,close:320,queue:340,expanded:300};
  const stageEase="cubic-bezier(.22,.8,.22,1)";
  const stageChannels=["stage-cover","stage-round","stage-edge"];
  let stageFlight=null, stageTicket=0;
  const stageIdentity=t=>t?key(t)+"@"+coverSource(t):"";
  function visiblePose(node,shape=node){
    if(!node || !shape)return null;
    const rect=node.getBoundingClientRect();
    const style=getComputedStyle(shape);
    return rect.width && rect.height && style.visibility!=="hidden"
      ? {rect:localRect(rect),radius:parseFloat(style.borderTopLeftRadius)||0} : null;
  }
  function inFlightPose(layer,face){
    const pose=visiblePose(layer,face);
    if(pose && layer.offsetWidth)pose.radius*=pose.rect.width/layer.offsetWidth;
    return pose;
  }
  function waveDock(){
    const img=returnToWave && $("#view-home.active #waveArtwork:not(.hidden) img");
    if(!img)return null;
    const rect=img.getBoundingClientRect();
    return rect.bottom>0 && rect.top<innerHeight && rect.width?img:null;
  }
  function stopStage(flight=stageFlight){
    if(!flight || stageFlight!==flight)return;
    stageFlight=null;
    for(const channel of stageChannels)stop(channel);
    for(const mask of flight.masked)mask.classList.remove("score-flight-masked");
    flight.layer.remove();
  }
  function cancelStage(){
    ++stageTicket;
    stopStage();
  }
  function stageStart(direction,source){
    const mode=direction===true?"open":direction===false?"close":direction;
    if(!Object.hasOwn(stageDuration,mode))return null;
    if(!allowed()||restrained()){
      stopStage();return null;
    }
    const identity=stageIdentity(state.current);
    const previous=stageFlight?.identity===identity?stageFlight:null;
    if(!previous)stopStage();
    if(mode==="open")returnToWave=!!source?.closest?.("#waveArtwork");
    const origin=mode==="open"?waveDock()||$("#npCover"):$("#fsCover");
    const mask=origin.id==="fsCover"?$("#fsArt"):origin;
    const cover=previous?.cover?inFlightPose(previous.cover,previous.pixels):visiblePose(origin,mask);
    guard++; // discard a deferred track arrival before changing the layout
    stop("arrival");stop("exit");
    const pixels=cover&&!previous?.pixels
      ? coverPixels(origin,Math.min(768,Math.ceil(Math.min(innerHeight,innerWidth)*Math.min(1.5,devicePixelRatio||1))))
      : null;
    return {id:++stageTicket,identity,mode,cover,origin,mask,pixels,previous};
  }
  function part(flight,kind,face){
    const node=document.createElement("span"), tail=document.createElement("span");
    node.className="score-flight-"+kind;
    tail.className="score-flight-tail";
    node.append(tail,face);flight.layer.append(node);
    return {node,tail};
  }
  function transformAt(rect,w,h){
    return "translate3d("+rect.left+"px,"+rect.top+"px,0) scale("+rect.width/w+","+rect.height/h+")";
  }
  function stageTransform(channel,node,from,to,duration,clean){
    const a=from.rect,b=to.rect;
    const w=Math.max(a.width,b.width),h=Math.max(a.height,b.height);
    const rest=transformAt(b,w,h);
    Object.assign(node.style,{width:w+"px",height:h+"px",transform:rest});
    animate(channel,node,[{transform:transformAt(a,w,h)},{transform:rest}],duration,stageEase,clean);
    return w;
  }
  function stageTail(channel,node,from,to,duration){
    const a=from.rect,b=to.rect;
    const dx=b.left+b.width*.5-a.left-a.width*.5,dy=b.top+b.height*.5-a.top-a.height*.5;
    const distance=Math.hypot(dx,dy);
    if(distance<3){stop(channel);return;}
    const reach=Math.min(15,distance*.25);
    const sweep=(offset,strength,opacity)=>{
      const x=-dx/distance*reach*strength,y=-dy/distance*reach*strength;
      return {offset,opacity,transform:"translate3d("+x+"px,"+y+"px,0)"};
    };
    animate(channel,node,[
      sweep(0,0,0),sweep(.13,.75,.68),sweep(.25,1,1),
      sweep(.47,.38,.35),sweep(.66,0,0),sweep(1,0,0)
    ],duration,"linear");
  }
  function stageFinish(ticket){
    if(!ticket || ticket.id!==stageTicket)return;
    if(!allowed()||restrained()||ticket.identity!==stageIdentity(state.current)){
      stopStage();return;
    }
    const {mode,cover}=ticket;
    const previous=ticket.previous===stageFlight?ticket.previous:null;
    // The destination is measured at its base size; keep only the captured
    // starting pose, not parallel bass scaling on the hidden destination.
    for(const node of [$("#npCover"),$("#fsArt"),$("#waveArtwork")]){
      stop("damp-"+node.id);
      if(node.style.transform)node.style.transform="";
    }
    const dest=mode==="close"?waveDock()||$("#npCover"):$("#fsCover");
    const art=dest.id==="fsCover"?$("#fsArt"):dest;
    const land=visiblePose(dest,art);
    const paint=!!(cover && land && (ticket.pixels||previous?.pixels));
    if(!paint){stopStage();return;}
    const duration=stageDuration[mode];
    let flight=previous;
    if(!flight){
      const layer=document.createElement("span");
      layer.className="score-flight";layer.setAttribute("aria-hidden","true");
      document.body.append(layer);
      flight={layer,masked:new Set(),identity:ticket.identity,cover:null,pixels:null};
      stageFlight=flight;
    }
    flight.token=ticket.id;
    flight.layer.dataset.stage=mode;
    const release=()=>{if(flight.token===ticket.id)stopStage(flight);};
    const masked=new Set();
    if(!flight.cover){
      flight.pixels=ticket.pixels;
      flight.pixels.className="score-flight-pixels";
      flight.pixels.style.backgroundColor=getComputedStyle(ticket.origin).backgroundColor;
      const coverPart=part(flight,"cover",flight.pixels);
      flight.cover=coverPart.node;flight.edge=coverPart.tail;
    }
    masked.add(ticket.mask);masked.add(art);
    const w=stageTransform("stage-cover",flight.cover,cover,land,duration,release);
    const corner=p=>{
      const localWidth=cover.rect.width+(land.rect.width-cover.rect.width)*p;
      return (cover.radius+(land.radius-cover.radius)*p)*w/localWidth+"px";
    };
    flight.pixels.style.borderRadius=corner(1);
    // Correct the visible radius as the image changes scale, without changing its layout.
    animate("stage-round",flight.pixels,[0,.25,.5,.75,1].map(offset=>({offset,borderRadius:corner(offset)})),duration,stageEase);
    stageTail("stage-edge",flight.edge,cover,land,duration);
    for(const node of flight.masked)if(!masked.has(node))node.classList.remove("score-flight-masked");
    for(const node of masked)node.classList.add("score-flight-masked");
    flight.masked=masked;
  }

  // Time-based, constrained momentum for the light travelling over the sky.
  const cursor={x:0,y:0,a:0}, target={x:0,y:0,a:0};
  function tilt(ts){
    cursorFrame=0;
    if(!allowed()||restrained())return resetTilt();
    const gain=1-Math.exp(-Math.min(70,ts-cursorTime)/94);
    cursorTime=ts;
    let more=false;
    for(const k of ["x","y","a"]){
      const d=target[k]-cursor[k];
      cursor[k]+=d*gain;
      if(Math.abs(d)>(k==="a"?.002:.25))more=true;
    }
    reflection.style.transform="translate("+cursor.x.toFixed(2)+"px,"+cursor.y.toFixed(2)+"px)";
    reflection.style.opacity=more?cursor.a.toFixed(3):String(target.a);
    if(more)cursorFrame=requestAnimationFrame(tilt);
  }
  function resetTilt(){
    cancelAnimationFrame(cursorFrame);cursorFrame=0;
    Object.assign(cursor,{x:0,y:0,a:0});Object.assign(target,cursor);
    if(reflection){reflection.style.opacity="0";reflection.style.transform="";}
  }
  function moveLight(x=0,y=0,a=0){
    if(!allowed()||restrained())return;
    Object.assign(target,{x,y,a});
    if(!cursorFrame){
      cursorTime=performance.now()-8;
      cursorFrame=requestAnimationFrame(tilt);
    }
  }
  function lightAt(selector,kind){
    const light=document.createElement("span");
    light.className=kind;light.setAttribute("aria-hidden","true");
    $(selector).prepend(light);
    return light;
  }
  function release(fade=false){
    lows.reset();energy=0;
    if(!active)return;
    for(const surface of [$("#npCover"),$("#fsArt"),$("#waveArtwork")]){
      const channel="damp-"+surface.id;
      const start=surface.style.transform;
      stop(channel);
      surface.style.transform="";
      if(fade && start && allowed()){
        animate(channel,surface,[{transform:start},{transform:"scale(1)"}],255,out);
      }
    }
    for(const [name,node] of [["sun",homeLight],["deck",stageLight]]){
      const opacity=+node.style.opacity;
      stop("tail-"+name);
      node.style.opacity="0";
      if(fade && opacity && allowed()){
        animate("tail-"+name,node,[{opacity},{opacity:0}],330,out);
      }
    }
    currentArt=null;
  }
  function pulse(ts,data,sampleRate,fftSize,home){
    if(!active)return 0;
    if(!data||motionLimited()||state.sdkActive){release();return 0;}
    const raw=lows.read(ts,data,sampleRate,fftSize);
    const strength=uiSettings.motion==="quiet"?.48:1;
    const full=!$("#fsView").classList.contains("hidden");
    const art=full?$("#fsArt"):home && state.waveActive?$("#waveArtwork"):null;
    const level=Math.round(raw*strength*180)/180;
    if(level===energy && currentArt===art)return raw;
    if(energy===0 && level>0){
      for(const id of ["npCover","fsArt","waveArtwork"])stop("damp-"+id);
      stop("tail-sun");stop("tail-deck");
    }
    if(currentArt && currentArt!==art)currentArt.style.transform="";
    energy=level;currentArt=art;
    // A peak displaces the edge by < 0.6% per side. No viewport-sized
    // filter or global inherited variable is recomputed per bass sample.
    if(!stageFlight){
      $("#npCover").style.transform=level&&!full?"scale("+(1+.0085*level).toFixed(5)+")":"";
      if(art)art.style.transform=level?"scale("+(1+.0118*level).toFixed(5)+")":"";
    }
    const light=level*(restrained()?.15:.32);
    stageLight.style.opacity=full?light.toFixed(3):"0";
    homeLight.style.opacity=home&&!full?light.toFixed(3):"0";
    return raw;
  }
  function reset(){
    lastDraw=0;pressure.reset();
    if(allowed()){
      if(restrained())stopStage();
      return;
    }
    stopStage();
    guard++;
    for(const channel of runs.keys())stop(channel);
    resetTilt();release();
  }
  function sample(ts){
    const save=pressure.observe(ts);
    if(save!==economy){
      economy=save;
      document.body.classList.toggle("score-economy",save);
      if(save){resetTilt();stop("rail-smear");stopStage();}
    }
    // Keep motion compositor-native. Cap canvas analysis separately so a
    // 240 Hz monitor doesn't mean 240 FFT reads and canvas paints per second.
    const interval=1000/(restrained()?24:60), elapsed=ts-lastDraw;
    if(lastDraw && elapsed<interval-.6)return false;
    lastDraw=ts-(elapsed>interval*2?0:Math.max(0,elapsed-interval));
    return true;
  }
  function visibility(){
    document.body.classList.toggle("score-sleep",sleeping());
    restartVisuals();
  }
  function init(){
    if(active)return;
    active=true;
    const body=document.body;
    body.dataset.score="on";
    // Let brief taps finish the downstroke. :active handles longer holds.
    const presses=new WeakMap();
    document.addEventListener("pointerdown",e=>{
      if(e.button!==0 || !e.isPrimary || !allowed())return;
      const button=e.target.closest("button,[role=button]");
      if(window.MobileAudio && button?.closest("#sidebar"))return;
      if(!button || button.matches(":disabled,#waveArtwork,#npCover,.track-row,.track-card,.lyricLine"))return;
      clearTimeout(presses.get(button));
      button.classList.add("score-press");
      presses.set(button,setTimeout(()=>button.classList.remove("score-press"),130));
    },{capture:true,passive:true});
    initRail();
    if(CSS.supports("animation-timing-function",spring)){
      body.style.setProperty("--score-return",spring);
    }
    homeLight=lightAt(".wave-frame","score-light");
    stageLight=lightAt(".fs-art-stage","score-light");
    reflection=lightAt(".wave-sky","score-reflection");
    const banner=$(".mix-heading");
    banner.addEventListener("pointermove",e=>{
      if(!allowed()||restrained()||e.pointerType!=="mouse")return;
      const box=banner.getBoundingClientRect();
      moveLight((e.clientX-box.x-box.width*.65)*.15,(e.clientY-box.y-box.height*.5)*.24,.23);
    },{passive:true});
    banner.addEventListener("pointerleave",()=>moveLight());
    window.addEventListener("maclourier:visibility",e=>{
      nativeVisible=e.detail!==false;visibility();
    });
    document.addEventListener("visibilitychange",visibility);
    window.addEventListener("resize",cancelStage,{passive:true});
    window.addEventListener("pagehide",()=>{
      nativeVisible=false;visibility();
    });
    window.addEventListener("pageshow",e=>{
      if(e.persisted){nativeVisible=true;visibility();}
    });
  }
  return {init,reset,sleeping,restrained,track,stageStart,stageFinish,cancelStage,mini,page,favorite,queueOrigin,queueSettle,
    pulse,release,sample,stats:()=>({animations:runs.size,economy,energy,sleeping:sleeping()})};
})();
