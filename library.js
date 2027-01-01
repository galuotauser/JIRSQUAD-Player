"use strict";
// Artist pages and playlist imports. Artist lookups are user-initiated;
// the recommendation engine never submits the library to a server.
const Collection = (() => {
  let profile = null;
  const unique = tracks => {
    const found = new Map();
    const priority = t => t.local && filesByUrl.has(t.preview) ? 5 :
      t.uri && spotifyToken() ? 4 : t.source==="soundcloud" && t.preview ? 3 : t.preview ? 2 : 1;
    for(const t of tracks.filter(Boolean)) {
      const id = Wave.identity(t);
      if(!found.has(id) || priority(t)>priority(found.get(id))) found.set(id,t);
    }
    return [...found.values()];
  };
  function artistLink(name,provider='') {
    if(!name || ["Локальный файл","Неизвестный исполнитель"].includes(name)) return esc(name);
    if(["youtube","youtubeMusic","ytmusic"].includes(provider))name=name.replace(/\s*[-–—]\s*Topic$/i,"");
    // Keep the original display credits, including separators.
    return name.split(/(, | feat\.? | ft\.? | & | x )/i).map((part,i)=>
      i%2 ? esc(part) : '<button class="artist-link" data-action="artist" data-provider="'+esc(provider)+'" data-artist="'+esc(part)+'">'+esc(part)+'</button>'
    ).join("");
  }
  function favorites() {
    $("#homeArtists").innerHTML=state.likedArtists.slice(0,4).map(name=>
      '<button data-action="artist" data-artist="'+esc(name)+'">'+HEART_SVG+'<b>'+esc(name)+'</b></button>').join("");
    $("#followedArtists").innerHTML=state.likedArtists.map(a=>
      '<button class="artist-tile" data-action="artist" data-artist="'+esc(a)+'"><span>'+esc(a.slice(0,1).toUpperCase())+'</span>'+esc(a)+'</button>'
    ).join("") || emptyCollection("artists");
  }
  function followLabel() {
    const on=state.likedArtists.some(a=>Wave.artistId(a)===profile.id);
    $("#artistFollow").innerHTML=HEART_SVG+(on?"В любимых":"Нравится");
    $("#artistFollow").classList.toggle("liked",on);
    $("#artistFollow").setAttribute("aria-pressed",on);
  }
  const matches = (t,id) => {
    const credited=Wave.creditedTrack(t);
    return Wave.artistId(credited.artist)===id || Wave.credits(credited).includes(id);
  };
  function portrait(name,photo,cover){
    const initial=document.createElement("span");
    initial.textContent=Array.from(name)[0]?.toUpperCase()||"";
    initial.setAttribute("aria-hidden","true");
    const images=[MusicIndex.importedCover(photo),cover].filter(Boolean)
      .map(url=>coverSource({cover:url})).filter(src=>src!==APP_ART);
    if(!images.length)return initial;
    const img=new Image();
    img.alt="";img.loading="lazy";
    img.onerror=()=>{
      unavailableCovers.add(img.getAttribute("src"));
      if(unavailableCovers.size>256)unavailableCovers.delete(unavailableCovers.values().next().value);
      if(images.length)img.src=images.shift();
      else img.replaceWith(initial);
    };
    img.src=images.shift();
    return img;
  }
  function paintArtist() {
    if(!profile) return;
    const p=profile, tracks=state.lists.artist=p.tracks;
    const cover=tracks.find(t=>t.cover);
    if(p.lastCover!==cover?.cover || p.lastPhoto!==p.photo || !p.painted){
      p.painted=true;p.lastCover=cover?.cover;p.lastPhoto=p.photo;
      $("#artistImage").replaceChildren(portrait(p.name,p.photo,cover?.cover));
    }
    $("#artistName").textContent=p.name;
    $("#artistPlay").disabled=!tracks.length;
    const next=p.sources.some(src=>!src.done);
    const button=$("#artistMore");
    button.disabled=!!p.busy;
    button.textContent=p.busy?"Загружаем…":p.error?"Повторить загрузку":p.buffer.length?"Показать ещё":"Загрузить ещё релизы";
    show("#artistMore",!!(p.buffer.length || next));
    const status=p.busy?"обновляем каталог":p.error?"часть источников не ответила":
      !p.sources.length?"только медиатека":p.buffer.length || next?"есть ещё записи":"доступные записи";
    $("#artistStatus").textContent="Загружено: "+tracks.length+" · "+status;
    renderRows($("#artistTracks"),tracks,"artist");
    followLabel();
    refreshPlayingMarks();
  }
  function shelf(provider){
    return {provider,stage:"start",offset:0,artistId:"",done:false,albums:[],seenAlbums:new Set(),seenPages:new Set()};
  }
  async function fetchShelf(p,src){
    const provider=src.provider;
    if(src.done)return [];
    if(["soundcloud","youtube","audius"].includes(provider)){
      const rows=await (provider==="soundcloud"?searchSoundCloud(p.name,11000):
        provider==="youtube"?searchYouTube(p.name):catalogue("audio.search",{query:p.name},11000));
      src.done=true;
      return (rows||[]).filter(t=>matches(t,p.id));
    }
    if(provider==="spotify"){
      if(!spotifyToken()){src.done=true;return [];}
      const page=await spotifyApi("search?type=track&limit=10&offset="+src.offset+"&q="+encodeURIComponent('artist:"'+p.name.replace(/"/g,"")+'"'));
      const raw=page?.tracks?.items||[];
      src.offset+=raw.length;
      src.done=!page?.tracks?.next || !raw.length || src.offset>=1000;
      return raw.map(mapSpotifyTrack).filter(t=>t && matches(t,p.id));
    }
    const request=(stage,extra={})=>desktop("artist.page",{provider,stage,name:p.name,artistId:src.artistId,...extra},21000);
    if(src.stage==="start" || src.stage==="search"){
      const page=await request(src.stage,{offset:src.offset});
      src.artistId=page.artistId||src.artistId;
      const signature=page.tracks.map(key).join("|");
      const repeated=src.seenPages.has(signature);src.seenPages.add(signature);
      if(!repeated && Number.isInteger(page.next) && page.next>src.offset){
        src.offset=page.next;src.stage="search";
      } else if(src.artistId) {src.offset=0;src.stage="releases";}
      else src.done=true;
      return page.tracks.filter(t=>matches(t,p.id) || (!!src.artistId && t.artistId===src.artistId));
    }
    // Artist and album identifiers are resolved independently per service.
    // Never use the number left after filtering or deduplication as a cursor.
    if(!src.albums.length && src.stage==="releases"){
      const page=await request("releases",{offset:src.offset});
      for(const album of page.releases){
        if(!src.seenAlbums.has(album.id)){
          src.seenAlbums.add(album.id);src.albums.push({...album,offset:0});
        }
      }
      if(Number.isInteger(page.next) && page.next>src.offset && src.albums.length)src.offset=page.next;
      else src.stage="last";
    }
    if(!src.albums.length){src.done=true;return [];}
    const batch=src.albums.slice(0,provider==="apple"?1:2);
    const pages=await Promise.allSettled(batch.map(album=>request("album",{albumId:album.id,title:album.title,offset:album.offset})));
    const tracks=[];
    for(const [i,result] of pages.entries()){
      const album=batch[i];
      if(result.status!=="fulfilled"){
        album.failures=(album.failures||0)+1;
        p.error=true;
        if(album.failures<2)continue;
      } else {
        const page=result.value;
        for(const t of page.tracks){
          if(!(matches(t,p.id) || (src.artistId && t.artistId===src.artistId)))continue;
          if(!t.cover)t.cover=album.cover||"";
          tracks.push(t);
        }
        if(Number.isInteger(page.next) && page.next>album.offset){album.offset=page.next;continue;}
      }
      src.albums.splice(src.albums.indexOf(album),1);
    }
    src.done=src.stage==="last" && !src.albums.length;
    return tracks;
  }
  function drain(p) {
    p.tracks.push(...p.buffer.splice(0,80));
  }
  async function more() {
    const p=profile;
    if(!p || p.busy)return;
    if(p.buffer.length){drain(p);paintArtist();return;}
    if(!p.sources.some(s=>!s.done))return;
    p.busy=true;p.error=false;paintArtist();
    try {
      // Show the first available songs even when a slower provider is still pending.
      const pages=await Promise.allSettled(p.sources.map(async source=>{
        const rows=await fetchShelf(p,source);
        if(profile===p && !p.tracks.length && rows.length){
          p.tracks=Wave.discography(rows,recommendationPlayable).slice(0,10);
          paintArtist();
        }
        return rows;
      }));
      if(profile!==p)return;
      // Interleave pages so a large release catalogue cannot hide other providers.
      // Keep positions stable while upgrading duplicates already on screen.
      const batches=pages.filter(r=>r.status==="fulfilled").map(r=>r.value);
      if(batches.length!==pages.length)p.error=true;
      const batch=[];
      const length=Math.max(0,...batches.map(rows=>rows.length));
      for(let i=0;i<length;i++)for(const rows of batches)if(rows[i])batch.push(rows[i]);
      const combined=Wave.discography([...p.tracks,...batch],recommendationPlayable);
      p.buffer=combined.splice(p.tracks.length);
      p.tracks=combined;
      drain(p);
    } finally { if(profile===p){p.busy=false;paintArtist();} }
  }
  function openAlbum(t,origin){
    if(!t.album || t.source==="soundcloud")return;
    const back=$(".view.active").id.slice(5),scroll=$("#main").scrollTop;
    const tracks=MusicIndex.entries({local:state.localTracks,liked:origin,
      playlists:[...state.playlists,{tracks:state.liked},{tracks:state.lists.artist||[]},
        {tracks:t.source==="demo"?DEMO:[]}],history:state.history})
      .filter(x=>x.source===t.source && x.album===t.album && (x.local || Wave.norm(x.artist)===Wave.norm(t.artist)));
    const cover=tracks.find(x=>x.cover)||t;
    state.lists.album=tracks;
    $("#albumImage").innerHTML=coverImg(cover,"album-cover",true);
    $("#albumTitle").textContent=t.album;
    const artists=new Set(tracks.map(x=>x.artist));
    $("#albumInfo").textContent=(artists.size===1?t.artist:"Разные исполнители")+" · "+
      (SRC_LABEL[t.source]||t.source)+" · Найдено треков — "+tracks.length;
    $("#albumPlay").disabled=!tracks.some(libraryPlayable);
    $("#albumPlay").onclick=()=>playFromList(tracks.filter(libraryPlayable),0);
    $("#albumBack").onclick=()=>{switchView(back==="album"?"library":back);$("#main").scrollTop=scroll;};
    setPlayerPanel();
    renderRows($("#albumList"),tracks,"album");
    switchView("album",{track:t,origin:tracks});
  }
  function openArtist(name, online=true) {
    const id=Wave.artistId(name);
    if(!id) return;
    const hit=state.lists.searchArtists?.find(a=>a.id===id);
    name=hit?.name||name.replace(/\s*[-–—]\s*Topic$/i,"").trim();
    if(!$("#fsView").classList.contains("hidden")) closeFs();
    setPlayerPanel();
    const back=$(".view.active").id.slice(5);
    const pool=[state.current,...state.localTracks,...state.liked,...state.history,...state.lists.chart,
      ...state.lists.search,...(state.lists.wave||[]),...state.queue,...state.playlists.flatMap(p=>p.tracks)];
    const providers=["apple","deezer","youtube","soundcloud","audius"];
    if(spotifyToken())providers.unshift("spotify");
    const sources=online?providers.map(shelf):[];
    const tracks=Wave.discography(pool.filter(t=>t && matches(t,id)),recommendationPlayable);
    const p=profile={id,name,sources,buffer:[],back:back==="artist"?profile?.back||"home":back,
      tracks,photo:hit?.photo||tracks.find(t=>t.artistPhoto)?.artistPhoto};
    switchView("artist",{name,online});
    paintArtist();
    if(online && !p.photo && !window.MobileAudio)searchArtistNames(name).then(rows=>{
      if(profile!==p)return;
      p.photo=rows.find(a=>Wave.artistId(a.name)===id)?.photo;
      if(p.photo)paintArtist();
    }).catch(()=>{});
    if(online)return more();
  }
  function record(t) {
    const id=Wave.identity(t), last=state.listens[id];
    state.listens[id]={count:Math.min(9999,(last?.count||0)+1),at:Date.now()};
    const items=Object.entries(state.listens);
    if(items.length>1500) state.listens=Object.fromEntries(items.sort((a,b)=>b[1].at-a[1].at).slice(0,1500));
    LS.set("nw_listens",state.listens);
  }
  function detect(url) {
    if(/^spotify:(track|playlist|album|artist):/.test(url) || /^[A-Za-z0-9]{22}$/.test(url)) return "spotify";
    let host;try {host=new URL(url).hostname;}catch{return null;}
    if(host==="music.apple.com")return "apple";
    if(host==="music.youtube.com")return "youtubeMusic";
    if(host==="youtu.be" || /(^|\.)youtube\.com$/.test(host))return "youtube";
    if(/(^|\.)(deezer\.com|deezer\.page\.link)$/.test(host))return "deezer";
    if(/(^|\.)tiktok\.com$/.test(host))return "tiktok";
    if(host==="open.spotify.com" || host==="spotify.link") return "spotify";
    if(/(^|\.)soundcloud\.com$/.test(host)) return "soundcloud";
    if(/^music\.yandex\./.test(host)) return "yandex";
    if(/(^|\.)vk\.(ru|com)$/.test(host)) return "vk";
    return null;
  }
  function pasted(text) {
    const out=[], pending=[];
    const push=(artist,title)=>{
      if(!title?.trim() || !artist?.trim()) return;
      out.push({artist:artist.trim().slice(0,200),title:title.trim().slice(0,200)});
    };
    const flush=()=>{while(pending.length>=2){const [title,artist]=pending.splice(0,2);push(artist,title);}pending.length=0;};
    for(let line of text.split(/\r?\n/)) {
      line=line.trim().replace(/^\d{1,4}[.)]\s*/,"");
      if(!line || /^\d{1,4}$/.test(line)) continue;
      if(/^(?:\d+:)?\d{1,2}:\d\d$/.test(line)){flush();continue;}
      line=line.replace(/\s+(?:\d+:)?\d{1,2}:\d\d$/,"").trim();
      const parts=line.split(/\s+[—–-]\s+/), cells=line.split(/\t+/).filter(Boolean);
      if(parts.length>1){flush();push(parts.shift(),parts.join(" — "));}
      else if(cells.length>=2){flush();push(cells[1],cells[0]);}
      else {pending.push(line);if(pending.length===2)flush();}
    }
    flush();
    return out;
  }
  function richPaste(html) {
    // An inert template never loads images or runs active content from a paste.
    const frag=document.createElement("template");
    frag.innerHTML=html.slice(0,4000000);
    const rows=frag.content.querySelectorAll('.audio_row,[class*="CommonTrack_root"],[class*="AudioRow__root"],.d-track,tr');
    const text=(row,selector)=>row.querySelector(selector)?.textContent?.trim().replace(/\s+/g," ").slice(0,200);
    const entries=[];
    for(const row of rows){
      const title=text(row,'.audio_row__title_inner,.audio_row__title,[class*="Meta_title__"],[class*="AudioRow__title"],.d-track__title,a[href*="/track/"]');
      const artist=text(row,'.audio_row__performers,[class*="Meta_artists__"],[class*="AudioRow__performer"],.d-track__artists,a[href*="/artist/"]');
      if(title && artist)entries.push(artist+" — "+title);
    }
    return entries.join("\n");
  }
  function mapped(item,platform) {
    // Search URLs are derived on demand. Repeating six encoded queries per
    // recording can exhaust localStorage for a single large playlist.
    const {artist,title,uri}=item,external={};
    if(item.url){
      const link=serviceUrl(item.url);
      if(link?.id===platform)external[platform]=link.url;
    }
    if(platform==="yandex" && /^\/(?:album\/\d+\/)?track\/\d+$/.test(item.path))external.yandex="https://music.yandex.ru"+item.path;
    if(platform==="vk" && /^\/audio-?\d+_\d+$/.test(item.path))external.vk="https://vk.com"+item.path;
    if(platform==="spotify" && uri && /^spotify:track:[A-Za-z0-9]{22}$/.test(uri)){
      const id=uri.slice(14);
      return {id:"sp"+id,source:"spotify",platform,uri,artist,title,external:{spotify:"https://open.spotify.com/track/"+id},preview:"",cover:""};
    }
    return {id:"ref:"+Wave.identity(item),source:platform,platform,artist,title,preview:"",cover:"",external,
      duration:Number.isFinite(item.duration)?item.duration:0,lookup:platform!=="spotify"};
  }
  function openImport(platform="auto",link="") {
    switchView("services");
    $("#quickImportPlatform").value=platform;
    if(link){$("#quickImportUrl").value=link;$("#importFallback").open=false;$("#importStatus").textContent="";}
    $("#importCard").scrollIntoView({block:"center",behavior:motionLimited()?"instant":"smooth"});
    $("#quickImportUrl").focus({preventScroll:true});
  }
  const serviceHosts={
    yandex:["music.yandex.ru","music.yandex.com","music.yandex.kz","music.yandex.by"],
    vk:["vk.com","vk.ru","music.vk.com","m.vk.com","m.vk.ru"],
    youtubeMusic:["music.youtube.com"],spotify:["open.spotify.com","spotify.link"],
    soundcloud:["soundcloud.com","www.soundcloud.com","on.soundcloud.com","m.soundcloud.com"],
    apple:["music.apple.com"],deezer:["www.deezer.com","deezer.com","link.deezer.com","deezer.page.link"]
  };
  function serviceUrl(text){
    try{
      const url=new URL(text.trim()),id=detect(url.href);
      if(url.protocol==="https:" && !url.username && !url.password && !url.port &&
         serviceHosts[id]?.includes(url.hostname) && url.pathname!=="/")return {id,url:url.href};
    }catch{}
    return null;
  }
  function services(link=""){
    const logos=Object.entries(serviceHosts).map(([id,[host]])=>{
      const art={yandex:"yandexmusic",youtubeMusic:"youtubemusic",apple:"applemusic"}[id]||id;
      const logo=id==="deezer"?'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M3 9v5m4.5-9v12M12 7v13m4.5-15v12M21 9v5"/></svg>':`<img src="brands/${art}.svg" alt="" width="17" height="17">`;
      return `<a data-catalog="${id}" href="https://${host}/" target="_blank" rel="noopener noreferrer">${logo}${SRC_LABEL[id]}</a>`;
    }).join("");
    showModal(Listening.heading("Музыкальные сервисы")+`
      <div id="serviceHub" class="personal-form">
        <nav aria-label="Открыть сайт сервиса">${logos}</nav>
        <div class="service-input">
          <label for="serviceUrl">Ссылка на трек, альбом или плейлист</label>
          <input type="url" id="serviceUrl" autocomplete="off" spellcheck="false" maxlength="3000" placeholder="Вставьте публичную ссылку">
          <a id="serviceOriginal" target="_blank" rel="noopener noreferrer" hidden></a>
        </div>
        <p id="serviceStatus" role="status"></p>
        <div class="personal-options">
          <button id="serviceListen" class="personal-primary"><svg ${SVG_ATTRS} aria-hidden="true"><path fill="currentColor" stroke="none" d="M6 4q0-2 2-1l13 8q1 1 0 2L8 21q-2 1-2-1z"/></svg>Слушать</button>
          <button id="serviceSave">${LIST_SVG}Импортировать</button>
        </div>
        <button id="serviceAdvanced" class="text-link">Вставить список треков или выбрать плейлист</button>
      </div>`);
    const hub=$("#serviceHub"),input=$("#serviceUrl"),status=$("#serviceStatus"),original=$("#serviceOriginal");
    const listen=$("#serviceListen"),save=$("#serviceSave");
    input.value=link;
    function update(){
      const match=serviceUrl(input.value);
      for(const a of hub.querySelectorAll("[data-catalog]"))a.classList.toggle("selected",a.dataset.catalog===match?.id);
      original.hidden=!match;
      if(match){
        original.href=match.url;
        original.textContent="Открыть оригинал · "+SRC_LABEL[match.id];
      }else original.removeAttribute("href");
      listen.disabled=save.disabled=!match;
      status.textContent=!match && input.value.trim()?"Проверьте ссылку. Нужен публичный адрес HTTPS одного из сервисов выше.":
        "«Слушать» запустит очередь без сохранения. Если оригинал недоступен, плеер поищет запись по исполнителю и названию.";
    }
    input.oninput=update;update();input.focus();
    input.onkeydown=e=>{if(e.key==="Enter"&&!e.isComposing)listen.click();};
    listen.onclick=()=>playlist(hub,true);
    save.onclick=()=>playlist(hub);
    $("#serviceAdvanced").onclick=()=>{
      const match=serviceUrl(input.value);
      closeModal();openImport(match?.id,match?.url);
      $("#importFallback").open=true;
      $("#quickImportLines").focus();
    };
  }
  let importEpoch=0;
  function importBusy(busy){
    $("#quickImportBtn").disabled=busy;
    $("#quickImportCancel").hidden=!busy;
    for(const input of $$("#importCard input,#importCard textarea,#importCard select"))input.disabled=busy;
  }
  function cancelImport(){
    importEpoch++;importBusy(false);
    $("#importStatus").textContent="Импорт отменён. Ничего не сохранено.";
  }
  let localImport=null;
  async function importM3u(file){
    const status=$("#m3uStatus");
    if(!file || !/\.(?:m3u8?|pls)$/i.test(file.name))return;
    if(file.size>1024*1024){status.textContent="Плейлист больше 1 МБ.";return;}
    localImport?.abort();
    const job=localImport=new AbortController();
    const stop=$("#stopLocalImport");
    stop.hidden=false;
    stop.onclick=()=>{job.abort();stop.hidden=true;status.textContent="Импорт отменён. Ничего не сохранено.";};
    status.textContent="Сопоставляем с локальной библиотекой…";
    try{
      const text=await file.text();
      if(job.signal.aborted)return;
      if(LocalMedia.scanPlaylist(text).length>10000)throw Error("В списке больше 10 000 строк с треками.");
      const files=state.localTracks.map(track=>{
        const f=filesByUrl.get(track.preview);
        return f?{track,name:f.name,path:f.webkitRelativePath}:null;
      }).filter(Boolean);
      const result=await LocalMedia.matchAsync(text,files,job.signal,({done,total})=>{
        status.textContent="Сопоставляем записи · "+done+" из "+total;
      });
      if(!result || job.signal.aborted)return;
      const {tracks,missing,duplicates,remote}=result;
      const summary=tracks.length+" добавлено · "+missing+" не найдено · "+duplicates+" повторов · "+remote+" сетевых ссылок пропущено";
      if(!tracks.length){status.textContent=summary;return;}
      const item={id:Date.now(),name:file.name.replace(/\.(?:m3u8?|pls)$/i,"").slice(0,90)||"Импорт M3U",tracks,partial:missing+remote>0};
      const next=[item,...state.playlists];
      localStorage.setItem("nw_playlists",MusicIndex.serialize(next));
      state.playlists=next;state.currentPlaylistId=0;
      Wave.listChanges(waveSession,item);persistWaveSession();
      renderUserLists();rebuildWave();status.textContent=summary;
      switchView("playlist");toast(summary);
    }catch(error){if(!job.signal.aborted)status.textContent=error.message||"Не удалось сохранить плейлист.";}
    finally{if(localImport===job){localImport=null;stop.hidden=true;}}
  }
  function riffTracks(result){
    const platform=result.platform;
    return result.tracks.map(item=>{
      const t=mapped(item,platform);
      t.riffId=item.id;
      t.cover=MusicIndex.importedCover(item.cover);
      t.album=item.album || "";
      if(platform==="spotify"){
        t.publicLink=true;
        if(/^[a-zA-Z0-9]{22}$/.test(item.id)){
          t.id="sp"+item.id;t.uri="spotify:track:"+item.id;
          t.external.spotify="https://open.spotify.com/track/"+item.id;
        }
      }else if(platform==="soundcloud" && /^\d+$/.test(item.id)){
        t.id="sc"+item.id;t.preview="/api/sc/stream/"+item.id;
      }else if(item.id)t.id=platform+":"+item.id;
      return t;
    });
  }
  async function playLink(url,button){
    button.disabled=true;
    try{
      const data=await desktop("riff.import",{url},120000);
      if(!button.isConnected)return;
      if(!data?.tracks?.length)throw Error();
      await playFromList(riffTracks(data),0,null,true);
    }catch{toast("Не удалось открыть запись");}
    finally{button.disabled=false;}
  }
  function mergeTracks(old,tracks){
    const seen=new Set(old.map(key));
    return old.concat(tracks.filter(t=>{
      if(seen.has(key(t)))return false;
      seen.add(key(t));return true;
    }));
  }
  async function readExports(files){
    const likes=[],lists=[];
    try{
      for(const file of files){
        const body=await file.text();
        let data,platform="apple";
        if(/\.csv$/i.test(file.name))data=RiffExports.csv(body);
        else{
          const json=JSON.parse(body);
          data=RiffExports.spotify(json);
          if(data.likes.length || data.playlists.length)platform="spotify";
          else data=RiffExports.apple(json);
        }
        const convert=tracks=>riffTracks({platform,tracks});
        likes.push(...convert(data.likes));
        for(const p of data.playlists)lists.push({id:Date.now()+lists.length,name:p.name,tracks:convert(p.tracks)});
      }
      if(!likes.length && !lists.length)return toast("В файлах не найдено треков");
      const nextLikes=mergeTracks(state.liked,likes),nextLists=lists.concat(state.playlists);
      const oldLikes=localStorage.getItem("nw_liked");
      localStorage.setItem("nw_liked",MusicIndex.serialize(nextLikes));
      try{localStorage.setItem("nw_playlists",MusicIndex.serialize(nextLists));}
      catch(e){
        if(oldLikes===null)localStorage.removeItem("nw_liked");else localStorage.setItem("nw_liked",oldLikes);
        throw e;
      }
      state.liked=nextLikes;state.playlists=nextLists;
      if(lists.length)state.currentPlaylistId=0;
      renderUserLists();rebuildWave();switchView(lists.length?"playlist":"liked");
      toast("Плейлистов · "+lists.length+" / Избранных записей в файлах · "+likes.length);
    }catch{toast("Не удалось прочитать или сохранить выгрузку");}
  }
  const syncing=new Set();
  async function syncPlaylist(p,manual=false){
    if(!p?.syncUrl || syncing.has(p.id))return;
    syncing.add(p.id);
    if(manual)toast("Проверяем плейлист…");
    try{
      const data=await desktop("riff.import",{url:p.syncUrl},120000);
      if(!data?.tracks?.length)throw Error();
      const index=state.playlists.findIndex(x=>x.id===p.id && x.syncUrl===p.syncUrl);
      const current=state.playlists[index];
      if(!current || (!manual && !current.syncEnabled))return;
      const seen=new Set(current.tracks.map(key));
      const added=riffTracks(data).filter(t=>{
        if(seen.has(key(t)))return false;
        seen.add(key(t));return true;
      });
      const updated={...current,tracks:current.tracks.concat(added),partial:data.partial,lastSyncedAt:Date.now()};
      const next=state.playlists.slice();next[index]=updated;
      localStorage.setItem("nw_playlists",MusicIndex.serialize(next));
      state.playlists=next;
      if(added.length){Wave.listChanges(waveSession,updated);persistWaveSession();rebuildWave();}
      renderUserLists();
      if(manual || added.length)toast(added.length?"Новых треков · "+added.length:"Новых треков нет");
    }catch{if(manual)toast("Обновить плейлист не удалось. Сохранённая копия осталась на месте.");}
    finally{syncing.delete(p.id);}
  }
  async function playlist(hub=null,listen=false) {
    const btn=$("#quickImportBtn"), status=hub?$("#serviceStatus"):$("#importStatus");
    if(btn.disabled){toast("Дождитесь окончания импорта.");return;}
    const url=hub?serviceUrl($("#serviceUrl").value)?.url:$("#quickImportUrl").value.trim();
    if(hub && !url)return;
    const raw=$("#quickImportLines").value.trim(), paste=!hub && $("#importFallback").open && !!raw;
    const p=detect(url) || $("#quickImportPlatform").value;
    if(!url && !paste){status.textContent="Вставьте ссылку или скопированный список.";return;}
    if(!paste && p==="auto"){status.textContent="Проверьте ссылку и выберите площадку.";return;}
    const autoSync=!hub && $("#quickSync").checked,target=hub?"":$("#importTarget").value;
    const nameWanted=hub?"":$("#quickImportName").value.trim();
    const epoch=++importEpoch;
    const valid=()=>epoch===importEpoch && (!hub || hub.isConnected);
    const busy=value=>{
      if(!hub)return importBusy(value);
      for(const control of hub.querySelectorAll("button,input"))control.disabled=value;
    };
    busy(true);status.textContent="Читаем список…";
    let tracks=[], title="", partial=false, scId="", total=0;
    try {
      const data=!paste && url.startsWith("https://")?await desktop("riff.import",{url},120000).catch(()=>null):null;
      if(!valid())return;
      if(data?.tracks?.length){
        tracks=riffTracks(data);title=data.name;partial=data.partial;
      }else if(!hub && !paste && (p==="spotify" || SpotifyHub.isLink(url))){
        importBusy(false);return SpotifyHub.open(url);
      }else if(paste){
        const entries=pasted(raw);
        if(entries.length>1500)throw new Error("Список больше 1500 треков. Вставьте его частями.");
        tracks=entries.map(item=>mapped(item,p==="auto"?"preview":p));
      } else if(p==="soundcloud"){
        const j=await desktop("sc.resolve",{url},90000);
        if(!valid())return;
        if(!j.ok || !j.tracks?.length) throw Error("Нет доступных треков SoundCloud.");
        title=j.title;partial=!!j.partial;total=j.total||j.tracks.length;
        scId=String(j.playlistId||"");
        tracks=j.tracks.map(d=>({id:"sc"+d.id,source:"soundcloud",platform:"soundcloud",title:d.title,artist:d.artist||"",genre:d.genre||"",album:"",
          cover:(d.artwork_url||"").replace("-large","-t500x500"),duration:Math.round((d.duration_ms||0)/1000),
          preview:"/api/sc/stream/"+d.id,external:{soundcloud:d.permalink_url||""}}));
      } else {
        if(!tracks.length){
          let j;
          try { j=await desktop("playlist.read",{url},40000); }
          catch(e){if(!["vk","yandex"].includes(p))throw e;}
          if(!valid())return;
          if(["vk","yandex"].includes(p) && (!j || j.partial)) {
            status.textContent=j?"Нашли "+j.tracks.length+" из "+j.total+". Загружаем остальные…":"Читаем открытую страницу…";
            try {
              const rendered=await desktop("playlist.view",{url,total:j?.total||0},47000);
              if(!j || rendered.tracks.length>j.tracks.length) j=rendered;
            } catch(e) {if(!j)throw e;}
          }
          if(!valid())return;
          title=j.name; partial=!!j.partial;
          tracks=j.tracks.map(item=>mapped(item,j.platform));
          if(hub && j.platform==="spotify")tracks.forEach(t=>{t.publicLink=true;});
        }
      }
      if(!valid())return;
      if(!tracks.length)throw Error("Названия и исполнители не найдены. Проверьте ссылку или вставьте список треков.");
      if(listen){
        closeModal();
        if(partial)toast("В очереди только доступная часть плейлиста.");
        return playFromList(tracks,0,null,true);
      }
      if(target){
        if(target==="liked"){
          const liked=mergeTracks(state.liked,tracks);
          localStorage.setItem("nw_liked",MusicIndex.serialize(liked));state.liked=liked;
        }else{
          const next=state.playlists.slice(),i=next.findIndex(p=>String(p.id)===target);
          if(i<0)throw Error("Плейлист уже удалён");
          next[i]={...next[i],tracks:mergeTracks(next[i].tracks,tracks)};
          localStorage.setItem("nw_playlists",MusicIndex.serialize(next));
          state.playlists=next;state.currentPlaylistId=i;
        }
        renderUserLists();rebuildWave();switchView(target==="liked"?"liked":"playlist");
        status.textContent="Готово";return;
      }
      const imported={id:Date.now(),name:nameWanted||title||"Импорт · "+(SRC_LABEL[p]||"Музыка"),tracks,partial};
      if(data?.tracks?.length){
        Object.assign(imported,{syncUrl:url,syncEnabled:autoSync,lastSyncedAt:Date.now()});
        const existing=state.playlists.findIndex(p=>p.syncUrl===url);
        if(existing>=0){
          const old=state.playlists[existing];
          const next=state.playlists.slice();
          next[existing]={...old,name:nameWanted||old.name,tracks:mergeTracks(old.tracks,tracks),
            partial,syncEnabled:autoSync || old.syncEnabled,lastSyncedAt:Date.now()};
          localStorage.setItem("nw_playlists",MusicIndex.serialize(next));
          state.playlists=next;state.currentPlaylistId=existing;
          if(hub)closeModal();
          renderUserLists();rebuildWave();switchView("playlist");status.textContent="Плейлист обновлён";return;
        }
      }
      const next=state.playlists.slice();
      if(scId){
        imported.soundcloudId=scId;imported.soundcloudTotal=total;
        const old=next.findIndex(list=>list.soundcloudId===scId);
        if(old>=0){
          const saved=next[old], counts=new Map();
          for(const t of tracks)counts.set(t.id,(counts.get(t.id)||0)+1);
          for(const t of saved.tracks)counts.set(t.id,(counts.get(t.id)||0)-1);
          if([...counts.values()].some(n=>n<0))
            throw Error("В новой версии отсутствуют сохранённые треки. Старая копия оставлена без изменений.");
          imported.id=saved.id;imported.name=nameWanted||saved.name;
          next.splice(old,1);
        }
      }
      next.unshift(imported);
      try{localStorage.setItem("nw_playlists",MusicIndex.serialize(next));}
      catch{throw Error("Не удалось сохранить плейлист. Проверьте свободное место.");}
      Wave.listChanges(waveSession,imported);persistWaveSession();
      state.playlists=next;state.currentPlaylistId=0;
      renderUserLists();rebuildWave();
      if(hub)closeModal();
      else{
        $("#quickImportUrl").value=$("#quickImportLines").value=$("#quickImportName").value="";
        $("#quickImportPlatform").value="auto";
        $("#importFallback").open=false;
      }
      status.textContent=partial?"Импортирована только открытая часть плейлиста.":"Готово";
      switchView("playlist");
      toast((partial?"Доступная часть: ":"Импортировано треков: ")+tracks.length);
    }catch(error){
      if(!valid())return;
      if(hub && !tracks.length)status.textContent="Не удалось получить список треков. Откройте ссылку на сайте или вставьте скопированный список ниже.";
      else status.textContent=error.message;
      if(!hub)$("#importFallback").open=true;
    }
    finally{if(valid())busy(false);}
  }
  function init() {
    favorites();
    $("#artistMore").onclick=more;
    // Reveal already fetched pages on scroll; load additional releases only on demand.
    const watch=new IntersectionObserver(events=>{
      if(events.some(e=>e.isIntersecting) && profile?.buffer.length && $("#view-artist").classList.contains("active"))more();
    },{root:$("#main"),rootMargin:"0px 0px 260px 0px"});
    watch.observe($("#artistMore"));
    $("#artistPlay").onclick=()=>playFromList(state.lists.artist,0);
    $("#artistBack").onclick=()=>switchView(profile?.back||"home");
    $("#artistFollow").onclick=()=>{
      const i=state.likedArtists.findIndex(a=>Wave.artistId(a)===profile.id);
      if(i<0)state.likedArtists.unshift(profile.name);else state.likedArtists.splice(i,1);
      Wave.mark(waveSession,"artists",profile.id,i<0);persistWaveSession();
      LS.set("nw_artists",state.likedArtists);
      followLabel();favorites();rebuildWave();
    };
    $("#quickImportLines").onpaste=e=>{
      const html=e.clipboardData?.getData("text/html");
      if(!html)return;
      const lines=richPaste(html);
      if(!lines)return;
      e.preventDefault();
      e.target.setRangeText(lines,e.target.selectionStart,e.target.selectionEnd,"end");
    };
    $("#quickImportUrl").oninput=e=>{
      const p=detect(e.target.value.trim());
      if(p)$("#quickImportPlatform").value=p;
      if(e.target.value.trim())$("#importFallback").open=false;
      $("#importStatus").textContent="";
    };
    $("#quickImportUrl").onkeydown=e=>{if(e.key==="Enter")playlist();};
    $("#quickImportBtn").onclick=()=>playlist();
    if(!window.MobileAudio){
      $("#libraryPlay").insertAdjacentHTML("beforebegin",'<button class="btn-ghost" id="musicServices">Музыкальные сервисы</button>');
      $("#musicServices").onclick=()=>services();
      $("#quickImportBtn").insertAdjacentHTML("beforebegin",'<button type="button" class="btn-ghost" id="quickListen">Слушать по ссылке</button>');
      $("#quickListen").onclick=()=>services($("#quickImportUrl").value.trim());
    }
    $("#syncPlaylist").onclick=()=>syncPlaylist(state.playlists[state.currentPlaylistId],true);
    $("#syncToggle").onchange=event=>{
      const p=state.playlists[state.currentPlaylistId];if(!p?.syncUrl)return;
      p.syncEnabled=event.target.checked;
      try{localStorage.setItem("nw_playlists",MusicIndex.serialize(state.playlists));}
      catch{event.target.checked=p.syncEnabled=!p.syncEnabled;toast("Настройка не сохранена");}
    };
    setTimeout(async()=>{
      for(const p of state.playlists.slice())if(p.syncEnabled && p.syncUrl)await syncPlaylist(p);
    },5000);
    $("#quickImportCancel").onclick=cancelImport;
    $("#importTarget").onchange=()=>{$("#quickSync").parentElement.hidden=!!$("#importTarget").value;};
    $("#importExports").onclick=()=>$("#exportsFile").click();
    $("#exportsFile").onchange=e=>{
      const files=Array.from(e.target.files);e.target.value="";
      if(files.length)readExports(files);
    };
    $("#importM3u").onclick=()=>$("#m3uFile").click();
    $("#m3uFile").onchange=event=>{
      const file=event.target.files?.[0];event.target.value="";if(file)return importM3u(file);
    };
    $("#spotifyImportBtn").onclick=()=>SpotifyHub.open();
    $("#importPlaylistBtn").onclick=()=>openImport();
  }
  return {init,artistLink,portrait,openArtist,openAlbum,paintArtist,more,record,pasted,richPaste,detect,unique,mapped,openImport,playLink};
})();
