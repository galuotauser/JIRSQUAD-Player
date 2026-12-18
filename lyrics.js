"use strict";

const Lyrics = (() => {
  function stamp(match) {
    return +match[1]*60 + +match[2] + Number("0."+(match[3] || "0"));
  }

  // LRC can repeat a line at several timestamps. Enhanced LRC puts the
  // next syllable's absolute timestamp immediately before that syllable.
  function parse(text) {
    const lines = [];
    const correction = Number(text.match(/\[offset:\s*([+-]?\d+)\s*\]/i)?.[1] || 0)/1000;
    for (const raw of text.split(/\r?\n/)) {
      const tags = [...raw.matchAll(/\[(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?\]/g)];
      if (!tags.length) continue;
      const last = tags[tags.length-1];
      const body = raw.slice(last.index+last[0].length).trim();
      const parts = [], re = /<(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?>/g;
      let start = stamp(tags[0]), at = start, pos = 0;
      for (const mark of body.matchAll(re)) {
        const end = Math.max(at,stamp(mark));
        if (mark.index>pos) parts.push({text:body.slice(pos,mark.index),at,end});
        at = end;
        pos = mark.index+mark[0].length;
      }
      if (pos && pos<body.length) parts.push({text:body.slice(pos),at});
      for (const tag of tags) {
        const time = stamp(tag)-correction, shift = time-start;
        lines.push({time,text:body.replace(re,"").trim(),parts:parts.map(p=>({
          text:p.text, at:p.at+shift, end:p.end===undefined ? undefined : p.end+shift
        }))});
      }
    }
    const sorted = [];
    for (const line of lines.sort((a,b)=>a.time-b.time)) {
      const prev = sorted[sorted.length-1];
      if (prev?.time!==line.time) sorted.push(line);
      else if (!prev.text) sorted[sorted.length-1]=line;
      else if (line.text && line.text!==prev.text) {
        prev.text+=" / "+line.text;
        prev.parts=[];
      }
    }
    return sorted.some(l=>l.text) ? sorted : [];
  }

  function indexAt(lines, seconds) {
    let lo=0, hi=lines.length;
    while (lo<hi) {
      const mid=(lo+hi)>>1;
      if (lines[mid].time<=seconds+.001) lo=mid+1;
      else hi=mid;
    }
    return lo-1;
  }

  const cache = new Map(), pending = new Map();
  let active=false, id=null, request=0, rows=[], focus=-2, shift=0;
  let scroll, followTimer, frame=0, pinned=-1, lastPosition=-1, lastWord=-1;
  let track,anchor=-1,origin=0,travel=0,displayY=0,sdkFrame=0;
  let visualTime=NaN,visualStamp=0;
  // Catch up after a dropped frame without moving the audio or word clock.
  function visualPosition(now){
    const stamp=performance.now(),dt=(stamp-visualStamp)/1000;
    const gap=now-visualTime;
    if(gap>0 && gap<.65 && dt<.65 && state.playing){
      const step=dt>.05 ? 1/60 : dt;
      const catchup=Math.min(step*.5,(gap-step)*(1-Math.exp(-step*7)));
      visualTime+=Math.min(gap,step+catchup);
    }else visualTime=now;
    visualStamp=stamp;
    return position(rows,indexAt(rows,visualTime),visualTime);
  }
  const smooth=x=>{x=Math.max(0,Math.min(1,x));return x*x*x*(10+x*(6*x-15));};
  // Spread travel across the beat without overlapping adjacent short lines.
  const glideCurve=x=>x<=0?0:x>=1?1:x*x*(3-2*x);
  function position(lines,i,now){
    if(i<0)return 0;
    const span=j=>Math.min(1.65,lines[j].time-lines[j-1].time,
      lines[j+1]?lines[j+1].time-lines[j].time:1.65);
    if(i>0 && now<lines[i].time+.5*span(i))
      return i-1+glideCurve(.5+(now-lines[i].time)/span(i));
    if(lines[i+1])return i+glideCurve(.5+(now-lines[i+1].time)/span(i+1));
    return i;
  }
  function estimate(text,start,end){
    const words=text.match(/\S+\s*/gu)||[];
    const weights=words.map(w=>Math.max(2,w.trim().length));
    const total=weights.reduce((a,b)=>a+b,0);
    const duration=Math.min(8,Math.max(.05,end-start))*.9;
    let at=start;
    return words.map((word,i)=>{
      const part={text:word,at};
      at+=duration*weights[i]/total;part.end=at;return part;
    });
  }
  function remember(k,value) {
    cache.delete(k);
    cache.set(k,value);
    if (cache.size>48) cache.delete(cache.keys().next().value);
  }
  function stopMotion(){
    cancelAnimationFrame(frame);frame=0;
  }
  function target(index){
    const node=rows[index].node;
    return track.offsetTop+node.offsetTop+Math.min(node.offsetHeight,scroll.clientHeight)/2-scroll.clientHeight*.5;
  }
  // Keep the native scrollbar near the current verse. Only the compositor
  // moves between anchors, preserving subpixel positions at fractional zoom.
  function moveTo(y,rebase=false){
    if(rebase)scroll.scrollTop=y;
    displayY=y;
    track.style.transform="translate3d(0,"+(scroll.scrollTop-y)+"px,0)";
  }
  function place(pos,blend=1,from=0){
    if(pos===lastPosition && blend===1 && anchor===Math.floor(pos) && !frame)return;
    const base=Math.floor(pos),fraction=pos-base;
    const rebase=base!==anchor;
    if(rebase){
      anchor=base;
      origin=target(base);
      travel=rows[base+1]?target(base+1)-origin:0;
    }
    const y=origin+travel*fraction;
    moveTo(from+(y-from)*blend,rebase || !!frame);
    const first=Math.max(0,base-4),end=Math.min(rows.length,base+6);
    if(lastPosition>=0){
      const old=Math.floor(lastPosition);
      for(let i=Math.max(0,old-4);i<Math.min(rows.length,old+6);i++)
        if(i<first || i>=end)rows[i].node.removeAttribute("style");
    }
    for(let i=first;i<end;i++){
      const b=rows[i].node,d=Math.abs(i-pos),main=1-glideCurve(d),near=1-glideCurve(d-1);
      if(d>=3){
        if(b.hasAttribute("style"))b.removeAttribute("style");
        continue;
      }
      b.style.setProperty("--size",(.83+.055*near+.115*main).toFixed(4));
      b.style.setProperty("--strength",(.4+.24*near+.36*main).toFixed(3));
      b.style.setProperty("--soften",((1-near)*1.15+smooth(d-2)*.9).toFixed(2)+"px");
    }
    lastPosition=pos;
  }
  function center(instant=false){
    if(!active || followTimer || !rows.length)return;
    stopMotion();
    const from=scroll.scrollTop;
    anchor=-1;
    if(instant || motionLimited()){
      tick();return;
    }
    const start=performance.now();
    function glide(now){
      const t=(now-start)/650;
      const time=getProgress().cur-shift;
      place(Math.max(pinned,position(rows,indexAt(rows,time),time)),smooth(t),from);
      frame=t<1?requestAnimationFrame(glide):0;
    }
    frame=requestAnimationFrame(glide);
  }
  function follow() {
    clearTimeout(followTimer);
    followTimer=0;
    scroll.classList.remove("browsing");
    $("#lyricFollow").hidden=true;
  }
  function browse() {
    if (!rows.length) return;
    stopMotion();
    if(!followTimer){
      track.style.transform="none";
      scroll.scrollTop=displayY;
      anchor=-1;
    }
    clearTimeout(followTimer);
    scroll.classList.add("browsing");
    $("#lyricFollow").hidden=false;
    followTimer=setTimeout(()=>{follow();center();},5200);
  }

  function tick(seek=false){
    if(!active || !rows.length)return;
    const now=getProgress().cur-shift,next=indexAt(rows,now),limited=motionLimited();
    // The Spotify progress bar only polls four times a second. Interpolate
    // from its playback clock while timed lyrics are actually visible.
    if(state.sdkActive && state.playing && !limited && !sdkFrame && !Score.sleeping()){
      sdkFrame=requestAnimationFrame(()=>{sdkFrame=0;if(state.sdkActive && !Score.sleeping())tick();});
    }
    if(seek){
      const resume=!!followTimer;
      follow();
      if(next!==pinned || resume || limited){
        stopMotion();
        const from=lastPosition;
        pinned=next;anchor=-1;
        if(!limited && !resume && next>=0 && from>=0 && Math.abs(next-from)>.01 && Math.abs(next-from)<=4){
          const start=performance.now();
          function arrive(ts){
            const f=smooth((ts-start)/560);
            const time=getProgress().cur-shift;
            const to=Math.max(pinned,position(rows,indexAt(rows,time),time));
            place(from+(to-from)*f);
            frame=f<1?requestAnimationFrame(arrive):0;
          }
          frame=requestAnimationFrame(arrive);
        }
      }
    }
    if(focus!==next || seek){
      if(rows[focus]){
        rows[focus].node.removeAttribute("aria-current");
        for(const p of rows[focus].parts)p.node.removeAttribute("style");
      }
      focus=next;lastWord=-1;
      if(focus!==pinned)pinned=-1;
      if(rows[focus])rows[focus].node.setAttribute("aria-current","true");
    }
    if(limited && frame)stopMotion();
    if(seek || limited || followTimer || frame)visualTime=NaN;
    if(!followTimer && !frame)place(limited?Math.max(0,focus):Math.max(pinned,visualPosition(now)));
    const row=rows[focus];
    if(!row || limited)return;
    const index=row.parts.findLastIndex(p=>p.at<=now);
    if(index!==lastWord){
      for(const j of [lastWord-1,lastWord])if(j>=0)row.parts[j].node.removeAttribute("style");
      lastWord=index;
    }
    for(let j=Math.max(0,index-1);j<=index;j++){
      const p=row.parts[j],until=p.end??row.parts[j+1]?.at??Math.min(p.at+1.6,rows[focus+1]?.time??Infinity);
      const duration=Math.max(.04,until-p.at),elapsed=now-p.at;
      const f=Math.min(1,Math.max(0,elapsed/duration));
      const glow=smooth(elapsed/Math.min(.13,duration*.4))*(1-smooth((now-until)/.35));
      p.node.style.setProperty("--glow",(glow*100).toFixed(2)+"%");
      p.node.style.setProperty("--fill","calc("+ (f*100).toFixed(2)+"% + "+(16*f-8).toFixed(2)+"px)");
      p.node.style.transform="translateY("+(-1.45*Math.sin(f*Math.PI)**2).toFixed(2)+"px)";
    }
  }

  function adjust(value) {
    shift=Math.max(-30,Math.min(30,value));
    const saved=LS.get("lyricsOffsets",{});
    delete saved[id];
    if (shift) saved[id]=shift;
    LS.set("lyricsOffsets",Object.fromEntries(Object.entries(saved).slice(-300)));
    updateTiming();
    tick(true);
  }
  function clear() {
    $("#lyricTiming").hidden=true;
    stopMotion();
    cancelAnimationFrame(sdkFrame);sdkFrame=0;
    follow();
    focus=-2;lastPosition=-1;pinned=-1;anchor=-1;track=null;visualTime=NaN;
    $("#lyricTranslate").hidden=true;
    $("#lyricTranslate").disabled=false;
    $("#lyricTranslate").setAttribute("aria-pressed","false");
    rows=[];
    scroll.replaceChildren();
    scroll.className="";
    scroll.scrollTop=0;
  }
  function message(text,retry=false) {
    const box=document.createElement("div");
    box.className="lyricMessage";
    box.textContent=text;
    if (retry) {
      const b=document.createElement("button");
      b.textContent="Повторить поиск";
      b.addEventListener("click",()=>load(true));
      box.append(b);
    }
    scroll.replaceChildren(box);
  }
  function render(data) {
    clear();
    if (!data) return message("Текст не найден. Нажмите Ctrl+O, чтобы открыть свой LRC или TXT.",true);
    if (data.instrumental) return message("Инструментальная композиция");
    rows=parse(data.synced || "");
    const lines=rows.length?rows.map(r=>r.text):(data.plain || data.synced).split(/\r?\n/);
    const button=$("#lyricTranslate");
    button.hidden=!englishLines(lines).length;
    button.setAttribute("aria-pressed",String(!!data.showTranslation));
    const translation=data.showTranslation?data.translation:null;
    function appendTranslation(node,i){
      if(!translation?.[i])return;
      const note=document.createElement("small");
      note.lang="ru";note.textContent=translation[i];note.className="lyricTranslation";node.append(note);
    }
    if(!rows.length){
      scroll.className="lyricPlain";
      lines.forEach((text,i)=>{
        const line=document.createElement("div");line.textContent=text || "\u00a0";
        appendTranslation(line,i);scroll.append(line);
      });
      return;
    }
    const frag=document.createDocumentFragment(),duration=getProgress().dur;
    updateTiming();
    scroll.className="lyricTimed";
    for(const [i,row] of rows.entries()){
      const b=row.node=document.createElement("button");
      b.className="lyricLine";
      b.title="Перейти к "+fmt(Math.max(0,Math.floor(row.time)));
      if(row.parts.length)b.classList.add("enhanced");
      else if(row.text)row.parts=estimate(row.text,row.time,rows[i+1]?.time??(duration>row.time?duration:row.time+5));
      else {b.textContent="• • •";b.classList.add("interlude");}
      for(const p of row.parts){
        const span=p.node=document.createElement("span");
        span.textContent=p.text;
        b.append(span);
      }
      b.addEventListener("click",()=>{
        const {dur}=getProgress();
        if (dur) {
          seekToRatio(Math.max(0,Math.min(1,(row.time+shift+.002)/dur)));
          tick(true);
        }
      });
      appendTranslation(b,i);
      frag.append(b);
    }
    track=document.createElement("div");
    track.className="lyricTrack";
    track.append(frag);
    scroll.append(track);
    tick();
  }
  async function load(force=false,provider="") {
    if (!active) return;
    const t=state.current, k=t?key(t):"";
    if (!force && k===id) return;
    id=k;
    const rev=++request;
    clear();
    if (!t) return message("Выберите трек");
    shift=Number(LS.get("lyricsOffsets",{})[k]) || 0;
    const saved=cache.get(k);
    if(!force && saved)return render(saved);
    if(t.source==="spotify" && !t.publicLink){
      if(saved)return render(saved);
      return message("Для личного аккаунта Spotify онлайн-поиск текста выключен. Откройте свой LRC через Ctrl+O.");
    }
    message("Ищем текст…");
    const task=JSON.stringify([k,force,provider]);
    if (!pending.has(task)) {
      const query={title:t.title, artist:t.artist, album:t.album, source:t.source,
        duration:Math.round(t.duration || getProgress().dur || 0)};
      pending.set(task,desktop("riff.lyrics",{...query,provider,again:force && !!saved,
        previous:force?(saved?.synced || saved?.plain):undefined},48000).catch(()=>null)
        .then(data=>data || provider || (force && saved) || !active || id!==k ? data : desktop("lyrics.find",query,18000))
        .finally(()=>pending.delete(task)));
    }
    try {
      const data=await pending.get(task);
      if (rev!==request) return;
      if (data) remember(k,data);
      else if(saved)toast("Другого текста не найдено");
      render(data || saved);
    } catch {
      if (rev!==request)return;
      if(saved)render(saved);
      else message("Не удалось загрузить текст. Проверьте подключение.",true);
    }
  }
  const englishLines=typeof module!=="undefined"?require("./riff/english"):EnglishLyrics;
  async function translate(){
    const rev=request,data=cache.get(id),button=$("#lyricTranslate");
    if(!data || data.instrumental || button.disabled)return;
    if(data.translation){
      data.showTranslation=!data.showTranslation;render(data);return;
    }
    const lines=rows.length?rows.map(r=>r.text):(data.plain || data.synced).split(/\r?\n/);
    const indices=englishLines(lines);
    if(!indices.length)return;
    button.disabled=true;toast("Переводим на русский…");
    try{
      const translated=await desktop("riff.translate",{lines:indices.map(i=>lines[i]),to:"ru"},65000);
      if(rev!==request || data!==cache.get(id))return;
      const parts=[];
      indices.forEach((i,j)=>{
        if(/[а-яё]/i.test(translated?.[j]))parts[i]=translated[j];
      });
      if(!parts.length)throw Error();
      data.translation=parts;data.showTranslation=true;render(data);
    }catch{if(rev===request)toast("Перевод недоступен");}
    finally{if(rev===request)button.disabled=false;}
  }
  function options(){
    const saved=cache.get(id);
    const providers={lyricsplus:"LyricsPlus","apple-music":"AMLL",musixmatch:"Musixmatch",
      netease:"NetEase",kugou:"Kugou",qqmusic:"QQ Music",lrclib:"LRCLIB",genius:"Genius"};
    showModal('<h3>Текст песни</h3><p>'+esc(saved?.local?"Из файла":saved?.provider || "Автопоиск")+
      '</p><div class="row lyricChoices"><button class="btn-primary" id="lyricAgain">Найти другой</button>'+
      Object.entries(providers).map(([v,label])=>'<button class="btn-ghost" data-lyrics="'+v+'">'+label+'</button>').join("")+'</div>'+
      (!$("#lyricTranslate").hidden?'<p>Перевод через Google · EN → RU</p><button class="btn-ghost" data-lang="ru">'+
        (saved?.showTranslation?"Скрыть перевод":"На русский")+'</button>':''));
    const rev=request;
    $("#lyricAgain").onclick=()=>{closeModal();if(rev===request)load(true);};
    for(const b of modalRoot.querySelectorAll("[data-lyrics]"))b.onclick=()=>{
      closeModal();if(rev===request)load(true,b.dataset.lyrics);
    };
    for(const b of modalRoot.querySelectorAll("[data-lang]"))b.onclick=()=>{
      closeModal();if(rev!==request)return;
      translate();
    };
  }
  async function importFile(file) {
    if (!file || !active || !id) return;
    if (file.size>512*1024) return toast("Выберите файл до 512 КБ");
    const rev=request;
    try {
      const text=(await file.text()).trim();
      if (rev!==request) return;
      if (!text || text.includes("\0")) return toast("Нужен текстовый файл в UTF-8");
      const data={local:true,synced:text};
      request++;
      remember(id,data);
      render(data);
    } catch {toast("Не удалось открыть файл");}
  }
  function updateTiming(){
    $("#lyricTiming").hidden=false;
    $("#lyricReset").textContent=(shift>0?"+":"")+shift.toFixed(2).replace(".",",")+" с";
  }
  let spectrumCanvas, coverAnimation;
  function spectrum(data){
    if(!spectrumCanvas)return;
    const canvas=spectrumCanvas;
    if(!data || active || $("#fsView").classList.contains("with-queue") || $("#fsView").classList.contains("hidden") || motionLimited() ||
       $("#fsSpectrumBtn").getAttribute("aria-pressed")!=="true"){
      if(!canvas.hidden)canvas.hidden=true;
      return;
    }
    if(canvas.hidden)canvas.hidden=false;
    const ctx=canvas.getContext("2d");
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle=Studio.accent();
    let start=1;
    for(let i=0;i<36;i++){
      const end=Math.round(8*(1+data.length/8)**((i+1)/36)-8);
      let peak=0;
      for(let j=start;j<end && j<data.length;j++)peak=Math.max(peak,data[j]);
      const height=2+Math.round(46*(peak/255)**2);
      ctx.fillRect(i*8,(48-height)/2,4,height);
      start=end;
    }
  }
  function layout(change){
    Score.cancelStage();
    const art=$(".fs-art-stage");
    if(motionLimited() || $("#fsView").classList.contains("hidden"))return change();
    const from=art.getBoundingClientRect();
    coverAnimation?.cancel();
    change();
    const to=art.getBoundingClientRect();
    if(!to.width)return;
    const scale=uiZoom();
    coverAnimation=art.animate([
      {transformOrigin:"0 0",transform:`translate(${(from.left-to.left)/scale}px,${(from.top-to.top)/scale}px) scale(${from.width/to.width})`},
      {transformOrigin:"0 0",transform:"none"}
    ],{duration:uiSettings.motion==="quiet"?170:410,easing:"cubic-bezier(.2,.82,.22,1.04)"});
  }
  function initStage(){
    const view=$("#fsView"), actions=$(".fs-actions");
    actions.insertAdjacentHTML("afterbegin",`
      <button id="fsSpectrumBtn" aria-pressed="true" title="Спектр частот для доступного аудио" aria-label="Спектр частот"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4"/></svg></button>
      <button id="fsFocusBtn" aria-pressed="false" title="Показывать только обложку"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="12" cy="12" r="5"/></svg><span>Обложка</span></button>`);
    spectrumCanvas=document.createElement("canvas");
    spectrumCanvas.width=288;
    spectrumCanvas.height=48;
    spectrumCanvas.id="fsSpectrum";
    spectrumCanvas.hidden=true;
    spectrumCanvas.setAttribute("aria-hidden","true");
    $(".fs-art-stage").append(spectrumCanvas);
    const spectrumButton=$("#fsSpectrumBtn");
    spectrumButton.setAttribute("aria-pressed",String(LS.get("showSpectrum",true)===true));
    spectrumButton.onclick=()=>{
      const show=spectrumButton.getAttribute("aria-pressed")!=="true";
      spectrumButton.setAttribute("aria-pressed",String(show));
      LS.set("showSpectrum",show);
      if(!show)spectrum(null);
    };
    $("#fsFocusBtn").onclick=()=>layout(()=>{
      showStageQueue(false,{motion:false,focus:false,paint:false});
      if(active)toggle(false);
      const focused=view.classList.toggle("cover-only");
      $("#fsFocusBtn").setAttribute("aria-pressed",String(focused));
    });
    // The Score director owns track arrivals and reversals, including slow covers.
    scroll.insertAdjacentHTML("beforebegin",`
      <div class="lyricTools">
        <button id="lyricOpen" title="Открыть файл LRC или TXT (Ctrl+O)">Файл</button>
        <button id="lyricOptions" title="Источник текста и перевод">Текст</button>
        <button id="lyricTranslate" hidden aria-pressed="false" aria-label="Перевод с английского на русский" title="Перевод с английского на русский через Google">EN → RU</button>
        <button id="lyricFocus" aria-pressed="false" title="Текст по центру" aria-label="Текст по центру"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5M8 10h8m-7 4h6"/></svg></button>
        <div id="lyricTiming" hidden>
          <button id="lyricEarlier" aria-label="Текст раньше на четверть секунды" title="Раньше на 0,25 с">−</button>
          <button id="lyricReset" title="Сбросить сдвиг" aria-live="polite"></button>
          <button id="lyricLater" aria-label="Текст позже на четверть секунды" title="Позже на 0,25 с">+</button>
        </div>
      </div>`);
    $("#lyricOptions").onclick=options;
    $("#lyricTranslate").onclick=translate;
    $("#lyricFocus").onclick=()=>{
      const centered=view.classList.toggle("lyrics-centered");
      $("#lyricFocus").setAttribute("aria-pressed",String(centered));
      follow();center(true);
    };
    $("#lyricOpen").onclick=()=>$("#lyricFile").click();
    $("#lyricEarlier").onclick=()=>adjust(shift-.25);
    $("#lyricLater").onclick=()=>adjust(shift+.25);
    $("#lyricReset").onclick=()=>adjust(0);
  }
  function toggle(open) {
    if(open){
      Score.cancelStage();
      showStageQueue(false,{motion:false,focus:false,paint:false});
      $("#fsView").classList.remove("cover-only");
      $("#fsFocusBtn").setAttribute("aria-pressed","false");
    }
    active=open;
    $("#fsView").classList.toggle("with-lyrics",open);
    if(!open){
      $("#fsView").classList.remove("lyrics-centered");
      $("#lyricFocus").setAttribute("aria-pressed","false");
    }
    $("#fsLyricsBtn").setAttribute("aria-pressed",String(open));
    $("#lyricsPanel").hidden=!open;
    if (open) load();
    else {
      request++;
      id=null;
      clear();
    }
    drawWave();
  }
  function init() {
    scroll=$("#lyricScroll");
    initStage();
    $("#lyricsBtn").onclick=()=>{openFs();if(state.current)toggle(true);};
    $("#fsLyricsBtn").onclick=()=>layout(()=>toggle(!active));
    $("#lyricFile").onchange=e=>{importFile(e.target.files[0]);e.target.value="";};
    document.addEventListener("keydown",event=>{
      if(!active || !id || event.defaultPrevented || event.isComposing || event.altKey || event.metaKey ||
        event.target?.matches?.("input,textarea,select,[contenteditable=true]"))return;
      if(event.ctrlKey && event.code==="KeyO"){
        event.preventDefault();
        if(event.repeat)return;
        if(event.shiftKey){cache.delete(id);load(true);}
        else $("#lyricFile").click();
      }else if(!event.ctrlKey && !event.shiftKey && rows.length &&
          ["BracketLeft","BracketRight","Backslash"].includes(event.code)){
        event.preventDefault();
        adjust(event.code==="Backslash"?0:shift+(event.code==="BracketLeft"?-.25:.25));
      }
    });
    $("#lyricFollow").onclick=()=>{follow();center();};
    for (const event of ["wheel","touchmove"]) scroll.addEventListener(event,browse,{passive:true});
    scroll.addEventListener("keydown",e=>{
      if (["PageUp","PageDown","Home","End"].includes(e.key)) browse();
    });
    scroll.addEventListener("focusin",e=>{if(e.target.matches(".lyricLine:focus-visible"))browse();});
    new ResizeObserver(()=>{
      if (!active) return;
      center(true);
    }).observe(scroll);
  }
  return {init,tick,spectrum,trackChanged:()=>load(),hide:()=>{
    coverAnimation?.cancel();
    $("#fsView").classList.remove("cover-only");
    $("#fsFocusBtn").setAttribute("aria-pressed","false");
    if(active)toggle(false);
  },parse,indexAt,position,estimate,englishLines};
})();
if (typeof module!=="undefined") module.exports=Lyrics;
