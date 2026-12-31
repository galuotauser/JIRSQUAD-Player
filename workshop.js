"use strict";
const Workshop=(()=>{
  let config,local=[],frame=0,slideTimer,slideIndex=0,applied="",ticket=0;
  let catalog=[],page=1,pages=1,category="",view="mine",searching=false;
  const effects={flies:"Светлячки",snow:"Снег",stars:"Звёзды",rain:"Дождь",fog:"Туман"};
  const find=id=>[...local,...config.online].find(w=>w.id===id);
  const save=()=>LS.set("nw_visuals",config);
  const limited=()=>motionLimited()||Score.sleeping()||document.body.classList.contains("mini-mode");
  function init(){
    config={dim:60,blur:0,opacity:100,glass:0,effects:[],mist:false,tint:false,welcome:false,
      active:"",favorites:[],online:[],slides:[],interval:60,playing:false,...LS.get("nw_visuals",{})};
    // Keep the existing cover element and its crossfade, but composite it
    // with the wallpaper before applying the user's blur and dim controls.
    $("#windowBar").insertAdjacentHTML("beforebegin",'<div id="landscape" aria-hidden="true"><div id="wallScene"><div id="wallMedia"></div><div id="coverTint"></div></div><div id="liveMist"></div><canvas id="weather"></canvas></div>');
    $("#wallScene").append($("#trackBackdrop"));
    const links=$(".settings-nav");
    for(const [id,title] of [["playerExtras","Плеер"],["visuals","Фон и визуал"]]){
      const a=document.createElement("a");a.href="#"+id;a.textContent=title;
      a.onclick=e=>{e.preventDefault();$("#"+id).scrollIntoView({block:"start",behavior:motionLimited()?"instant":"smooth"});};
      links.append(a);
    }
    // The redesigned welcome screen replaces the previous opt-in clock.
    config.welcome=config.widgetsOnRestore??(config.welcome||location.hostname==="jirsquad.invalid");
    const toggle=(id,title)=>'<label>'+title+'<input type="checkbox" class="switch" data-visual="'+id+'" '+(config[id]?"checked":"")+'></label>';
    const range=(id,title,max,unit)=>'<label>'+title+'<input type="range" min="0" max="'+max+'" value="'+config[id]+'" data-visual="'+id+'"><output>'+config[id]+unit+'</output></label>';
    $("#playerExtras").insertAdjacentHTML("afterend",'<section id="visuals" class="personal-settings"><h2>Фон и визуал</h2>'+
      '<div class="personal-options"><button class="personal-primary" id="openWorkshop">Мастерская обоев</button><button id="pickWall">Загрузить обои</button><button id="removeWall">Сбросить фон</button></div>'+
      '<p>JPG, PNG, WebP, GIF, MP4 или WebM до 200 МБ. Видео воспроизводятся без звука.</p>'+
      '<input hidden type="file" id="localWalls" accept=".jpg,.jpeg,.png,.gif,.webp,.mp4,.webm" multiple>'+
      '<div class="visual-pair">'+toggle("mist","Живой туман")+toggle("tint","Фон в цветах обложки")+'</div>'+
      '<h4>Частицы</h4><div id="effectOptions" class="personal-options">'+Object.entries({none:"Нет",...effects}).map(([key,title])=>'<button data-fx="'+key+'">'+title+'</button>').join("")+'</div>'+
      '<div class="visual-pair">'+range("dim","Затемнение фона",100,"%")+range("blur","Размытие обоев",40,"px")+
      range("opacity","Непрозрачность панелей",100,"%")+range("glass","Размытие стекла",30,"px")+'</div>'+
      toggle("welcome","Экран с виджетами при запуске и восстановлении окна")+'<button id="previewWelcome" class="text-link">Посмотреть экран с виджетами</button></section>');
    for(const slider of $$("#visuals input[type=range]"))paintRange(slider);
    for(const el of $$("[data-visual]"))el.oninput=()=>{
      const k=el.dataset.visual;
      config[k]=el.type==="range"?+el.value:el.checked;
      if(k==="welcome")config.widgetsOnRestore=config.welcome;
      if(el.type==="range")paintRange(el);
      if(k==="opacity"||k==="glass")config.customPanels=true;
      if(el.type==="range")el.nextElementSibling.textContent=el.value+(["dim","opacity"].includes(k)?"%":"px");
      save();paint();
    };
    for(const b of $$("[data-fx]"))b.onclick=()=>{
      const fx=b.dataset.fx,old=config.effects;
      config.effects=fx==="none"?[]:old.includes(fx)?old.filter(x=>x!==fx):[...old,fx];
      save();paint();
    };
    $("#openWorkshop").onclick=open;
    $("#pickWall").onclick=()=>$("#localWalls").click();
    $("#localWalls").onchange=upload;
    $("#removeWall").onclick=()=>use("");
    $("#previewWelcome").onclick=welcome;
    $("#openNews").onclick=()=>news(0);
    document.addEventListener("visibilitychange",motion);
    reduceMotion.addEventListener("change",motion);
    new MutationObserver(motion).observe(document.body,{attributes:true,attributeFilter:["class"]});
    window.addEventListener("resize",resize);
    resize();paint();
    MediaVault.all("walls").then(rows=>{
      local=rows.map(link);
      if(config.playing)slideshow();else display(config.active);
    }).catch(()=>toast("Не удалось открыть сохранённые обои"));
    let hidden=false;
    window.addEventListener("maclourier:visibility",e=>{
      if(e.detail===false){hidden=true;return;}
      if(hidden && config.welcome)welcome();
      hidden=false;
    });
    if(config.welcome && !window.__smoke)welcome();
  }
  function paint(){
    const body=document.body;
    for(const k of ["dim","blur","opacity","glass"])body.style.setProperty("--wall-"+k,config[k]+(["dim","opacity"].includes(k)?"%":"px"));
    body.classList.toggle("personal-glass",!!config.customPanels||config.opacity!==100||config.glass!==0);
    body.classList.toggle("clear-panels",config.opacity<50&&config.glass<6);
    $("#landscape").classList.toggle("has-weather",config.effects.length>0);
    $("#coverTint").hidden=!config.tint;
    $("#liveMist").hidden=!config.mist;
    for(const b of $$("[data-fx]"))b.setAttribute("aria-pressed",b.dataset.fx==="none"?!config.effects.length:config.effects.includes(b.dataset.fx));
    motion();
  }
  const link=({blob,id,name})=>({id,name,src:URL.createObjectURL(blob),video:blob.type.startsWith("video/")||/\.(webm|mp4)$/i.test(name)});
  async function upload(e){
    const files=[...e.target.files];e.target.value="";
    let last;
    for(const f of files){
      if(!/\.(png|jpe?g|gif|webp|mp4|webm)$/i.test(f.name)||f.size>200*1024*1024){toast("Недопустимый формат или размер файла");continue;}
      try{
        const row={id:crypto.randomUUID(),name:f.name,blob:await MediaVault.copy(f)};
        await MediaVault.put("walls",row);
        last=link(row);local.unshift(last);
      }catch{toast("Не удалось сохранить обои. Проверьте свободное место.");}
    }
    if(!last)return;
    use(last.id);
    if($("#wallGrid")){view="mine";render();}
  }
  function display(id){
    const wall=find(id),slot=$("#wallMedia");
    const version=++ticket;
    if(!wall){applied="";slot.replaceChildren();return;}
    if(applied===id)return;
    const node=document.createElement(wall.video?"video":"img");
    if(wall.video){node.muted=true;node.loop=true;node.playsInline=true;}
    else node.alt="";
    node.addEventListener(wall.video?"loadeddata":"load",()=>{
      if(version!==ticket)return;
      applied=id;slot.replaceChildren(node);
      lockWallpaper();
      if(!limited())node.animate([{opacity:0},{opacity:1}],{duration:480,easing:"ease-out"});
      motion();
    },{once:true});
    node.onerror=()=>{if(version===ticket)toast("Не удалось загрузить обои. Выберите другой файл.");};
    node.src=wall.src;
  }
  function use(id){
    config.playing=false;clearInterval(slideTimer);config.active=id;save();display(id);
  }
  function slideshow(){
    clearInterval(slideTimer);
    const ids=config.slides.filter(find);
    if(!config.playing||ids.length<2){use(config.active);return;}
    slideIndex=Math.max(0,ids.indexOf(config.active));
    const show=()=>{config.active=ids[slideIndex];display(config.active);};
    show();save();
    slideTimer=setInterval(()=>{
      if(Score.sleeping())return;
      slideIndex=(slideIndex+1)%ids.length;show();
    },config.interval*1000);
  }
  function motion(){
    const stopped=limited(),video=$("#wallMedia video");
    $("#landscape").classList.toggle("still",stopped);
    if(video){if(stopped)video.pause();else if(video.paused)video.play().catch(()=>{});}
    cancelAnimationFrame(frame);
    if(!config.effects.length){
      const canvas=$("#weather");canvas.getContext("2d").clearRect(0,0,canvas.width,canvas.height);return;
    }
    if(stopped)draw(0,true);
    else frame=requestAnimationFrame(draw);
  }
  const particles=Array.from({length:110},()=>[Math.random(),Math.random(),Math.random(),Math.random()*6.28]);
  let lastFrame=0;
  function resize(){
    const canvas=$("#weather");
    canvas.width=Math.min(1920,innerWidth);canvas.height=Math.round(canvas.width*innerHeight/innerWidth);
    motion();
  }
  function draw(ms,once=false){
    if(!once)frame=requestAnimationFrame(draw);
    if(!once&&ms-lastFrame<(Score.restrained()?66:33))return;
    lastFrame=ms;
    const c=$("#weather"),ctx=c.getContext("2d"),w=c.width,h=c.height,t=ms/1000;
    ctx.clearRect(0,0,w,h);
    for(const effect of config.effects){
      ctx.fillStyle=effect==="flies"?"#ffe298":"#fff";ctx.strokeStyle="#cce4ff";
      for(let i=0;i<particles.length;i++){
        const [u,v,z,p]=particles[i];
        let x=u*w,y=v*h,r=.55+z*1.35;
        ctx.globalAlpha=.35+z*.45;
        if(effect==="rain"){
          y=(y+t*(280+z*310))%h;x=(x+y*.18)%w;
          ctx.globalAlpha=.12+z*.27;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+2+z*2,y+11+z*11);ctx.stroke();continue;
        }
        if(effect==="fog"){
          if(i>7)break;
          x+=Math.sin(t*.12+p)*w*.16;r=w*.26;
          const g=ctx.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,"#cfd9ec35");g.addColorStop(1,"#cfd9ec00");
          ctx.fillStyle=g;ctx.fillRect(x-r,y-r,2*r,2*r);continue;
        }
        if(effect==="snow"){y=(y+(16+z*42)*t)%h;x+=Math.sin(t+p)*22;}
        if(effect==="stars"||effect==="flies")ctx.globalAlpha=.5+.46*Math.sin(t*(.7+z)+p);
        if(effect==="flies"){
          if(i>38)break;
          x+=Math.cos(t*.32+p)*58;y+=Math.sin(t*.48+p)*48;r*=1.45;
        }
        ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
      }
    }
    ctx.globalAlpha=1;
  }

  function open(){
    view=local.length?"mine":"browse";
    showModal(Listening.heading("Мастерская обоев")+'<div id="walls" class="personal-form">'+
      '<div class="personal-options">'+Object.entries({browse:"Обзор",favorites:"Избранное",mine:"Мои обои",slides:"Слайд-шоу"}).map(([id,title])=>'<button data-collection="'+id+'">'+title+'</button>').join("")+'<button id="addWalls">'+PLUS_SVG+' Свои обои</button></div>'+
      '<section id="wallCatalog"><form id="wallSearch"><input type="search" aria-label="Поиск обоев" placeholder="Поиск Wallhaven" maxlength="100"><select aria-label="Качество"><option value="">Любое качество</option><option value="1920x1080" selected>Full HD и выше</option><option value="2560x1440">2K и выше</option><option value="3840x2160">4K и выше</option></select>'+
      '<select aria-label="Пропорции"><option value="">Любой формат</option><option value="16x9">16:9</option><option value="16x10">16:10</option><option value="21x9">21:9</option><option value="9x16">9:16</option></select><button class="personal-primary">Найти</button></form>'+
      '<div class="personal-options" id="wallTopics">'+Object.entries({toplist:"Топ",date_added:"Новые",random:"Случайные",nature:"Природа",city:"Город",space:"Космос",minimalism:"Минимализм",anime:"Аниме",dark:"Тёмное",cars:"Машины",abstract:"Абстракция"}).map(([id,title])=>'<button data-topic="'+id+'">'+title+'</button>').join("")+'</div></section>'+
      '<div class="personal-options" id="slideControls"><select aria-label="Интервал слайд-шоу">'+[15,30,60,300,900,3600].map(n=>'<option value="'+n+'">'+(n<60?n+" с":n/60+" мин")+'</option>').join("")+'</select><button id="toggleSlides" class="personal-primary"></button></div>'+
      '<p id="wallStatus" role="status"></p><div id="wallGrid"></div><div class="personal-options" id="wallPages"><button>Назад</button><span></span><button>Далее</button></div></div>');
    for(const b of $$("[data-collection]"))b.onclick=()=>{view=b.dataset.collection;render();};
    $("#addWalls").onclick=()=>$("#localWalls").click();
    $("#wallSearch").onsubmit=e=>{e.preventDefault();category="";search(1);};
    for(const b of $$("[data-topic]"))b.onclick=()=>{
      category=b.dataset.topic;
      if(!["toplist","date_added","random"].includes(category))$("#wallSearch input").value=category;
      search(1);
    };
    $("#wallPages button").onclick=()=>search(page-1);
    $("#wallPages button:last-child").onclick=()=>search(page+1);
    const interval=$("#slideControls select");
    interval.value=config.interval;interval.onchange=()=>{config.interval=+interval.value;save();if(config.playing)slideshow();};
    $("#toggleSlides").onclick=()=>{
      config.playing=!config.playing;slideshow();render();
      if(config.playing)closeModal();
    };
    render();
  }
  async function search(n){
    if(searching)return;
    const form=$("#wallSearch"),[input,size,ratio]=form.elements;
    searching=true;render();
    let message="";
    try{
      const data=await desktop("wallpapers.search",{query:input.value,sort:category,size:size.value,ratio:ratio.value,page:n});
      catalog=data.rows;page=n;pages=data.pages;
      if(!catalog.length)message="Ничего не найдено. Измените запрос или фильтры.";
    }catch(error){
      catalog=[];pages=1;
      message=error.message;
    }finally{
      searching=false;
      if($("#wallGrid")&&view==="browse")render(message);
    }
  }
  function toggleEntry(list,id){
    const i=list.indexOf(id);
    if(i===-1)list.push(id);else list.splice(i,1);
  }
  function render(message=""){
    const online=view==="browse",slides=view==="slides";
    for(const b of $$("[data-collection]"))b.setAttribute("aria-pressed",b.dataset.collection===view);
    for(const b of $$("[data-topic]"))b.setAttribute("aria-pressed",b.dataset.topic===(category||"toplist"));
    $("#wallCatalog").hidden=!online;
    $("#slideControls").hidden=!slides;
    $("#wallPages").hidden=!online||pages<2;
    $("#wallPages span").textContent=page+" / "+pages;
    $("#wallPages button").disabled=page===1||searching;
    $("#wallPages button:last-child").disabled=page>=pages||searching;
    $("#toggleSlides").disabled=config.slides.length<2;
    $("#toggleSlides").textContent=config.playing?"Остановить":"Запустить";
    const rows=online?catalog:view==="mine"?local:(slides?config.slides:config.favorites).map(find).filter(Boolean);
    const hint=online?(searching?"Ищем обои…":"Wallhaven · Только SFW. Выберите тему или нажмите «Найти»."):
      slides&&rows.length<2?"Добавьте хотя бы два фона кнопкой «+» на миниатюре.":
      rows.length?"Нажмите на обои, чтобы применить.":view==="mine"?"Загрузите изображение или видео.":"Отмечайте понравившиеся обои сердцем.";
    $("#wallStatus").textContent=message||hint;
    const grid=$("#wallGrid");
    grid.innerHTML=rows.map((w,i)=>'<article data-wall="'+i+'"><button class="wall-thumb" aria-label="Применить '+esc(w.name)+'" aria-pressed="'+(config.active===w.id)+'">'+
      (w.video?'<video muted preload="metadata" src="'+esc(w.src)+'"></video>':'<img loading="lazy" alt="" src="'+esc(w.thumb||w.src)+'">')+
      '<span>'+esc(w.name)+'</span></button><div>'+
      '<button data-wall-op="like" aria-label="В избранное" aria-pressed="'+config.favorites.includes(w.id)+'">'+HEART_SVG+'</button>'+
      '<button data-wall-op="slide" aria-label="В слайд-шоу" aria-pressed="'+config.slides.includes(w.id)+'">'+Listening.icon(config.slides.includes(w.id)?"M5 12h14":"M5 12h14M12 5v14")+'</button>'+
      (view==="mine"?'<button data-wall-op="delete" aria-label="Удалить обои">'+Listening.icon("M4 6h16M9 6V3h6v3m-9 0 1 15h10l1-15M10 10v7m4-7v7")+'</button>':'')+'</div></article>').join("");
    grid.onclick=async e=>{
      const b=e.target.closest("button");if(!b)return;
      const w=rows[+b.closest("article").dataset.wall],id=w.id;
      if(online&&!find(id))config.online.push(w);
      switch(b.dataset.wallOp){
        case "like":toggleEntry(config.favorites,id);break;
        case "slide":toggleEntry(config.slides,id);break;
        case "delete":
          try{await MediaVault.remove("walls",id);}catch{return toast("Не удалось удалить обои");}
          if(config.active===id)use("");
          local=local.filter(x=>x!==w);URL.revokeObjectURL(w.src);
          config.favorites=config.favorites.filter(x=>x!==id);config.slides=config.slides.filter(x=>x!==id);break;
        default:use(id);closeModal();return;
      }
      if(config.playing)slideshow();
      save();if(grid.isConnected)render();
    };
  }
  function lockWallpaper(){
    const dialog=$("#welcomeScreen");
    if(!dialog)return;
    const image=$("#wallMedia img");
    dialog.classList.toggle("has-image",!!image);
    if(image)dialog.style.setProperty("--lock-image",'url("'+image.src+'")');
    else dialog.style.removeProperty("--lock-image");
  }
  function refreshWelcome(){
    const screen=$("#welcomeScreen");
    if(!screen)return;
    const t=state.current;
    if(screen.track!==t || !screen.ready){
      screen.track=t;screen.ready=true;
      $("#lockTitle").textContent=t?.title||"Моя волна";
      $("#lockArtist").textContent=t?.artist||"MACLOURIER | МАКЛЮРЬЕР";
      setCover($("#lockArt"),t);
    }
    if(screen.playing!==state.playing){
      screen.playing=state.playing;
      $("#lockPlay").innerHTML=Studio.icon(state.playing);
      $("#lockPlay").setAttribute("aria-label",state.playing?"Пауза":"Играть");
    }
    $("#lockPrev").disabled=$("#lockNext").disabled=!state.queue.length;
    const offset=state.currentIdx+1;
    const rows=state.queue.slice(offset,offset+30);
    const queue=rows.map((x,i)=>'<button data-cue="'+(i+offset)+'">'+coverImg(x,"lock-thumb")+'<span>'+esc(x.title)+'<small>'+esc(x.artist)+'</small></span><small>'+fmt(x.duration||0)+'</small></button>').join("")||
      '<button data-lock-wave>Запустить мою волну</button>';
    const lists=[{name:"Избранное",tracks:state.liked},...state.playlists];
    const playlists=lists.map((p,i)=>'<button data-list-index="'+(i-1)+'">'+(p.tracks[0]?coverImg(p.tracks[0],"lock-thumb"):NOTE_SVG)+'<span>'+esc(p.name)+'<small>Треков · '+p.tracks.length+'</small></span></button>').join("");
    if(screen.queue!==queue)$("#lockQueue").innerHTML=screen.queue=queue;
    if(screen.lists!==playlists)$("#lockLists").innerHTML=screen.lists=playlists;
  }
  function welcome(){
    if($("#welcomeScreen") || document.body.classList.contains("mini-mode"))return;
    const dialog=document.createElement("dialog");
    dialog.id="welcomeScreen";
    dialog.autofocus=true;
    dialog.setAttribute("aria-label","Экран воспроизведения");
    dialog.innerHTML=`
      <button id="unlockPlayer" aria-label="Открыть плеер">Смахните вверх, чтобы открыть</button>
      <div class="lock-clock"><time></time><strong></strong></div>
      <div class="lock-stack">
        <section class="lock-player">
          <img id="lockArt" alt="" data-cover>
          <div class="lock-info"><b id="lockTitle"></b><small id="lockArtist"></small>
            <div class="lock-controls">
              <button id="lockPrev" aria-label="Предыдущий">${$("#prevBtn").innerHTML}</button>
              <button id="lockPlay"></button>
              <button id="lockNext" aria-label="Следующий">${$("#nextBtn").innerHTML}</button>
            </div>
          </div>
          <label class="lock-volume">${Listening.icon("M3 9h4l5-4v14l-5-4H3zM16 9a5 5 0 0 1 0 6M19 6a9 9 0 0 1 0 12")}
            <input id="lockVolume" type="range" min="0" max="100" aria-label="Громкость">
          </label>
        </section>
        <section><h3>Далее в очереди</h3><div id="lockQueue"></div></section>
        <section><h3>Плейлисты</h3><div id="lockLists"></div></section>
      </div>
      <div class="lock-window">${$(".window-actions").innerHTML}</div>`;
    document.body.append(dialog);lockWallpaper();dialog.showModal();
    refreshWelcome();
    const volume=$("#lockVolume");
    const sync=()=>{volume.value=audio.muted?0:Math.round(audio.volume*100);paintRange(volume);};
    sync();audio.addEventListener("volumechange",sync);
    volume.oninput=()=>{vol.value=volume.value;vol.dispatchEvent(new Event("input"));sync();};
    $("#lockPrev").onclick=()=>{if(state.queue.length)playAt((state.currentIdx+state.queue.length-1)%state.queue.length,false,null,false,-1);};
    $("#lockNext").onclick=()=>next(true);
    $("#lockPlay").onclick=()=>state.current?togglePlay():startWave();
    function clock(){
      const now=new Date();
      dialog.querySelector("time").textContent=now.toLocaleDateString("ru",{weekday:"long",day:"numeric",month:"long"});
      dialog.querySelector("strong").textContent=now.toLocaleTimeString("ru",{hour:"2-digit",minute:"2-digit"});
    }
    let timer,drag,closing=false,returning,ignoreClick=false;
    function tick(){
      clock();
      timer=setTimeout(tick,60000-Date.now()%60000);
    }
    tick();
    const lift=p=>"translate3d(0,"+(-100*p)+"%,0)";
    function dismiss(speed=0){
      if(closing)return;
      closing=true;clearTimeout(timer);audio.removeEventListener("volumechange",sync);
      if(motionLimited())return dialog.remove();
      const start=getComputedStyle(dialog).transform;
      returning?.cancel();
      dialog.classList.add("lifting");
      dialog.animate([{transform:start},{transform:lift(1)}],{
        duration:Math.max(230,460-speed*95),easing:"cubic-bezier(.22,.78,.18,1)",fill:"forwards"
      }).onfinish=()=>dialog.remove();
    }
    dialog.onkeydown=e=>{if(e.key==="Tab")dialog.classList.add("keyboard");};
    dialog.onpointerdown=e=>{
      if(!e.isPrimary || e.button!==0 || closing)return;
      ignoreClick=false;dialog.classList.remove("keyboard");
      if(returning || e.target.closest(".lock-stack,.lock-window"))return;
      const height=dialog.getBoundingClientRect().height;
      drag={id:e.pointerId,y:e.clientY,last:e.clientY,time:e.timeStamp,height,speed:0,moved:false};
      dialog.setPointerCapture(e.pointerId);
    };
    dialog.onpointermove=e=>{
      if(!drag||drag.id!==e.pointerId||closing)return;
      const distance=drag.y-e.clientY;
      if(!drag.moved && Math.abs(distance)<5)return;
      if(!drag.moved){
        drag.moved=true;
        if(!motionLimited())dialog.classList.add("lifting");
      }
      drag.speed=(drag.last-e.clientY)/Math.max(1,e.timeStamp-drag.time);
      drag.last=e.clientY;drag.time=e.timeStamp;
      if(!motionLimited())dialog.style.transform=lift(Math.max(0,distance/drag.height));
    };
    function release(e){
      if(!drag||drag.id!==e.pointerId||closing)return;
      const {y,time,speed,height,moved}=drag;
      drag=null;
      if(!moved)return;
      ignoreClick=true;
      const distance=y-e.clientY,velocity=e.timeStamp-time<100?speed:0;
      if(e.type==="pointerup" && (distance>height*.19 || (distance>32 && velocity>.55))){
        dismiss(Math.max(0,velocity));return;
      }
      const start=dialog.style.transform;
      dialog.style.transform="";
      const reset=()=>{returning=null;dialog.classList.remove("lifting");};
      if(!start||motionLimited())return reset();
      returning=dialog.animate([{transform:start},{transform:lift(0)}],{duration:330,easing:"cubic-bezier(.2,.9,.25,1.08)"});
      returning.onfinish=reset;
    }
    dialog.onpointerup=dialog.onpointercancel=dialog.onlostpointercapture=release;
    dialog.onclick=e=>{
      if(closing || (ignoreClick && e.detail))return;
      const b=e.target.closest("button");
      if(b?.dataset.window)return Studio.windowAction(b.dataset.window);
      if(b?.hasAttribute("data-lock-wave"))return startWave();
      if(b?.dataset.cue)return playAt(+b.dataset.cue);
      if(b?.dataset.listIndex){
        const index=+b.dataset.listIndex;
        const list=index<0?state.liked:state.playlists[index]?.tracks;
        const first=list?.findIndex(libraryPlayable)??-1;
        if(first>=0)return playFromList(list,first);
        dismiss();if(!$("#fsView").classList.contains("hidden"))closeFs();
        if(index<0)switchView("liked");
        else{state.currentPlaylistId=index;renderUserLists();switchView("playlist");}
        return;
      }
      if(!e.composedPath().some(node=>node.matches?.(".lock-stack,.lock-window")))dismiss();
    };
    dialog.oncancel=e=>{e.preventDefault();dismiss();};
    dialog.onwheel=e=>{if(e.deltaY<0&&!e.target.closest(".lock-stack"))dismiss();};
  }
  function news(i){
    const slides=[
      ["Музыка без сети","В меню локального трека выберите «Скачать для офлайн». Копия останется в медиатеке в разделе «Скачанное».","M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4"],
      ["Музыкальный профиль","В разделе «Мой профиль» на главной собраны самые популярные у вас исполнители и записи.","M3 17V7m4 8V9m5 11V4m5 13V7m4 8V9"],
      ["Вкладки","Нажмите колёсиком мыши на исполнителя, альбом, плейлист или раздел. Так же можно закрыть вкладку.","M2 5h9v4h11v10H2zM15 5h6M5 13h8"],
      ["Своя волна","Выберите настроение или артистов. Сохраните исключения, чтобы текущая песня доиграла до конца.","M2 14v-4m4 8V6m4 14V4m4 12V8m4 11V5m4 9v-4"],
      ["Продолжить прослушивание","После перезапуска нажмите «Играть». Для локальных файлов заранее сохраните офлайн-копию.","M9 5v10l8-5zM3 20h18m-6-2v4"]
    ];
    const [title,copy,path]=slides[i];
    showModal(Listening.heading("Что нового")+'<div id="news" class="personal-form"><button id="newsArt" aria-label="Следующий слайд">'+Listening.icon(path)+'</button><h2>'+title+'</h2><p>'+copy+'</p><div class="personal-options">'+slides.map(([name],n)=>'<button aria-label="'+name+'" data-slide="'+n+'" aria-pressed="'+(i===n)+'"></button>').join("")+'<button class="personal-primary" id="newsNext">'+(i===4?"Понятно":"Далее")+'</button></div></div>');
    $("#newsNext").onclick=$("#newsArt").onclick=()=>i===4?closeModal():news(i+1);
    for(const b of $$("[data-slide]"))b.onclick=()=>news(+b.dataset.slide);
  }
  return {init,refreshWelcome};
})();
