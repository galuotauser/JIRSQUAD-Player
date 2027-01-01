"use strict";
// Store only explicitly pinned files. The ordinary library keeps metadata only.
const MediaVault=(()=>{
  let connection;
  async function run(store,mode,operation){
    connection??=new Promise((resolve,reject)=>{
      const request=indexedDB.open("jirsquad-media",2);
      request.onupgradeneeded=()=>{
        for(const name of ["tracks","walls","session"])
          if(!request.result.objectStoreNames.contains(name))request.result.createObjectStore(name,{keyPath:"id"});
      };
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    });
    const db=await connection;
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(store,mode);
      const request=operation(tx.objectStore(store));
      tx.oncomplete=()=>resolve(request.result);
      tx.onabort=()=>reject(tx.error);
    });
  }
  return {
    all:name=>run(name,"readonly",store=>store.getAll()),
    put:(name,value)=>run(name,"readwrite",store=>store.put(value)),
    remove:(name,id)=>run(name,"readwrite",store=>store.delete(id)),
    copy:file=>new Response(file).blob()
  };
})();

const Listening=(()=>{
  const pinned=new Set(), writing=new Set();
  const saved=t=>t?.local && pinned.has(t.id);
  const icon=path=>'<svg '+SVG_ATTRS+' aria-hidden="true"><path d="'+path+'"/></svg>';
  const cross=()=>icon("M6 6l12 12M6 18 18 6");
  const add=()=>icon("M12 5v14M5 12h14");
  const heading=name=>'<div class="personal-heading"><h3>'+esc(name)+'</h3><button data-action="close-modal" aria-label="Закрыть">'+cross()+'</button></div>';
  const menu=(t,item)=>item("listen-radio",icon("M8 8a6 6 0 0 0 0 8m8-8a6 6 0 0 1 0 8M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14M11 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0"),"Радио по треку")+
    (t.artist?item("listen-artist",icon("M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0"),"Перейти к артисту"):"")+
    item("listen-pin",icon("M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"),saved(t)?"Убрать из скачанного":t.local?"Скачать для офлайн":"Офлайн · выбрать свой файл")+
    item("listen-sleep",icon("M20 15A9 9 0 0 1 9 3a9 9 0 1 0 11 12Z"),deadline?"Сон-таймер · "+remaining():"Сон-таймер")+
    item("listen-copy",icon("M9 9h12v12H9zM5 15H3V3h12v2"),"Скопировать название");
  async function action(a,t){
    switch(a){
      case "listen-copy":
        try{await navigator.clipboard.writeText(t.artist+" — "+t.title);toast("Название скопировано");}
        catch{toast("Не удалось скопировать название");}break;
      case "listen-artist":Collection.openArtist(Wave.creditedTrack(t).artist.split(/, | feat\.? | ft\.? | & | x /i)[0]);break;
      case "listen-sleep":sleep();break;
      case "listen-radio":radio(t);break;
      case "listen-pin":{
        if(t.local && fullSource(t))return pin(t);
        const picker=document.createElement("input");
        picker.type="file";picker.accept="audio/*,.flac,.opus";
        picker.onchange=async()=>{
          const file=picker.files[0];if(!file)return;
          if(!file.type.startsWith("audio/")&&!/\.(wav|mp3|ogg|m4a|flac|opus)$/i.test(file.name))return toast("Выберите аудиофайл");
          const local={source:"local",id:t.local?t.id:"copy:"+key(t),local:true,title:t.title,artist:t.artist,album:t.album,cover:t.cover,duration:0};
          if(saved(local)){toast("Файл уже есть в скачанном");return;}
          await pin(local,file);
        };
        picker.click();
      }
    }
  }
  function connectFiles(rows){
    const connected=new Map();
    for(const {id,track,blob} of rows){
      pinned.add(id);
      const current=state.localTracks.find(t=>t.id===id);
      if(!current){
        const preview=URL.createObjectURL(blob);
        filesByUrl.set(preview,blob);
        connected.set(id,{...track,preview});
      }
    }
    if(!connected.size)return;
    for(const list of [state.history,state.liked,...state.playlists.map(p=>p.tracks)]){
      for(let i=0;i<list.length;i++)if(list[i].local && connected.has(list[i].id))list[i]=connected.get(list[i].id);
    }
    state.localTracks=[...connected.values(),...state.localTracks];
    renderUserLists();rebuildWave();
  }
  async function pin(t,file=filesByUrl.get(t.preview)){
    if(writing.has(t.id))return;
    writing.add(t.id);
    try{
      if(saved(t)){
        await MediaVault.remove("tracks",t.id);
        pinned.delete(t.id);
        toast("Копия удалена. Трек доступен до закрытия плеера.");
      }else{
        const row={id:t.id,track:{...t,preview:""},blob:new File([await MediaVault.copy(file)],file.name,{type:file.type})};
        await MediaVault.put("tracks",row);
        connectFiles([row]);toast("Сохранено в медиатеке · Скачанное");
      }
      if($("#view-library.active"))renderUnified();
    }catch{toast("Не удалось сохранить изменения. Проверьте свободное место.");}
    finally{writing.delete(t.id);}
  }
  let pending=null,lastMark="",savedQueue=null;
  function snapshot(){
    if(!state.history.length || !state.current || state.queue[state.currentIdx]!==state.current)return;
    savedQueue=state.queue;
    const data={tracks:state.queue,index:state.currentIdx,wave:state.waveActive,radio:radioQueue===state.queue,
      source:queuePlaylist===favoritesOrigin?"liked":queuePlaylist?.id};
    MediaVault.put("session",{id:"queue",json:MusicIndex.serialize(data)}).catch(()=>{savedQueue=null;});
  }
  function clearResume(){
    pending=null;lastMark="";localStorage.removeItem("nw_position");
    savedQueue=null;MediaVault.remove("session","queue").catch(()=>{});
    drawWave();
  }
  function remember(force=false){
    if(!state.current || pending || activeSequence!==playSequence || !state.history.length ||
      (!state.sdkActive && (!audio.currentSrc || audio.readyState<1)))return;
    const {cur,dur}=getProgress(),id=key(state.current);
    if(savedQueue!==state.queue)snapshot();
    const stamp=id+":"+state.currentIdx+":"+Math.floor(cur/4);
    if(!force && stamp===lastMark)return;
    lastMark=stamp;
    if(dur>0)LS.set("nw_position",{id,index:state.currentIdx,offset:cur<dur-1?Math.floor(cur):0,duration:dur});
  }
  async function restore(){
    const [row]=await MediaVault.all("session").catch(()=>[]);
    if(state.current || state.queue.length)return;
    const mark=LS.get("nw_position",null);
    if(!mark || !Number.isSafeInteger(mark.offset) || mark.offset<0 || mark.offset>=mark.duration)return;
    const track=state.history.find(t=>key(t)===mark.id);
    if(!track || (track.local && !fullSource(track)))return;
    pending={offset:mark.offset,plain:true};
    state.current={...track,duration:mark.duration};
    let data;
    try{data=JSON.parse(row?.json||"null");}catch{}
    const rows=data?.tracks;
    const position=Array.isArray(rows)?[mark.index,data.index,rows.findIndex(t=>key(t)===mark.id)].find(i=>rows[i]&&key(rows[i])===mark.id):undefined;
    const files=new Map(state.localTracks.map(t=>[t.id,t]));
    const reconnect=t=>t.local?files.get(t.id):t;
    state.queue=[];state.currentIdx=0;
    if(position!==undefined){
      for(const [i,t] of rows.entries()){
        if(i===position){state.currentIdx=state.queue.length;state.queue.push(state.current);}
        else if(reconnect(t))state.queue.push(reconnect(t));
      }
      queuePlaylist=data.source==="liked"?favoritesOrigin:state.playlists.find(p=>p.id===data.source)||null;
      state.waveActive=!!data.wave;
    }else state.queue.push(state.current);
    if(data?.radio && position!==undefined)radioQueue=state.queue;
    if(state.queue.length===1 && !queuePlaylist && radioQueue!==state.queue){
      rebuildWave(state.current);
      state.queue.push(...state.lists.wave.filter(t=>key(t)!==mark.id && libraryPlayable(t)));
      state.waveActive=true;
    }
    if(state.waveActive)waveQueueSnapshot=state.queue.slice();
    renderQueue();updateNowPlaying();drawWave();
  }
  let deadline=0,sleepHandle;
  const remaining=()=>fmt(Math.ceil(Math.max(0,deadline-Date.now())/1000));
  function sleep(){
    showModal(heading("Сон-таймер")+'<div class="personal-form"><p id="sleepStatus"></p><div class="personal-options">'+
      [15,30,45,60,90].map(n=>'<button data-minutes="'+n+'">'+n+' мин</button>').join("")+'</div>'+
      '<form id="sleepForm"><input required type="number" min="1" max="1440" placeholder="Минуты" aria-label="Свой интервал в минутах"><button class="personal-primary">Установить</button></form>'+
      (deadline?'<button data-minutes="0">Отменить таймер</button>':'')+'</div>');
    sleepTick();
    for(const b of $$("[data-minutes]"))b.onclick=()=>setSleep(+b.dataset.minutes);
    $("#sleepForm").onsubmit=e=>{e.preventDefault();setSleep(+e.target.elements[0].value);};
  }
  function setSleep(minutes){
    clearInterval(sleepHandle);
    deadline=minutes?Date.now()+minutes*60000:0;
    if(deadline)sleepHandle=setInterval(sleepTick,1000);
    closeModal();sleepTick();toast(minutes?"Пауза через "+minutes+" мин":"Таймер отменён");
  }
  function sleepTick(){
    if(deadline && Date.now()>=deadline){
      clearInterval(sleepHandle);deadline=0;
      if(state.sdkActive)state.spotifyPlayer?.pause().catch(()=>toast("Не удалось остановить устройство"));
      else if(resolving)togglePlay();
      else audio.pause();
      toast("Сон-таймер · воспроизведение остановлено");
    }
    if($("#sleepStatus"))$("#sleepStatus").textContent=deadline?"До паузы "+remaining():"Через сколько поставить музыку на паузу?";
    if($("#sleepShortcut"))$("#sleepShortcut").textContent=deadline?"Таймер · "+remaining():"Сон-таймер";
  }
  let radioQueue=null;
  function radio(t){
    if(!recommendationPlayable(t))return toast("Запись недоступна. Выберите источник аудио.");
    const pools=[state.localTracks,state.liked,state.history,...state.playlists.map(p=>p.tracks)];
    const previous=new Set((state.lists.wave||[]).map(Wave.recordingKey));
    const rank=groups=>[t,...Wave.radio(t,groups,pools,recommendationPlayable,previous)];
    const station={seed:t,tracks:rank([])};
    if(!$("#fsView").classList.contains("hidden"))closeFs();
    setPlayerPanel();
    switchView("radio",station);
    playFromList(station.tracks,0);
    radioQueue=state.queue;
    const sequence=playSequence;
    toast("Радио · "+t.title);
    const current=()=>uiSettings.waveOnline && playSequence===sequence && state.queue===radioQueue &&
      station.tracks.length===state.queue.length && station.tracks.every((x,i)=>x===state.queue[i]);
    if(current() && Wave.credits(t).length)collectGroups([t],current,(groups,done)=>{
      if(!current())return;
      station.tracks=rank(groups);
      state.queue=radioQueue=station.tracks.slice();
      renderQueue();
      if(tabs[active].detail===station)paintRadio(station);
      if(done && station.tracks.length===1)toast("Похожих треков пока не нашлось.");
    },true);
  }
  function paintRadio(station){
    state.lists.radio=station.tracks;
    $("#radioTitle").textContent=station.seed.artist+" — "+station.seed.title;
    $("#radioCount").textContent="Треков в подборке · "+station.tracks.length;
    $("#radioPlay").onclick=()=>playFromList(station.tracks,0);
    renderRows($("#radioRows"),station.tracks,"radio");
    refreshPlayingMarks();
  }

  const moods={
    normal:["Обычная"],sad:["Грустное",/sad|melanch|blues|груст|тоск|сл[её]з|печал|одинок|боль|плач/iu],
    happy:["Весёлое",/happy|dance|party|disco|funk|весел|танц|радост|праздник/iu],
    chill:["Чил",/chill|ambient|lo ?fi|relax|acoustic|jazz|piano|сон|ночь|тих|чил/iu],
    winter:["Зимнее",/snow|winter|christmas|ice|зим|холод|снег|мороз|новый год/iu],
    summer:["Летнее",/summer|sun|beach|tropical|reggae|лето|летн|жара|море|пляж|солнц/iu],
    new:["Незнакомое"]
  };
  let prefs;
  function seeds(signals){
    if(prefs.mode==="artist")return prefs.artists.slice(0,4).map(artist=>({artist,title:""}));
    return Wave.seeds(signals,state.waveSalt,waveSkips).filter(t=>!prefs.exclude.some(a=>Wave.credits(t).includes(Wave.norm(a))));
  }
  function filter(signals){
    const {mood,artists,exclude,english,mode}=prefs;
    const include=mode==="artist"?artists.map(Wave.norm):[],blocked=exclude.map(Wave.norm);
    if(!include.length&&!blocked.length&&!english&&(mode==="artist"||mood==="normal"))return null;
    const unseen=mode!=="artist"&&mood==="new",match=mode!=="artist"&&moods[mood]?.[1];
    const known=unseen?new Set([...signals.history,...signals.liked].map(Wave.identity)):null;
    function accept(t){
      const names=[Wave.norm(t.artist),...Wave.credits(t)];
      if(names.some(a=>blocked.includes(a)) || (include.length&&!names.some(a=>include.includes(a))))return false;
      if(english && (t.language?/^(en|eng|english)(-|$)/i.test(t.language):
        /[a-z]/i.test(t.title)&&!t.title.replace(/\p{Script=Latin}/gu,"").match(/\p{L}/u)))return false;
      return !unseen || (!known.has(Wave.identity(t))&&!signals.listens[Wave.identity(t)]);
    }
    const bonus=t=>match && match.test(Wave.norm([t.title,t.genre,t.album,t.mood].join(" ")))?35:0;
    return {accept,bonus,mood:!!match};
  }
  function options(){
    const draft=structuredClone(prefs);
    const editor=(field,label)=>'<section><h4>'+label+'</h4><form data-edit="'+field+'"><input maxlength="100" placeholder="Имя артиста и Enter" aria-label="'+label+'" list="artistHints"><button aria-label="Добавить">'+add()+'</button></form><div class="personal-options" data-tags="'+field+'"></div></section>';
    const hints=new Set([...state.likedArtists,...[...state.history,...state.liked,...state.localTracks.slice(0,100),...state.lists.wave].map(t=>t.artist)]);
    showModal(heading("Настройки волны")+'<div class="personal-form" id="waveForm"><div class="personal-options"><button data-mode="mood">По настроению</button><button data-mode="artist">По артистам</button></div>'+
      '<div class="personal-options mood-grid">'+Object.entries(moods).map(([id,[label]])=>'<button data-mood="'+id+'">'+label+'</button>').join("")+'</div>'+
      '<datalist id="artistHints">'+[...hints].slice(0,120).map(a=>'<option value="'+esc(a)+'">').join("")+'</datalist>'+
      editor("artists","Включать артистов")+editor("exclude","Исключить артистов")+
      '<label>Пропускать англоязычные треки<input id="skipEnglish" class="switch" type="checkbox" '+(draft.english?"checked":"")+'></label>'+
      '<p>Настроение учитывает жанр и название. Если язык не указан, ориентируемся на алфавит названия.</p>'+
      '<div class="personal-options"><button id="applyMix">Сохранить</button><button class="personal-primary" id="startMix">Запустить волну</button></div></div>');
    function paint(){
      for(const field of ["mode","mood"])for(const b of $$("#waveForm [data-"+field+"]")){
        b.setAttribute("aria-pressed",b.dataset[field]===draft[field]);
        b.onclick=()=>{draft[field]=b.dataset[field];paint();};
      }
      $(".mood-grid").hidden=draft.mode!=="mood";
      $('[data-edit="artists"]').parentElement.hidden=draft.mode!=="artist";
      for(const field of ["artists","exclude"]){
        const tags=$('[data-tags="'+field+'"]');
        tags.innerHTML=draft[field].map(a=>'<button title="Убрать">'+esc(a)+cross()+'</button>').join("");
        [...tags.children].forEach((el,i)=>el.onclick=()=>{draft[field].splice(i,1);paint();});
      }
    }
    for(const form of $$("#waveForm form"))form.onsubmit=e=>{
      e.preventDefault();
      const f=form.dataset.edit,input=form.elements[0],value=input.value.trim(),id=Wave.norm(value);
      if(!id)return;
      if(!draft[f].some(a=>Wave.norm(a)===id))draft[f].push(value);
      const other=f==="artists"?"exclude":"artists";
      draft[other]=draft[other].filter(a=>Wave.norm(a)!==id);
      input.value="";paint();input.focus();
    };
    paint();
    function apply(start){
      for(const form of $$("#waveForm form"))if(!form.parentElement.hidden&&form.elements[0].value)form.requestSubmit();
      if(draft.mode==="artist"&&!draft.artists.length)return toast("Добавьте артиста для подбора");
      draft.english=$("#skipEnglish").checked;
      prefs=draft;LS.set("nw_mix",prefs);closeModal();
      clearDiscovery();rotateWave();rebuildWave();
      if(start)return startWave();
      if(state.waveActive){
        const played=state.queue.slice(0,state.currentIdx+1);
        const ids=new Set(played.map(Wave.identity));
        state.queue=played.concat(state.lists.wave.filter(t=>!ids.has(Wave.identity(t))));
        waveQueueSnapshot=state.queue.slice();renderQueue();
      }
      toast("Настройки сохранены");
    }
    $("#applyMix").onclick=()=>apply(false);$("#startMix").onclick=()=>apply(true);
  }
  function artists(tracks,counts,followed=[]){
    const byName=new Map();
    for(const t of tracks){
      if(!t.artist || t.artist==="Локальный файл" || t.source==="demo")continue;
      const name=Wave.norm(t.artist),row=byName.get(name)||{t,count:0};
      row.count+=counts[Wave.identity(t)]?.count||0;
      byName.set(name,row);
    }
    for(const name of followed)if(!byName.has(Wave.norm(name)))byName.set(Wave.norm(name),{t:{artist:name},count:0});
    return [...byName.values()].sort((a,b)=>b.count-a.count).slice(0,10);
  }
  function artistStrip(rows,stats=false){
    return rows.map(({t,count})=>'<button data-action="artist" data-artist="'+esc(t.artist)+'" data-provider="'+esc(t.source)+'" title="'+esc(t.artist)+'">'+
      (t.id&&coverSource(t)!==APP_ART?coverImg(t,"personal-cover"):'<span>'+esc(t.artist[0].toUpperCase())+'</span>')+
      '<b>'+esc(t.artist)+'</b>'+(stats?'<small>'+count+' просл.</small>':'')+'</button>').join("");
  }
  function home(signals,items,filter){
    if(!$("#personalHome"))return;
    if(filter){
      $("#mixKind").textContent=prefs.mode==="artist"?prefs.artists.slice(0,2).join(", "):moods[prefs.mood][0];
      if(!items.length)$("#waveSummary").textContent="Нет совпадений. Измените настройки волны или добавьте треки.";
    }
    const rows=artists(Collection.unique([...signals.history,...signals.liked,...items,...state.lists.chart]),signals.listens,signals.likedArtists);
    $("#personalArtists").innerHTML=artistStrip(rows);
    $("#personalArtists").parentElement.hidden=!rows.length;
    const skip=new Set(items.slice(0,Math.min(6,Math.floor(items.length/2))).map(Wave.identity));
    const recs=Wave.choose({...signals,pools:[items,state.lists.chart,state.localTracks],size:12,salt:state.waveSalt,
      playable:t=>t.source!=="demo"&&!skip.has(Wave.identity(t))&&libraryPlayable(t)&&(!filter||filter.accept(t))});
    state.lists.personal=recs;
    $("#personalTracks").innerHTML=recs.map((t,i)=>'<div class="track-row personal-row" tabindex="0" data-action="row-play" data-list="personal" data-idx="'+i+'">'+coverImg(t,"personal-cover")+'<div><b>'+esc(t.title)+'</b><small>'+Collection.artistLink(t.artist,t.source)+'</small></div>'+Studio.icon(false)+'</div>').join("");
    $("#personalTracks").parentElement.hidden=!recs.length;
  }
  function profile(){
    const all=Collection.unique([...state.history,...state.liked,...state.localTracks,...state.playlists.flatMap(p=>p.tracks)]);
    const count=t=>state.listens[Wave.identity(t)]?.count||0;
    const ranked=all.filter(count).sort((a,b)=>count(b)-count(a));
    const top=ranked.slice(0,20);
    const sum=Object.values(state.listens).reduce((n,s)=>n+s.count,0);
    const plural=(n,forms)=>n+" "+forms[new Intl.PluralRules("ru").select(n)];
    $("#profileTotal").textContent=plural(sum,{one:"прослушивание",few:"прослушивания",many:"прослушиваний"})+" · "+
      plural(Object.keys(state.listens).length,{one:"трек",few:"трека",many:"треков"});
    $("#profileArtists").innerHTML=artistStrip(artists(ranked,state.listens),true);
    state.lists.top=top;
    $("#profileRows").innerHTML=top.map((t,i)=>'<div class="profile-line">'+trackRow(t,"top",i)+'<strong>'+count(t)+'</strong></div>').join("")||
      '<p class="muted">'+(uiSettings.personalization===false?"Включите персонализацию волны для сбора статистики.":"Включите трек, чтобы начать собирать статистику.")+'</p>';
  }
  function historyChanged(){
    if($("#view-profile.active"))profile();
    remember(true);
  }

  const tabs=[{view:"home",title:"Главная"}];
  let active=0;
  function route(view,detail){
    if(view==="playlist")detail=detail||state.playlists[state.currentPlaylistId];
    const title=view==="artist"?detail?.name:view==="album"?detail?.track.album:view==="playlist"?detail?.name:
      view==="profile"?"Музыкальный профиль":$('[data-view="'+view+'"]')?.getAttribute("aria-label");
    return {view,detail,title:title||$("#windowLabel").textContent||view};
  }
  function visit(view,detail){
    if(!$("#personalTabs"))return;
    if(view==="profile"){profile();$("#windowLabel").textContent="Музыкальный профиль";}
    if(view==="radio"){
      detail=detail||tabs[active].detail;
      $("#windowLabel").textContent="Радио · "+detail.seed.title;paintRadio(detail);
    }
    if(!detail && view===tabs[active].view && ["artist","album"].includes(view))return;
    tabs[active]=route(view,detail);paintTabs();
  }
  function paintTabs(){
    const bar=$("#personalTabs");
    bar.hidden=tabs.length<2;
    bar.innerHTML=tabs.map(({title},i)=>'<div data-position="'+i+'" class="'+(i===active?"current":"")+'"><button title="'+esc(title)+'">'+esc(title)+'</button><button aria-label="Закрыть вкладку">'+cross()+'</button></div>').join("")+'<button aria-label="Новая вкладка">'+add()+'</button>';
    const selected=bar.children[active];
    if(!bar.hidden)bar.scrollLeft=selected.offsetLeft-bar.clientWidth/2+selected.offsetWidth/2;
  }
  function select(index){
    active=index;
    const {view,detail,scroll}=tabs[index];
    if(view==="artist"&&detail)Collection.openArtist(detail.name,detail.online);
    else if(view==="album"&&detail)Collection.openAlbum(detail.track,detail.origin);
    else if(view==="playlist"){
      const i=state.playlists.findIndex(p=>p===detail||p.id===detail?.id);
      if(i<0){toast("Плейлист удалён");switchView("home");return;}
      state.currentPlaylistId=i;renderUserLists();switchView(view);
    }else switchView(view,detail);
    $("#main").scrollTop=scroll||0;
  }
  function closeTab(index){
    if(tabs.length===1)return;
    tabs.splice(index,1);
    if(active===index)select(Math.min(active,tabs.length-1));
    else{if(active>index)active--;paintTabs();}
  }
  function openTab(destination,background=false){
    tabs.push(destination);
    if(background){paintTabs();toast("Открыто в фоне · "+destination.title);}
    else{tabs[active].scroll=$("#main").scrollTop;select(tabs.length-1);}
  }
  function initTabs(){
    $("#main").insertAdjacentHTML("afterbegin",'<nav id="personalTabs" aria-label="Вкладки" hidden></nav>');
    const selector='[data-action="artist"],[data-action="album"],[data-action="open-playlist"],[data-view],[data-home-view],#personalProfile,#settingsShortcut,#personalTabs button';
    document.addEventListener("mousedown",e=>{if(e.button===1&&e.target.closest(selector))e.preventDefault();});
    $("#personalTabs").onclick=e=>{
      const b=e.target.closest("button");if(!b)return;
      if(b.parentNode.id==="personalTabs")return openTab(route("home"));
      const i=+b.parentElement.dataset.position;
      if(b.previousElementSibling)return closeTab(i);
      if(i!==active){tabs[active].scroll=$("#main").scrollTop;select(i);}
    };
    document.addEventListener("auxclick",e=>{
      const el=e.target.closest(selector);if(e.button!==1||!el)return;
      e.preventDefault();
      if(el.closest("#personalTabs")){
        const tab=el.closest("[data-position]");if(tab)closeTab(+tab.dataset.position);return;
      }
      const d=el.dataset;
      if(d.action==="artist")return openTab(route("artist",{name:d.artist,online:true}),true);
      if(d.action==="album"){
        const origin=state.lists[d.list];if(origin?.[d.idx])openTab(route("album",{track:origin[d.idx],origin}),true);
        return;
      }
      if(d.action==="open-playlist")return openTab(route("playlist",state.playlists[d.idx]),true);
      const view=d.view||d.homeView||(el.id==="personalProfile"?"profile":"services");
      if(document.getElementById("view-"+view))openTab(route(view),true);
    });
    document.addEventListener("keydown",e=>{
      if(!e.ctrlKey || $("dialog[open]") || !$("#fsView.hidden"))return;
      if(e.code==="KeyT"){e.preventDefault();openTab(route("home"));}
      if(e.code==="KeyW"&&tabs.length>1){e.preventDefault();closeTab(active);}
    });
  }

  // Decode short local files at a low sample rate. For streams, accumulate measured
  // levels as playback progresses without fetching another copy of the recording.
  let peaks=new Float32Array(400),revision=0,decoded=false,analysisKey="";
  let outlineVersion=0;
  const outlines=new WeakMap();
  async function track(t){
    if($("#nowMenu"))$("#nowMenu").hidden=!t;
    const identity=t?key(t)+"|"+(t.preview||"")+"|"+prefs?.bars:"";
    if(identity===analysisKey)return;
    analysisKey=identity;
    const token=++revision;
    peaks=new Float32Array(400);decoded=false;outlineVersion++;
    const file=filesByUrl.get(t?.preview);
    if(!file || file.size>32*1024*1024 || t.duration>900 || uiSettings.game || !prefs?.bars)return;
    try{
      const ctx=new OfflineAudioContext(1,1,8000);
      const buffer=await ctx.decodeAudioData(await file.arrayBuffer());
      if(token!==revision)return;
      const samples=buffer.getChannelData(0);
      const step=Math.ceil(samples.length/peaks.length);
      for(let i=0;i<peaks.length;i++){
        let peak=0;
        for(let j=i*step;j<Math.min(samples.length,(i+1)*step);j+=4)peak=Math.max(peak,Math.abs(samples[j]));
        peaks[i]=peak;
      }
      decoded=true;outlineVersion++;drawWave();
    }catch{/* Unsupported decoders still get live levels. */}
  }
  // Cache the mirrored envelope. Seeking only changes the clipping boundary.
  function envelope(ctx,w,h){
    const old=outlines.get(ctx);
    if(old?.version===outlineVersion && old.w===w && old.h===h)return old.path;
    const path=new Path2D(),n=peaks.length,mid=h/2;
    const radius=i=>1+peaks[i]*Math.max(0,mid-2);
    for(const sign of [-1,1]){
      const from=sign<0?0:n-1,dx=-sign*w/(n-1);
      let x=sign<0?0:w,y=mid+sign*radius(from);
      path.lineTo(x,y);
      for(let i=from-sign;i>=0&&i<n;i-=sign){
        const next=mid+sign*radius(i);
        path.quadraticCurveTo(x,y,x+dx/2,(y+next)/2);
        x+=dx;y=next;
      }
      path.lineTo(x,y);
    }
    path.closePath();
    outlines.set(ctx,{version:outlineVersion,w,h,path});
    return path;
  }
  function bars({ctx,w,h},ratio,pr){
    if(!prefs?.bars)return false;
    if(!decoded && state.playing && !state.sdkActive && eqAnalyser && pr.dur){
      const slot=Math.min(peaks.length-1,Math.floor(ratio*peaks.length));
      const level=(vizData[3]+vizData[12]+vizData[42])/765;
      if(level>peaks[slot]){peaks[slot]=level;outlineVersion++;}
    }
    const path=envelope(ctx,w,h),head=ratio*w;
    ctx.fillStyle=document.body.dataset.scheme==="light"?"#27232d":"#faf8f4";
    ctx.globalAlpha=.32;ctx.fill(path);ctx.globalAlpha=1;
    if(pr.dur){
      ctx.save();ctx.beginPath();ctx.rect(0,0,head,h);ctx.clip();ctx.fill(path);ctx.restore();
      ctx.fillRect(Math.max(0,Math.min(w-2,head-1)),0,2,h);
    }
    return true;
  }
  function init(){
    prefs={mode:"mood",mood:"normal",artists:[],exclude:[],english:false,...LS.get("nw_mix",{})};
    const styles={line:"Линия",pulse:"Пульс",peaks:"Звуковая волна",classic:"Классика"};
    const applyStyle=style=>{
      document.body.dataset.seek=prefs.seek=style;
      prefs.bars=style==="peaks";
      for(const b of $$("#seekStyles button"))b.setAttribute("aria-pressed",b.dataset.style===style);
    };
    $("#waveRefresh").insertAdjacentHTML("afterend",'<button id="mixPreferences" title="Настройки волны" aria-label="Настройки волны">'+icon("M3 7h3m4 0h11M3 17h11m4 0h3M6 4h4v6H6zM14 14h4v6h-4z")+'</button>');
    $("#mixPreferences").onclick=options;
    $("#npLikeBtn").insertAdjacentHTML("afterend",'<button hidden class="icon-btn" id="nowMenu" title="Действия с треком" aria-label="Действия с треком" aria-haspopup="menu">'+icon("M5 12h.1M12 12h.1M19 12h.1")+'</button>');
    $("#nowMenu").onclick=e=>{
      const rect=e.currentTarget.getBoundingClientRect();
      trackMenu(e.currentTarget.closest(".now-playing"),rect.left,rect.top);
    };
    $("#waveSettings").insertAdjacentHTML("beforeend",'<button class="text-link" id="editMix">Настроить волну</button>');
    $("#editMix").onclick=options;
    $("#waveGrid").insertAdjacentHTML("afterend",'<div id="personalHome"><section hidden><div class="section-heading"><h2 class="section-title">Твои артисты</h2></div><div class="personal-artists" id="personalArtists"></div></section><section hidden><div class="section-heading"><h2 class="section-title">Рекомендуемые треки</h2></div><div id="personalTracks"></div></section></div>');
    $("#homeJump").insertAdjacentHTML("afterbegin",'<button id="personalProfile">'+icon("M4 20v-6m5 6V4m6 16V9m5 11V6")+'<b>Мой профиль</b></button>');
    $("#personalProfile").onclick=()=>switchView("profile");
    $("#main").insertAdjacentHTML("beforeend",'<section class="view" id="view-profile"><h2 class="section-title">Музыкальный профиль</h2><p id="profileTotal" class="muted"></p><h3>Часто слушаете</h3><div id="profileArtists" class="personal-artists"></div><h3>Топ треков</h3><div id="profileRows"></div></section>');
    $("#libraryModes").insertAdjacentHTML("beforeend",'<button type="button" data-kind="offline" aria-pressed="false">Скачанное</button>');
    $("#appearanceCard").insertAdjacentHTML("afterend",`<section id="playerExtras" class="personal-settings">
      <h2>Плеер</h2><div class="personal-options"><button id="openProfile">Музыкальный профиль</button><button id="sleepShortcut">Сон-таймер</button><button id="openNews">Что нового</button></div>
      <h4>Полоса перемотки</h4>
      <div id="seekStyles" class="personal-options" role="group" aria-label="Полоса перемотки">
        ${Object.entries(styles).map(([id,label])=>`<button data-style="${id}">${label}</button>`).join("")}
      </div>
      <p>Средняя кнопка мыши открывает раздел, артиста, альбом или плейлист в фоне и закрывает вкладку. Ctrl+T создаёт новую вкладку, Ctrl+W закрывает текущую.</p></section>`);
    $("#openProfile").onclick=$("#personalProfile").onclick;
    $("#sleepShortcut").onclick=sleep;
    applyStyle(Object.hasOwn(styles,prefs.seek)?prefs.seek:"line");
    $("#seekStyles").onclick=e=>{
      const b=e.target.closest("[data-style]");
      if(!b)return;
      applyStyle(b.dataset.style);LS.set("nw_mix",prefs);track(state.current);drawWave();
    };
    initTabs();
    $("#main").insertAdjacentHTML("beforeend",'<section class="view" id="view-radio"><header class="hub-heading"><h2 class="section-title">Радио по треку</h2><button id="radioPlay" class="btn-primary">Слушать сначала</button></header><h3 id="radioTitle"></h3><p class="muted" id="radioCount"></p><div id="radioRows"></div></section>');
    window.addEventListener("pagehide",()=>remember(true));
    audio.addEventListener("timeupdate",()=>remember());
    audio.addEventListener("pause",()=>remember(true));
    audio.addEventListener("seeked",()=>remember(true));
    setInterval(()=>{if(state.sdkActive&&state.playing)remember();},5000);
    MediaVault.all("tracks").then(connectFiles).catch(()=>toast("Не удалось открыть скачанные треки")).finally(restore);
  }
  return {init,menu,action,visit,seeds,filter,home,profile,historyChanged,saved,track,bars,clearResume,snapshot,
    resume:()=>pending,starting(){remember(true);pending=null;},heading,icon};
})();
