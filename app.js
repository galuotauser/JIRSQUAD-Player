"use strict";
/* ================= MACLOURIER | МАКЛЮРЬЕР ================= */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const audio = window.MobileAudio || $("#audio");
// Mouse and DOMRect coordinates are viewport pixels, style offsets are local.
const uiZoom = () => Number(getComputedStyle(document.documentElement).zoom)||1;

const LS = {
  get(k, d){ try{ const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; }catch{ return d; } },
  set(k, v){
    try{
      const music=["nw_liked","nw_history","nw_playlists"].includes(k);
      localStorage.setItem(k,music?MusicIndex.serialize(v):JSON.stringify(v));
    }catch{toast("Не удалось сохранить изменения. Проверьте свободное место.");}
  }
};

const state = {
  queue: [], current: null, currentIdx: -1,
  shuffle: false, repeat: 0, // 0 off, 1 all, 2 one
  liked: LS.get("nw_liked", []),
  history: LS.get("nw_history", []),
  playlists: LS.get("nw_playlists", []),
  likedArtists: LS.get("nw_artists", []),
  listens: LS.get("nw_listens", {}),
  localTracks: [],
  lists: { album:[], chart:[], demo:[], search:[], liked:[], local:[], history:[], playlist:[], queue:[] },
  searchSourceFilter: "all",
  currentPlaylistId: null,
  spotifyDeviceId: null, spotifyPlayer: null, sdkActive: false,
  pendingAddTrack: null, playing:false, waveActive:false, waveSalt:Math.floor(Date.now()/86400000),
};
const key = t => t.source + ":" + t.id;
const savedUI=LS.get("nw_ui",{})||{};
const uiSettings=Focus.settings({waveOnline:true,tray:true,autoFull:true,game:false,discord:false,...savedUI});
if(window.MobileAudio)uiSettings.coverBackground??=true;
let likedKeys=new Set(state.liked.map(key));
const isLiked = t => likedKeys.has(key(t));

/* ---------- Демо-треки (работают всегда, даже без API) ---------- */
const DEMO = Array.from({length:10}, (_,i)=>({
  id:"demo"+(i+1), source:"demo",
  title:"SoundHelix Song "+(i+1),
  artist:"SoundHelix", album:"SoundHelix Examples",
  cover:"",
  duration:0, preview:`https://www.soundhelix.com/examples/mp3/SoundHelix-Song-${i+1}.mp3`,
  external:{}
})).map(t=>({...t, external: serviceLinks(t.title,t.artist)}));

function serviceLinks(title, artist){
  const q = encodeURIComponent(title + " " + artist);
  return {
    soundcloud:`https://soundcloud.com/search?q=${q}`,
    yandex:`https://music.yandex.ru/search?text=${q}`,
    vk:`https://vk.com/audio?q=${q}`,
    spotify:`https://open.spotify.com/search/${q}`,
    deezer:`https://www.deezer.com/search/${q}`,
    apple:`https://music.apple.com/us/search?term=${q}`,
  };
}
function bestExternal(t){
  if(!t) return "#";
  const e = t.external || {};
  return e.spotify || e.soundcloud || e.yandex || e.vk || serviceLinks(t.title,t.artist).spotify;
}
function platformOf(t){ return (t && (t.platform || t.source)) || "preview"; }
const PLATFORMS = [
  {id:"spotify", name:"Spotify", logo:"S"},
  {id:"yandex", name:"Яндекс Музыка", logo:"Я"},
  {id:"vk", name:"VK Музыка", logo:"VK"},
  {id:"soundcloud", name:"SoundCloud", logo:"SC"},
];

/* ---------- Сервисы ---------- */
const SERVICES = [
  {id:"spotify", name:"Spotify", logo:"S", status:()=> spotifyToken() ? "ok":"no",
   statusText:()=> spotifyToken() ? "Подключён ✓" : "Не подключён",
   desc:"Импорт по публичной ссылке без входа. Для личной библиотеки подключите аккаунт.",
   url:"https://open.spotify.com/", btn:"Открыть Spotify"},
  {id:"yandex", name:"Яндекс Музыка", logo:"Я", status:()=>"no", statusText:"Поиск на сайте · открытые плейлисты",
   desc:"Официальный поиск, импорт списков и подбор полных записей по ссылке на трек.",
   url:"https://music.yandex.ru/", btn:"Поиск в Яндекс Музыке"},
  {id:"youtubeMusic", name:"YouTube Music", logo:"YT", status:()=>"no", statusText:"Официальные ссылки",
   desc:"Открывает треки, плейлисты и поиск в браузере. Без отдельного аудиопотока YouTube Music.",
   url:"https://music.youtube.com/", btn:"Поиск в YouTube Music"},
  {id:"vk", name:"VK Музыка", logo:"VK", status:()=>"ok", statusText:"Поиск записей",
   desc:"Импорт открытых плейлистов и поиск полных версий по названию и исполнителю.",
   url:"https://vk.com/audio", btn:"Открыть VK Музыку"},
  {id:"soundcloud", name:"SoundCloud", logo:"SC", status:()=>"no", statusText:"Доступность зависит от трека",
   desc:"Поиск и воспроизведение доступных записей. Закрытые и ограниченные записи не подменяются превью.",
   url:"https://soundcloud.com/", btn:"Открыть SoundCloud"},
];
function renderServices(){
  $("#servicesGrid").innerHTML = SERVICES.map(s=>`
    <div class="service-card">
      <div class="svc-logo" aria-hidden="true">${s.logo}</div>
      <h3>${s.name}</h3><p>${s.desc}</p>
      <button class="btn-ghost small" data-platform="${s.id}">${s.id==="spotify"?"Открыть Spotify":"Искать в "+s.name}</button>
      <div class="svc-foot">
        <span class="svc-status ${s.status()==="ok"?"ok":"no"}">● ${typeof s.statusText==="function"?s.statusText():s.statusText}</span>
      </div>
    </div>`).join("");

  updateSpotifyUI();
}

/* ---------- Форматирование ---------- */
const fmt = sec => { sec = Math.max(0, Math.floor(sec||0)); return Math.floor(sec/60)+":"+String(sec%60).padStart(2,"0"); };
const esc = s => String(s??"").replace(/[&<>"']/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const SRC_LABEL = {ytmusic:"YouTube Music",youtubeMusic:"YouTube Music",tiktok:"TikTok",spotify:"Spotify", audius:"Audius", youtube:"YouTube", yandex:"Яндекс Музыка", vk:"VK Музыка", soundcloud:"SoundCloud", local:"Локально", preview:"Каталог", demo:"Демо", deezer:"Deezer", apple:"Apple Music"};
const srcBadge = key => Focus.badge(key);
let playingSource=null, resolving=false;
function autoMatch(t, enabled=uiSettings.autoFull){
  return !!(enabled && t && !t.local && (!t.chosenSource || catalogOnly(t)) && t.source!=="demo" && t.artist && t.title);
}
function catalogOnly(t){
  return ["deezer","apple","preview","vk","yandex"].includes(t?.source);
}
function availableDuration(t){
  return (t===state.current && playingSource?.duration) || t?.duration || 0;
}
function original(t){
  const platform=platformOf(t), uri=t.external?.[platform]||"";
  if(t.source==="spotify" && SpotifyHub.direct(t.uri||uri))return {name:"Spotify",url:SpotifyHub.direct(t.uri||uri).url,direct:true};
  if(platform==="yandex" || platform==="vk"){
    const direct=platform==="yandex"?/^https:\/\/music\.yandex\.ru\/(?:album\/\d+\/)?track\/\d+$/.test(uri):
      /^https:\/\/vk\.com\/audio-?\d+_\d+$/.test(uri);
    return {name:platform==="vk"?"VK":"Яндекс",url:direct?uri:serviceLinks(t.title,t.artist)[platform],direct};
  }
  if(t.source==="apple" && /^ap\d+$/.test(t.id)){
    const direct=/^https:\/\/music\.apple\.com\//.test(uri);
    return {name:"Apple Music",url:direct?uri:"https://music.apple.com/song/"+t.id.slice(2),direct:true};
  }
  if(t.source==="deezer" && /^dz\d+$/.test(t.id))return {name:"Deezer",url:"https://www.deezer.com/track/"+t.id.slice(2),direct:true};
  return null;
}
function trackBadge(t){
  const current=t && t===state.current && playingSource ? playingSource : t;
  return srcBadge(current?.local ? "local" : platformOf(current));
}
function syncSource(){
  const t=state.current, pending=!!t && resolving;
  $("#npPreview").textContent=pending?"Ищем полную запись…":"";
  const badge=pending?'<span class="source-badge">Ищем запись…</span>':t?trackBadge(t):null;
  $("#fsSource").outerHTML=badge
    ?badge.replace('class="source-badge','id="fsSource" class="source-badge')
    :'<span id="fsSource" hidden></span>';
}
const SVG_ATTRS = `viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"`;
const HEART_SVG = `<svg class="tabler" data-icon="heart" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19.5 12.572l-7.5 7.428l-7.5 -7.428a5 5 0 1 1 7.5 -6.566a5 5 0 1 1 7.5 6.572"/></svg>`;
const PLUS_SVG = `<svg class="tabler" data-icon="plus" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5l0 14"/><path d="M5 12l14 0"/></svg>`;
const LIST_SVG = `<svg class="tabler" data-icon="playlist-add" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 8h-14"/><path d="M5 12h9"/><path d="M11 16h-6"/><path d="M15 16h6"/><path d="M18 13v6"/></svg>`;
const NOTE_SVG = `<svg class="tabler" data-icon="music" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 17a3 3 0 1 0 6 0a3 3 0 0 0 -6 0"/><path d="M13 17a3 3 0 1 0 6 0a3 3 0 0 0 -6 0"/><path d="M9 17v-13h10v13"/><path d="M9 8h10"/></svg>`;

/* ---------- Тост / модалка ---------- */
function toast(msg){
  if (uiSettings.game && !/ошиб|не удалось|недоступ|войдите|подключите|отклон|сначала|не ответил|истёк|нет превью|проверьте/i.test(msg)) return;
  const el = document.createElement("div"); el.className="toast"; el.textContent=msg;
  $("#toasts").appendChild(el); setTimeout(()=>{ el.style.opacity="0"; el.style.transition=".3s"; setTimeout(()=>el.remove(),320); }, 2600);
}
const modalRoot=$("#modalRoot");
function showModal(html){
  if($("#shelf").matches(":popover-open")){
    $("#shelf").hidePopover();
    $("#shelfButton").focus({preventScroll:true});
  }
  const toasts=$("#toasts");
  modalRoot.innerHTML=`<div class="modal-bg" data-action="close-modal-bg"><div class="modal surface">${html}</div></div>`;
  modalRoot.querySelector("h3").id="modalHeading";
  modalRoot.append(toasts);
  if(!modalRoot.open)modalRoot.showModal();
  modalRoot.querySelector("input,button")?.focus({preventScroll:true});
}
function closeModal(){
  if(!modalRoot.open)return;
  modalRoot.close();
  modalRoot.after($("#toasts"));
  modalRoot.replaceChildren();
  state.pendingAddTrack=null;
}
modalRoot.addEventListener("cancel",e=>{e.preventDefault();closeModal();});

/* ---------- Рендер треков ---------- */
const APP_ART="app-icon.svg";
const unavailableCovers=new Set();
const fileArt=new Map();
// Spotify playlist embeds supply track URIs without album art. Resolve just
// the visible entries and the playing track; share results across all views.
const albumArt=new Map(Object.entries(LS.get("nw_album_art",{})));
const artJobs=new Set(), artBackoff=new Map(), artPending=new Set();
let fetchingArt=0, saveArtTimer=0;
function artId(t){
  if(t?.source!=="spotify")return "";
  if(/^spotify:track:[A-Za-z0-9]{22}$/.test(t.uri))return t.uri.slice(14);
  return /^sp[A-Za-z0-9]{22}$/.test(t.id)?t.id.slice(2):"";
}
function trackArtwork(t){
  if(t?.source==="demo" && /^demo(?:[1-9]|10)$/.test(t.id) && !t.cover)return "print-"+t.id.slice(4)+".jpg";
  const stored=typeof t?.cover==="string"?t.cover.trim():"";
  return albumArt.get(artId(t)) || stored || (t===state.current && playingSource?.cover) || "";
}
function coverSource(t) {
  const url=fileArt.get(t?.preview) || fileArt.get(t===state.current?playingSource?.preview:null) || trackArtwork(t);
  const src=/^https:\/\/(?:[\w-]+\.)*(?:scdn\.co|spotifycdn\.com|mzstatic\.com|dzcdn\.net|ytimg\.com|sndcdn\.com)\//i.test(url)
    ? "/api/art?u="+encodeURIComponent(url) : url;
  return src && !unavailableCovers.has(src) ? src : APP_ART;
}
function needsArtwork(t){
  const id=artId(t);
  return id && !albumArt.has(id) && (!t.cover || /ytimg\.com|sndcdn\.com/.test(t.cover) || coverSource(t)===APP_ART)?id:"";
}
function requestArtwork(id,priority=false){
  if(!id || artPending.has(id) || albumArt.has(id) || artBackoff.get(id)>Date.now())return;
  if(artBackoff.size>256)artBackoff.delete(artBackoff.keys().next().value);
  artJobs.add(id);
  pumpArtwork(priority?id:null);
}
async function pumpArtwork(first){
  if(fetchingArt>=3)return;
  const id=first || (artJobs.has(artId(state.current))?artId(state.current):artJobs.values().next().value);
  if(!id)return;
  artJobs.delete(id);
  if(!document.querySelector('[data-album-id="'+id+'"]') && artId(state.current)!==id){
    queueMicrotask(pumpArtwork);return;
  }
  artPending.add(id);fetchingArt++;
  try{
    const card=await desktop("spotify.card",{url:"https://open.spotify.com/track/"+id},12000);
    if(!card?.cover || card.id!==id)throw Error();
    albumArt.set(id,card.cover);
    if(albumArt.size>1200)albumArt.delete(albumArt.keys().next().value);
    clearTimeout(saveArtTimer);
    saveArtTimer=setTimeout(()=>LS.set("nw_album_art",Object.fromEntries(albumArt)),500);
    const src=coverSource({cover:card.cover});
    for(const img of $$('[data-album-id="'+id+'"]')){
      delete img.dataset.albumId;
      img.src=src;
    }
    if(artId(state.current)===id){
      updateNowPlaying();sendPresence();
      if("mediaSession" in navigator)updateMediaSession();
    }
  }catch{artBackoff.set(id,Date.now()+60000);}
  finally{fetchingArt--;artPending.delete(id);pumpArtwork();}
}
const visibleArt=new IntersectionObserver(entries=>{
  for(const entry of entries)if(entry.isIntersecting){
    visibleArt.unobserve(entry.target);requestArtwork(entry.target.dataset.albumId);
  }
},{rootMargin:"100px"});
document.addEventListener("load",e=>{
  if(e.target instanceof HTMLImageElement && e.target.dataset.albumId)visibleArt.observe(e.target);
},true);
function albumPlaceholder(id){
  const hue=[...id].reduce((n,c)=>(n*31+c.charCodeAt(0))%360,0);
  const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="a" x2="1" y2="1"><stop stop-color="hsl('+hue+',45%,38%)"/><stop offset="1" stop-color="hsl('+((hue+45)%360)+',42%,14%)"/></linearGradient></defs><path fill="url(#a)" d="M0 0h64v64H0z"/><g fill="none" stroke="white" opacity=".8" stroke-width="2.5"><circle cx="32" cy="32" r="15"/><circle cx="32" cy="32" r="4"/></g></svg>';
  return "data:image/svg+xml,"+encodeURIComponent(svg);
}
function displayCover(t){
  const src=coverSource(t);
  return src===APP_ART && t && !t.local && t.source && t.source!=="demo"?albumPlaceholder(artId(t)||key(t)):src;
}
function coverImg(t, cls, eager=false){
  const id=needsArtwork(t);
  const thumb=cls==="tc-cover" && /^https:\/\/(?:[\w-]+\.)*dzcdn\.net\//i.test(t?.thumbnail)
    ? coverSource({cover:t.thumbnail}) : APP_ART;
  const src=thumb===APP_ART ? displayCover(t) : thumb;
  return '<img class="'+cls+(src===APP_ART?' app-art':'')+'" data-cover '+(id?'data-album-id="'+id+'" ':'')+'loading="'+(eager?'eager':'lazy')+'" src="'+esc(src)+'" alt="">';
}
function setCover(img,t) {
  const id=needsArtwork(t);
  if(id)requestArtwork(id,true);
  const src=displayCover(t);
  img.classList.toggle("app-art",src===APP_ART);
  if(img.getAttribute("src")!==src)img.src=src;
}
document.addEventListener("error",event=>{
  const img=event.target;
  if(!(img instanceof HTMLImageElement) || !img.hasAttribute("data-cover"))return;
  const src=img.getAttribute("src");
  if(!src || src===APP_ART || img.naturalWidth || img.currentSrc && img.currentSrc!==img.src)return;
  unavailableCovers.add(src);
  if(unavailableCovers.size>256)unavailableCovers.delete(unavailableCovers.values().next().value);
  const row=img.closest("[data-list][data-idx]");
  const track=row?state.lists[row.dataset.list]?.[+row.dataset.idx]:
    img.matches("#npCover,#fsCover,#continueCover,.wave-picture")?state.current:null;
  if(track?.thumbnail && src==="/api/art?u="+encodeURIComponent(track.thumbnail) && coverSource(track)!==APP_ART){
    setCover(img,track);
    return;
  }
  const id=artId(track)||img.dataset.albumId;
  if(id){
    if(albumArt.has(id)){albumArt.delete(id);artBackoff.set(id,Date.now()+60000);}
    img.dataset.albumId=id;
    img.src=albumPlaceholder(id);
  }else if(track && !track.local)img.src=albumPlaceholder(key(track));
  else setCover(img,null);
  if(src===state.current?.cover && "mediaSession" in navigator)updateMediaSession();
},true);
function trackCard(t, listName, idx){
  const playing = state.current && key(state.current)===key(t) && state.playing;
  return `<div class="track-card ${playing?"playing":""}" data-action="row-play" tabindex="0" aria-label="${esc(t.title)} · ${esc(t.artist)}" data-list="${listName}" data-idx="${idx}">
    ${listName==="wave"?`<span class="mix-number">${idx+1}</span>`:""}
    <div class="tc-cover-wrap">
      ${coverImg(t,"tc-cover",listName==="wave" && idx<5)}
      <button class="tc-play" data-action="row-play" data-list="${listName}" data-idx="${idx}" title="Играть">${Studio.icon(playing)}</button>
    </div>
    <div class="tc-title" title="${esc(t.title)}">${esc(t.title)}</div>
    <div class="tc-artist" title="${esc(t.artist)}">${Collection.artistLink(t.artist,t.source)}</div>
    ${listName==="wave"?`<div class="tc-why">${esc(t.waveReason)}</div>`:""}
    <div class="tc-foot">
      ${trackBadge(t,true)}
      <button class="icon-btn ${isLiked(t)?"on liked":""}" data-action="like" data-list="${listName}" data-idx="${idx}" title="Нравится">${HEART_SVG}</button>
      <button class="icon-btn" data-action="add" data-list="${listName}" data-idx="${idx}" title="Добавить в плейлист">${PLUS_SVG}</button>
      <span class="dur">${availableDuration(t)?fmt(Math.round(availableDuration(t))):""}</span>
    </div></div>`;
}
function albumCredit(t,listName,idx){
  if(t.source==="soundcloud")return t.genre||t.album?" · "+esc(t.genre||t.album):"";
  if(!t.album || t.album==="Мои файлы")return "";
  return ' · <button class="album-link" data-action="album" data-list="'+listName+'" data-idx="'+idx+'">'+esc(t.album)+'</button>';
}
function rowPlayGlyph(playing){
  return '<svg viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">'+
    (playing?'<rect x="3" y="6" width="2" height="5" rx="1"/><rect x="7" y="3" width="2" height="10" rx="1"/><rect x="11" y="5" width="2" height="7" rx="1"/>':
    '<path d="M5 3.8 12.2 8 5 12.2z"/>')+'</svg>';
}
function rowStatusAttrs(){
  return 'role="img" aria-label="'+(state.playing?"Сейчас играет":"На паузе")+'"';
}
function trackRow(t, listName, idx, showAlbum=true){
  const playing = listName==="queue"?idx===state.currentIdx:state.current && key(state.current)===key(t);
  const handle=listName==="queue"?'draggable="true" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" title="Перетащите или нажмите Alt + ↑ / ↓"':"";
  return `<div ${handle} class="track-row ${playing?"playing":""}" tabindex="0" data-action="row-play" data-list="${listName}" data-idx="${idx}">
    <span class="muted row-number">${idx+1}</span>
    ${coverImg(t,"tr-cover")}
    <div class="tr-main" title="${esc(t.title)} · ${esc(t.artist)}"><div class="tr-title">${esc(t.title)}</div>
      <div class="tr-artist">${Collection.artistLink(t.artist,t.source)}${showAlbum && listName!=="album"?albumCredit(t,listName,idx):""}</div>
      ${listName==="unified"?'<small class="library-state">'+esc(libraryState(t))+'</small>':""}</div>
    ${listName==="queue"?`<button class="queue-more icon-btn" data-action="more" aria-label="Действия с треком" title="Действия с треком"><svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg></button>`:`
    ${trackBadge(t,true)}
    <div class="tr-btns">
      <button class="icon-btn ${isLiked(t)?"on liked":""}" data-action="like" data-list="${listName}" data-idx="${idx}" title="Нравится">${HEART_SVG}</button>
      <button class="icon-btn" data-action="add" data-list="${listName}" data-idx="${idx}" title="В плейлист">${PLUS_SVG}</button>
      <button class="icon-btn" data-action="queue-add" data-list="${listName}" data-idx="${idx}" title="В очередь">${LIST_SVG}</button>
    </div>`}
    <span class="tr-dur"><span class="tr-signal${playing?" np-ind":""}" ${playing?rowStatusAttrs():'aria-hidden="true"'}>${playing?rowPlayGlyph(state.playing):""}</span><span class="tr-time">${availableDuration(t)?fmt(Math.round(availableDuration(t))):""}</span></span></div>`;
}
function emptyCollection(section,filtered=false){
  const [title,hint,view,action,command="browse"]={
    search:filtered
      ? ["Нет результатов","Попробуйте другое название трека или имя исполнителя.",null,"Изменить запрос","revise-search"]
      : ["Что хотите послушать?","Введите название трека, альбома или имя исполнителя в строке поиска."],
    liked:["Здесь будут ваши любимые треки","Нажмите на сердце рядом с треком, чтобы сохранить его здесь.","search","Найти музыку"],
    history:["Вы ещё ничего не слушали","Здесь появятся последние прослушанные треки.","home","К моей волне"],
    artists:["Добавьте любимых исполнителей","Откройте исполнителя по имени под треком и нажмите «Нравится».","search","Найти исполнителя"],
    playlist:["В плейлисте пока нет треков","Нажмите плюс рядом с треком и выберите этот плейлист.","search","Найти треки"],
    library:filtered
      ? ["Нет совпадений","Попробуйте другой запрос или источник.",null,"Сбросить фильтры","reset-library"]
      : ["Соберите свою медиатеку","Откройте музыку с компьютера или импортируйте плейлист."]
  }[section];
  const icon=$(section==="playlist"?"#shelfButton svg":`[data-view="${section}"] svg`);
  return `<div class="empty collection-empty">${icon.outerHTML}<h3>${title}</h3><p>${hint}</p>
    ${action?`<button class="btn-primary" data-action="${command}"${view?` data-target="${view}"`:""}>${action}</button>`:""}</div>`;
}
const rowPages=new WeakMap();
const deferredLists=new Map();
function renderRows(el, tracks, listName){
  // Keep the data, but don't build hundreds of hidden controls.
  if(["liked","history","local"].includes(listName)){
    deferredLists.delete(listName);
    if(tracks.length>32 && !el.closest(".view.active")){
      el.replaceChildren();
      el.onclick=null;
      rowPages.delete(el);
      deferredLists.set(listName,el);
      return;
    }
  }
  const old=rowPages.get(el);
  const count=old?.tracks===tracks?old.count:100;
  const page={tracks,count};
  rowPages.set(el,page);
  function more(){
    const remaining=tracks.length-page.count;
    return remaining>0?'<button class="btn-ghost more-rows">Показать ещё '+Math.min(remaining,100)+'</button>':"";
  }
  el.onclick=e=>{
    if(!e.target.matches(".more-rows"))return;
    const start=page.count;
    page.count+=100;
    e.target.outerHTML=tracks.slice(start,page.count).map((t,i)=>trackRow(t,listName,start+i)).join("")+more();
    el.querySelector('.track-row[data-idx="'+start+'"]')?.focus({preventScroll:true});
  };
  el.innerHTML = tracks.length ? tracks.slice(0,count).map((t,i)=>trackRow(t,listName,i)).join("")+more()
    : el.id==="searchResults" ? emptyCollection("search",!!lastSearchQuery)
    : listName==="local" ? ""
    : ["history","liked","playlist"].includes(listName) ? emptyCollection(listName)
    : '<div class="empty">Треков пока нет.</div>';
  if(listName==="history")$("#clearHistoryBtn").disabled=!tracks.length;
  if(listName==="playlist")$("#playPlaylistBtn").disabled=!tracks.length;
}

/* ---------- Навигация ---------- */
function switchView(name,detail){
  const leaving=$(".view.active");
  if(name!=="search")clearTimeout(searchTimer);
  $("#shelf").hidePopover();
  SpotifyHub.view(name);
  Studio.label(name);
  if(!window.MobileAudio)Listening.visit(name,detail);
  if(name==="playlist")$("#shelfButton").setAttribute("aria-current","page");
  else $("#shelfButton").removeAttribute("aria-current");
  for(const button of $$(".nav-item")){
    const selected=button.dataset.view===name;
    button.classList.toggle("active",selected);
    if(selected)button.setAttribute("aria-current","page");
    else button.removeAttribute("aria-current");
  }
  for(const button of $$(".pl-item")){
    button.classList.toggle("active",name==="playlist" && +button.dataset.idx===state.currentPlaylistId);
  }
  $$(".view").forEach(v=>v.classList.toggle("active", v.id==="view-"+name));
  if(deferredLists.has(name))renderRows(deferredLists.get(name),state.lists[name],name);
  $("#main").scrollTop = 0;
  if(name==="library")renderUnified();
  if(name==="search"){
    Signal.suggestions();
    $("#searchInput").focus();
  }
  else if(document.activeElement===$("#searchInput")) $("#searchInput").blur();
  if(name==="home" && !state.waveActive && waveChanged())rebuildWave();
  Score.page($(".view.active"),leaving);
  restartVisuals();
}
$$(".nav-item").forEach(b=>b.addEventListener("click",()=>switchView(b.dataset.view)));

/* ---------- Поиск: Deezer + Apple + Spotify ---------- */
// Share only public catalogue lookups. Keep account and playback URLs out of this cache.
const catalogueRequests=new Map();
function catalogue(op,args,timeout){
  const key=JSON.stringify([op,args]),old=catalogueRequests.get(key);
  if(old && old.until>Date.now())return old.promise;
  const entry={until:Infinity};
  entry.promise=desktop(op,args,timeout).then(data=>{
    const rows=data?.tracks || data?.results || data?.data || data;
    entry.until=Date.now()+(Array.isArray(rows) && rows.length?60000:0);
    return data;
  }).finally(()=>{
    if((entry.until===Infinity || entry.until<=Date.now()) && catalogueRequests.get(key)===entry)
      catalogueRequests.delete(key);
  });
  catalogueRequests.delete(key);
  catalogueRequests.set(key,entry);
  if(catalogueRequests.size>24)catalogueRequests.delete(catalogueRequests.keys().next().value);
  return entry.promise;
}
async function searchDeezer(q, platform, offset=0){
  const j = await catalogue("catalog",{kind:"deezer",query:q,offset});
  return (j.data||[]).map(d=>({
    id:"dz"+d.id, source:"deezer", platform:platform||null, title:d.title, artist:d.artist?.name||"", album:d.album?.title||"",
    cover:d.album?.cover_big||d.album?.cover_medium||d.artist?.picture_medium||"", duration:d.duration||0, preview:"",
    artistPhoto:d.artist?.picture_medium||"",
    external:{...serviceLinks(d.title,d.artist?.name||""), deezer:d.link}
  }));
}
async function searchArtistNames(q){
  const page=await catalogue("catalog",{kind:"artists",query:q},9500);
  return (page.data||[]).filter(a=>a?.name).map(a=>({
    name:a.name,source:"deezer",photo:a.picture_medium||a.picture_big||""
  }));
}
async function searchApple(q, platform, offset=0, scope=""){
  const j = await catalogue("catalog",{kind:"apple",query:q,offset,scope});
  return (j.results||[]).filter(x=>x.trackName).map(d=>({
    id:"ap"+d.trackId, source:"apple", platform:platform||null, genre:d.primaryGenreName||"", title:d.trackName, artist:d.artistName||"", album:d.collectionName||"",
    cover:(d.artworkUrl100||"").replace("100x100bb","600x600bb"), duration:Math.round((d.trackTimeMillis||0)/1000),
    preview:"", external:{...serviceLinks(d.trackName,d.artistName||""), apple:d.trackViewUrl||""}
  }));
}
async function searchSoundCloud(q,timeout=25000){
  const j=await catalogue("sc.search",{query:q},timeout);
  if(!j.ok) return null;
  return soundCloudRows(j.tracks);
}
function searchYouTube(q){
  return catalogue("riff.search",{query:q},16000);
}
function recommendationPlayable(t){
  if(t.source==="spotify" && !t.publicLink)return !!(t.uri && spotifyToken());
  if(t.local)return fullSource(t);
  return libraryPlayable(t);
}
function soundCloudRows(rows){
  return (rows||[]).map(d=>({
    id:"sc"+d.id, source:"soundcloud", platform:"soundcloud", title:d.title, artist:d.artist||"", genre:d.genre||"",album:"",
    cover:(d.artwork_url||"").replace("-large", "-t500x500"), duration:Math.round((d.duration_ms||0)/1000),
    preview:`/api/sc/stream/${d.id}`,
    external:{...serviceLinks(d.title, d.artist||""), soundcloud:d.permalink_url||""}
  }));
}
async function searchCatalogs(q, platform){
  const [dz, ap] = await Promise.all([searchDeezer(q, platform).catch(()=>[]), searchApple(q, platform).catch(()=>[])]);
  return Collection.unique([...dz,...ap]);
}
let searchTimer = null;
let lastSearchQuery = "", searchRevision=0;
const searchStrip=$("#searchArtists"),artistArrows=$("#searchArtistArrows");
function updateArtistArrows(){
  const end=searchStrip.scrollWidth-searchStrip.clientWidth;
  artistArrows.hidden=end<2;
  artistArrows.firstElementChild.disabled=searchStrip.scrollLeft<2;
  artistArrows.lastElementChild.disabled=searchStrip.scrollLeft>=end-2;
}
searchStrip.addEventListener("scroll",updateArtistArrows,{passive:true});
new ResizeObserver(updateArtistArrows).observe(searchStrip);
artistArrows.onclick=e=>{
  const button=e.target.closest("button");
  if(!button)return;
  searchStrip.scrollBy({left:(button===artistArrows.firstElementChild?-1:1)*searchStrip.clientWidth*.85,
    behavior:motionLimited()?"instant":"smooth"});
};
function paintSearchArtists(artists){
  const previous=state.lists.searchArtists;
  if(previous?.length===artists.length && artists.every((a,i)=>a.name===previous[i].name &&
    a.photo===previous[i].photo && a.cover===previous[i].cover))return;
  state.lists.searchArtists=artists;
  $("#searchArtistSection").hidden=!artists.length;
  const focused=searchStrip.contains(document.activeElement)?document.activeElement.dataset.artist:null;
  const left=searchStrip.scrollLeft;
  searchStrip.replaceChildren(...artists.map(a=>{
    const button=document.createElement("button"),label=document.createElement("b");
    button.dataset.action="artist";
    button.dataset.artist=button.title=label.textContent=a.name;
    button.append(Collection.portrait(a.name,a.photo,a.cover),label);
    return button;
  }));
  searchStrip.scrollLeft=artists.length?left:0;
  if(focused)Array.from(searchStrip.children).find(b=>b.dataset.artist===focused)?.focus({preventScroll:true});
  updateArtistArrows();
}
async function providerPanel(id,term,link=null){
  const provider=ProviderLinks.definitions[id];
  const result=$("#searchResults");
  state.lists.search=state.lists.searchView=[];
  $("#searchMeta").textContent=link?"Официальная ссылка · "+provider.name:provider.notice;
  result.replaceChildren();
  const panel=document.createElement("article");
  panel.className="provider-panel";
  const tag=document.createElement("p");tag.className="hub-tag";tag.textContent="Открывается вне MACLOURIER";
  const title=document.createElement("h3");title.textContent=provider.name;
  const desc=document.createElement("p");desc.className="muted";
  desc.textContent=link?"Откроется в браузере. Доступ и воспроизведение определяет сама площадка.":
    term?"Запрос отправится только после перехода на сайт.":"Введите запрос или вставьте публичную ссылку площадки.";
  if(link && id==="youtubeMusic" && new URL(link.href).pathname==="/watch"){
    tag.innerHTML=Focus.badge(id);
    desc.textContent="Откройте трек в плеере или сохраните его в плейлист.";
    const button=document.createElement("button");button.className="btn-primary";button.textContent="Слушать";
    button.onclick=()=>Collection.playLink(link.href,button);
    const add=document.createElement("button");add.className="btn-ghost";add.textContent="Импортировать";
    add.onclick=()=>Collection.openImport(id,link.href);
    panel.append(tag,title,desc,button,add);result.append(panel);return;
  }
  const anchor=document.createElement("a");
  anchor.className="btn-primary";anchor.href=link?.href||ProviderLinks.queryHref(id,term);
  anchor.target="_blank";anchor.rel="noopener noreferrer";
  anchor.textContent=link?"Открыть ссылку ↗":term?"Найти «"+term.slice(0,55)+"» ↗":"Открыть сайт ↗";
  const actions=document.createElement("div");actions.className="provider-actions";actions.append(anchor);
  if(id==="yandex" && term){
    const find=document.createElement("button");find.type="button";find.className="btn-ghost";
    find.textContent="Найти полную запись в плеере";find.onclick=()=>RecordFinder.open(term);
    actions.append(find);
  }
  if(link && (link.kind==="playlist" || id==="youtubeMusic" || link.kind==="album")){
    const input=document.createElement("button");input.type="button";input.className="btn-ghost";
    input.textContent="Подготовить импорт";input.onclick=()=>Collection.openImport(id,link.href);
    actions.append(input);
  }
  panel.append(tag,title,desc,actions);result.append(panel);
  const path=link && new URL(link.href).pathname;
  if(id!=="yandex" || !/^\/(?:album\/\d+\/)?track\/\d+$/.test(path||""))return;
  tag.textContent="Яндекс Музыка";
  anchor.className="btn-ghost";
  anchor.textContent="Открыть в Яндекс Музыке ↗";
  desc.textContent="Читаем название и исполнителя…";
  const item=await desktop("yandex.track",{url:link.href},11000).catch(()=>null);
  if(!panel.isConnected)return;
  if(!item?.title || !item.artist){
    desc.textContent="Не удалось прочитать данные трека. Откройте оригинал или найдите запись по названию и исполнителю.";
    const find=document.createElement("button");
    find.type="button";find.className="btn-primary";find.textContent="Найти по названию";
    find.onclick=RecordFinder.open;actions.prepend(find);
    return;
  }
  const track=Collection.mapped({...item,path},"yandex");
  title.textContent=item.title+" — "+item.artist;
  desc.textContent="Плеер проверит ваши файлы и поищет полную запись в YouTube Music, SoundCloud, YouTube и Audius.";
  const play=document.createElement("button");
  play.type="button";play.className="btn-primary";play.textContent="Слушать совпадение";
  play.onclick=()=>playFromList([track],0,null,true);
  actions.prepend(play);
}
// Source-specific service actions apply to one request only. New text,
// including the query after a pasted link, always uses the combined search.
async function doSearch(q, platform="all"){
  state.searchSourceFilter=platform;
  q = q.trim(); lastSearchQuery = q;
  const revision=++searchRevision;
  paintSearchArtists([]);
  $("#searchTracksHeading").hidden=true;
  window.MobileAudio?.clearCatalog();
  if(window.MobileAudio && q){
    switchView("search");
    if(ProviderLinks.looksLikeLink(q)){
      $("#searchMeta").textContent="Введите название трека или исполнителя";
      return;
    }
    return MobileAudio.showCatalog(q,()=>revision===searchRevision);
  }
  if(SpotifyHub.isLink(q)){
    lastSearchQuery="";$("#searchInput").value="";state.lists.search=state.lists.searchView=[];
    $("#searchMeta").textContent="";$("#searchResults").replaceChildren();
    return SpotifyHub.open(q);
  }
  const link=ProviderLinks.direct(q);
  if(link){switchView("search");state.searchSourceFilter=link.id;return providerPanel(link.id,"",link);}
  if(Collection.detect(q) && q.startsWith("https://"))return Collection.openImport(Collection.detect(q),q);
  if(ProviderLinks.looksLikeLink(q)){
    switchView("search");state.lists.search=state.lists.searchView=[];
    $("#searchMeta").textContent="Эта ссылка не поддерживается. Введите название трека или публичную ссылку площадки.";
    $("#searchResults").replaceChildren();return;
  }
  if(Object.hasOwn(ProviderLinks.definitions,platform)){
    if(q)switchView("search");
    return providerPanel(platform,q);
  }
  if(!q){state.lists.search=[];state.lists.searchView=[];renderRows($("#searchResults"),[],"search");$("#searchMeta").textContent="";return;}
  switchView("search");
  $("#searchMeta").textContent = `Ищем «${q}»…`;
  $("#searchResults").innerHTML = `<div class="loading">Ищем музыку…</div>`;
  let merged = [], note = "";
  const artists=[];
  const addArtists=rows=>{artists.push(...rows);};
  if(platform==="local"){
    merged = MusicIndex.select(state.localTracks,"local",q);
    note = "Воспроизведение локальных файлов внутри приложения.";
  } else if(platform==="spotify"){
    if(!spotifyToken()) note="Вставьте публичную ссылку Spotify без входа или подключите аккаунт для поиска по каталогу.";
    try { merged=await searchSpotify(q,0,addArtists); } catch(e) { note=e.message; }
  } else if(platform==="audius"){
    try { merged=await desktop("audio.search",{query:q},11000); }
    catch(e){ note=e.message; }
  } else if(platform==="soundcloud"){
    const sc = await searchSoundCloud(q).catch(()=>null);
    if(sc){ merged = sc; note = "Поток SoundCloud воспроизводится прямо в приложении (полные версии)."; }
    else { merged = await searchCatalogs(q, "soundcloud"); note = "SoundCloud временно недоступен. Ищем совпадения в других каталогах."; }
  } else if(platform==="vk"){
    merged = await searchCatalogs(q, platform);
    note = "Поиск по каталогам Apple и Deezer. При запуске подбирается полная запись.";
  } else {
    merged=MusicIndex.select(state.localTracks,"local",q);
    // Imported public Spotify tracks remain searchable without an account.
    for(const pool of [state.liked,state.history,...state.playlists.map(p=>p.tracks)])
      merged.push(...MusicIndex.select(pool,"spotify",q).filter(t=>t.publicLink));
    const current=()=>revision===searchRevision && platform===state.searchSourceFilter;
    let paint=0;
    function showMatches(){
      paint=0;
      if(!current())return;
      paintSearchArtists(Wave.searchArtists(q,merged,artists));
      if(!merged.length)return;
      state.lists.search=Wave.search(merged,q,recommendationPlayable);
      $("#searchMeta").textContent="Треков: "+state.lists.search.length+" · Поиск продолжается…";
      renderSearchFiltered();
    }
    if(merged.length)showMatches();
    const jobs=[searchApple(q,null),searchYouTube(q),searchSpotify(q,0,addArtists),searchSoundCloud(q),
      catalogue("audio.search",{query:q},11000),searchDeezer(q,null),searchArtistNames(q).then(addArtists)];
    await Promise.all(jobs.map(async job=>{
      const rows=await job.catch(()=>null);
      if(!current())return;
      if(rows?.length)merged.push(...rows);
      else if(!artists.length)return;
      if(!paint)paint=requestAnimationFrame(showMatches);
    }));
    cancelAnimationFrame(paint);
  }
  if(revision!==searchRevision || platform!==state.searchSourceFilter)return;
  const final = platform==="all"?Wave.search(merged,q,recommendationPlayable):
    platform==="local"?merged:Collection.unique(merged);
  state.lists.search = final;
  paintSearchArtists(Wave.searchArtists(q,merged,artists));
  const artistCount=state.lists.searchArtists.length;
  $("#searchMeta").textContent = final.length || artistCount ?
    [(artistCount?"Исполнителей: "+artistCount:""),"Треков: "+final.length,note].filter(Boolean).join(" · ") :
    (note || "Ничего не нашлось. Попробуйте другой запрос.");
  renderSearchFiltered();
}
function renderSearchFiltered(){
  if(window.MobileAudio && $("#mobileCatalog"))return;
  const f = state.searchSourceFilter;
  let tracks = state.lists.search;
  if(f==="local") tracks = MusicIndex.select(state.localTracks,"local",lastSearchQuery);
  else if(f!=="all") tracks = tracks.filter(t=>platformOf(t)===f);
  state.lists.searchView = tracks;
  $("#searchTracksHeading").hidden=!tracks.length;
  if(!tracks.length && state.lists.searchArtists?.length){$("#searchResults").replaceChildren();return;}
  renderRows($("#searchResults"), tracks, "searchView");
}
$("#clearSearch").onclick=()=>{
  clearTimeout(searchTimer);
  $("#searchInput").value="";
  doSearch("");
  $("#searchInput").focus();
};
$("#servicesGrid").addEventListener("click",event=>{
  const id=event.target.closest("[data-platform]")?.dataset.platform;
  if(!id)return;
  clearTimeout(searchTimer);
  if(id==="spotify")return SpotifyHub.open();
  const old=ProviderLinks.direct(lastSearchQuery);
  if(old && old.id!==id)$("#searchInput").value="";
  switchView("search");
  doSearch($("#searchInput").value,id);
});
$("#searchInput").addEventListener("input", e=>{
  clearTimeout(searchTimer);
  ++searchRevision;
  searchTimer = setTimeout(()=>doSearch(e.target.value),240);
});
$("#searchInput").addEventListener("keydown", e=>{ if(e.key==="Enter"){ clearTimeout(searchTimer); doSearch(e.target.value);} });
/* ---------- Чарт и демо ---------- */
async function loadChart(){
  try{
    if(window.MobileAudio){
      const trending=await desktop("audio.trending");
      state.lists.chart=Array.isArray(trending)?trending:[];
    }else{
      const j = await desktop("catalog",{kind:"chart"});
      state.lists.chart = (j.data||j.tracks?.data||[]).filter(d=>d?.title).map(d=>({
        id:"dz"+d.id, source:"deezer", title:d.title, artist:d.artist?.name||"", album:d.album?.title||"",
        thumbnail:d.album?.cover_medium||"",
        cover:d.album?.cover_big||d.album?.cover_medium||"", duration:d.duration||0, preview:"",
        external:{...serviceLinks(d.title,d.artist?.name||""), deezer:d.link}
      }));
    }
  }catch{ state.lists.chart = []; }
  $("#chartGrid").innerHTML = state.lists.chart.length
    ? state.lists.chart.map((t,i)=>trackCard(t,"chart",i)).join("")
    : `<div class="empty">Нет подключения к чарту. Можно слушать локальные файлы.</div>`;
  if (!state.waveActive) rebuildWave();
}
function renderDemo(){
  state.lists.demo = DEMO;
  $("#demoGrid").innerHTML = DEMO.map((t,i)=>trackCard(t,"demo",i)).join("");
}

/* ---------- Плейлисты / лайки / история ---------- */
function persistUser(){ LS.set("nw_liked", state.liked); LS.set("nw_history", state.history); LS.set("nw_playlists", state.playlists); }
function renderUserLists(){
  if(!window.MobileAudio)Workshop.refreshWelcome();
  const target=$("#importTarget"),selection=target.value;
  target.replaceChildren(new Option("Новый плейлист",""),new Option("Понравившиеся","liked"),
    ...state.playlists.map(p=>new Option(p.name,String(p.id))));
  if([...target.options].some(o=>o.value===selection))target.value=selection;
  likedKeys=new Set(state.liked.map(key));
  waveInputs=null;
  state.lists.liked = state.liked; state.lists.history = state.history; state.lists.local = state.localTracks;
  renderRows($("#likedList"), state.liked, "liked");
  Signal.favorites();
  if($("#view-search").classList.contains("active"))Signal.suggestions();
  renderRows($("#historyList"), state.history, "history");
  renderRows($("#localList"), state.localTracks, "local");
  renderRecent();
  if($("#view-library").classList.contains("active"))renderUnified();
  $("#likedCount").textContent = state.liked.length;
  $("#localCount").textContent = state.localTracks.length;
  $("#quickLists").innerHTML=state.playlists.slice(0,4).map((p,i)=>
    '<button data-action="open-playlist" data-idx="'+i+'" title="'+esc(p.name)+'">'+
    (p.tracks[0]?coverImg(p.tracks[0],"quick-art"):'<span class="quick-art">'+LIST_SVG+'</span>')+
    '<span>'+esc(p.name)+'</span></button>').join("");
  $("#playlistList").innerHTML = state.playlists.length ? state.playlists.map((p,i)=>`
    <button class="pl-item${i===state.currentPlaylistId && $("#view-playlist").classList.contains("active")?" active":""}" title="${esc(p.name)}" data-action="open-playlist" data-idx="${i}">
      <span class="pl-dot">${p.tracks[0] && trackArtwork(p.tracks[0])?coverImg(p.tracks[0],"pl-thumb"):esc(p.name[0]||"•")}</span><span class="pl-name">${esc(p.name)}</span>
      <span class="cnt">${p.tracks.length}</span></button>`).join("")
    : '<button class="btn-ghost" data-action="create-first">Создать первый плейлист</button>';
  if(state.currentPlaylistId!=null){
    const p = state.playlists[state.currentPlaylistId];
    if(p){ state.lists.playlist = p.tracks; $("#playlistTitle").textContent=p.name;
      $("#syncPlaylist").hidden=$("#syncLabel").hidden=!p.syncUrl;
      $("#syncToggle").checked=!!p.syncEnabled;
      $("#playlistArt").innerHTML=p.tracks.length?coverImg(p.tracks[0],"playlist-cover"):LIST_SVG;
      $("#playlistNote").textContent=p.soundcloudId?"SoundCloud · "+p.tracks.length+(p.partial?" из "+p.soundcloudTotal+" · Часть треков недоступна. Повторите импорт позже.":" треков"):p.publicUrl?"Spotify · "+p.tracks.length+" треков"+(p.partial?" · Возможно, доступна только часть списка.":""):p.spotifyId?"Spotify · "+(p.spotifyAuto?"Обновляется при запуске.":"Сохранённая копия.")+(p.partial?" Не все записи доступны.":""):p.partial?"Площадка показала только часть плейлиста. Импортировано: "+p.tracks.length+".":"Треков в плейлисте · "+p.tracks.length;
      renderRows($("#playlistTracks"), p.tracks, "playlist");
      renderPlaylistWave(); }
  }
}
let libraryLimit=80,libraryPageKey="",libraryMode="tracks";
function libraryState(t){
  const name=SRC_LABEL[t.source]||t.source;
  if(t.source==="local")return "Локально · "+((window.MobileAudio?.hasFile(t.id)||filesByUrl.has(t.preview))?"файл открыт":"нужно выбрать файл заново");
  if(t.source==="spotify")return "Spotify · "+(spotifyToken()?"доступ зависит от аккаунта и устройства":"ссылка или вход");
  if(t.source==="soundcloud" || t.source==="audius")return name+" · доступ проверяется при запуске";
  if(catalogOnly(t))return name+(autoMatch(t)?" · поиск полной записи при запуске":" · сведения о записи");
  return name;
}
function renderUnified(){
  const tracks=MusicIndex.entries({local:state.localTracks,liked:state.liked,playlists:state.playlists,history:state.history});
  const pick=$("#librarySource"),selection=pick.value||"all",query=$("#librarySearch").value;
  const counts=MusicIndex.sources(tracks);
  const oldSource=counts.has(selection)?selection:"all";
  const ordered=[...counts].sort((a,b)=>(SRC_LABEL[a[0]]||a[0]).localeCompare(SRC_LABEL[b[0]]||b[0],"ru"));
  const signature=JSON.stringify(ordered);
  if(pick.dataset.counts!==signature){
    const choices=[new Option("Все источники · "+tracks.length,"all")];
    for(const [id,count] of ordered)choices.push(new Option((SRC_LABEL[id]||id)+" · "+count,id));
    pick.replaceChildren(...choices);pick.dataset.counts=signature;
  }
  pick.value=oldSource;
  const sort=$("#libraryOrder").value;
  const pageKey=libraryMode+":"+sort+":"+oldSource+"\u0000"+query;
  if(pageKey!==libraryPageKey){libraryPageKey=pageKey;libraryLimit=80;}
  const selected=MusicIndex.select(libraryMode==="offline"?tracks.filter(Listening.saved):tracks,oldSource,query,sort);
  $("#libraryEmpty").hidden=!!tracks.length;
  state.lists.unified=selected;
  $("#libraryCount").textContent=selected.length+" из "+tracks.length;
  $("#libraryPlay").disabled=!selected.some(libraryPlayable);
  $("#libraryMore").hidden=selected.length<=libraryLimit;
  const el=$("#libraryTracks");
  const grouped=!["tracks","offline"].includes(libraryMode) && selected.length>0;
  $("#libraryModes").hidden=!tracks.length;
  $("#libraryGroups").hidden=!grouped;
  el.hidden=grouped;
  if(grouped){
    el.replaceChildren();
    const groups=MusicIndex.groups(selected,libraryMode,Wave.artistId);
    $("#libraryMore").hidden=groups.length<=libraryLimit;
    Signal.collection(groups,libraryMode,selected,libraryLimit);
    return;
  }
  $("#libraryGroups").replaceChildren();
  el.innerHTML=selected.length?selected.slice(0,libraryLimit).map((t,i)=>trackRow(t,"unified",i)).join(""):
    libraryMode==="offline"?'<div class="empty">Нет сохранённых треков по этому запросу. Откройте меню локального трека и выберите «Скачать для офлайн».</div>':emptyCollection("library",!!tracks.length);
}
function libraryPlayable(t){
  return fullSource(t) || autoMatch(t) || !!(t.uri && spotifyToken());
}
function initUnified(){
  $("#libraryModes").onclick=event=>{
    const button=event.target.closest("[data-kind]");
    if(!button)return;
    libraryMode=button.dataset.kind;
    for(const choice of $$("#libraryModes button"))choice.setAttribute("aria-pressed",choice===button);
    renderUnified();
  };
  $("#librarySource").onchange=$("#libraryOrder").onchange=renderUnified;
  $("#libraryImportGo").onclick=()=>Collection.openImport();
  $("#librarySearch").oninput=renderUnified;
  $("#libraryMore").onclick=()=>{libraryLimit+=80;renderUnified();};
  $("#libraryPlay").onclick=()=>{
    const available=state.lists.unified.filter(libraryPlayable);
    if(available.length)playFromList(available,0);
    else toast("Нет доступных записей. Откройте файлы или подключите источник.");
  };
}
function updateRecentVisibility(){
  const recent=state.lists.historyRecent||[],wave=state.lists.wave||[];
  const duplicate=window.MobileAudio && recent.length===1 && wave.length===1 && key(recent[0])===key(wave[0]);
  $("#recentHeading").hidden=$("#recentGrid").hidden=!recent.length||!!duplicate;
}
function renderRecent(){
  const el = $("#recentGrid"); if(!el) return;
  const tracks = state.history.slice(0,12);
  state.lists.historyRecent = tracks;
  updateRecentVisibility();
  Cinema.continueFrom();
  el.innerHTML = tracks.length ? tracks.map((tr,i)=>window.MobileAudio?trackCard(tr,"historyRecent",i):trackRow(tr,"historyRecent",i,false)).join("") : `<div class="empty" style="grid-column:1/-1;text-align:left;padding:10px 2px">Пока пусто — включите что-нибудь из рекомендаций выше.</div>`;
}
function toggleLike(t,origin){
  const i = state.liked.findIndex(x=>key(x)===key(t));
  if(i>=0){ state.liked.splice(i,1); toast("Убрано из «Понравившиеся»"); }
  else { if(waveSkips.delete(Wave.identity(t)))LS.set("nw_wave_skips",[...waveSkips]);state.liked.unshift(t); toast("Добавлено в «Понравившиеся»"); }
  Wave.mark(waveSession,"likes",key(t),i<0);persistWaveSession();
  LS.set("nw_liked",state.liked); refreshTrackViews(); rebuildWave();
  Score.favorite(t,i<0,origin);
}
function pushHistory(t){
  if(uiSettings.personalization!==false)Collection.record(t);
  renderWaveSoon();
  const currentKey=key(t);
  state.history = [t, ...state.history.filter(x=>key(x)!==currentKey)].slice(0,60);
  if(!window.MobileAudio)Listening.historyChanged();
  LS.set("nw_history",state.history); renderRecent(); state.lists.history = state.history;
  if($("#view-search").classList.contains("active"))Signal.suggestions();
  renderRows($("#historyList"),state.history,"history");
  if($("#view-library").classList.contains("active"))renderUnified();
}
function refreshTrackViews(){
  renderUserLists();
  $("#chartGrid").innerHTML = state.lists.chart.length ? state.lists.chart.map((t,i)=>trackCard(t,"chart",i)).join("") : $("#chartGrid").innerHTML;
  $("#demoGrid").innerHTML = state.lists.demo.map((t,i)=>trackCard(t,"demo",i)).join("");
  if(state.lists.search.length || state.searchSourceFilter==="local") renderSearchFiltered();
  renderQueue(); updateNowPlaying();
  Collection.paintArtist();
  if($("#view-album.active"))renderRows($("#albumList"),state.lists.album,"album");
  if($("#view-profile.active"))Listening.profile();
}
function openAddToPlaylist(t){
  state.pendingAddTrack = t;
  const btns = state.playlists.length ? state.playlists.map((p,i)=>`<button data-action="add-to-playlist" data-idx="${i}">${esc(p.name)} <span class="muted">(${p.tracks.length})</span></button>`).join("")
    : `<p>Плейлистов пока нет.</p>`;
  showModal(`<h3>Добавить в плейлист</h3><p>${esc(t.title)} — ${esc(t.artist)}</p>
    <div class="pl-choice">${btns}</div>
    <div class="row"><button class="btn-ghost" data-action="new-playlist">Новый плейлист</button>
    <button class="btn-primary" data-action="close-modal">Готово</button></div>`);
}
function createPlaylist(name){
  name = (name||"Мой плейлист").trim() || "Мой плейлист";
  state.playlists.unshift({id:Date.now(), name, tracks:[]});
  Wave.listChanges(waveSession,state.playlists[0]);persistWaveSession();
  persistUser(); renderUserLists(); return 0;
}
$("#newPlaylistBtn").addEventListener("click", ()=>{
  state.pendingAddTrack=null;
  showModal(`<h3>Новый плейлист</h3><p>Придумайте название — треки можно добавлять через кнопку добавления у любого трека.</p>
    <input id="plNameInput" class="text-input" aria-label="Название плейлиста" placeholder="Например, Для дороги">
    <div class="row"><button class="btn-ghost" data-action="close-modal">Отмена</button>
    <button class="btn-primary" data-action="create-playlist-confirm">Создать</button></div>`);
});
// Import and artist navigation live in library.js.
$("#playlistBack").addEventListener("click", ()=>switchView("home"));
$("#deletePlaylistBtn").addEventListener("click", ()=>{
  const p = state.playlists[state.currentPlaylistId]; if(!p) return;
  showModal(`<h3>Удалить плейлист?</h3><p>«${esc(p.name)}» будет удалён. Треки из него не удаляются из «Понравившиеся» и истории.</p>
    <div class="row"><button class="btn-ghost" data-action="close-modal">Отмена</button>
    <button class="btn-primary" data-action="delete-playlist-confirm">Удалить</button></div>`);
});
$("#playPlaylistBtn").addEventListener("click", ()=>{
  const p = state.playlists[state.currentPlaylistId];
  if(p && p.tracks.length) playFromList(p.tracks, 0);
  else toast("Плейлист пуст");
});

/* ---------- Локальные файлы ---------- */
// Inspect only the bounded tag area of a playing file. Blob URLs never enter saved playlists.
const filesByUrl=new Map();
async function loadFileArt(track){
  const file=filesByUrl.get(track.preview);
  if(!file || fileArt.has(track.preview))return;
  fileArt.set(track.preview,"");
  try{
    const header=new Uint8Array(await file.slice(0,10).arrayBuffer());
    const tag=String.fromCharCode(...header.slice(0,4)), flac=tag==="fLaC";
    if(!flac && (tag.slice(0,3)!=="ID3" || ![3,4].includes(header[3])))return;
    const size=(buf,offset,base=256)=>buf.slice(offset,offset+4).reduce((n,b)=>n*base+b,0);
    const cap=8*1024*1024;
    const data=new Uint8Array(await file.slice(0,flac?cap:Math.min(cap,10+size(header,6,128))).arrayBuffer());
    let pos=flac?4:10;
    while(pos+(flac?4:10)<=data.length){
      const start=pos+(flac?4:10);
      const length=flac?size(data,pos)%16777216:size(data,pos+4,header[3]===4?128:256);
      const end=start+length;
      if(end>data.length || !length)break;
      const picture=flac?(data[pos]&127)===6:String.fromCharCode(...data.slice(pos,start-6))==="APIC";
      if(picture){
        let i=start;
        if(flac){
          i+=8+size(data,i+4);
          i+=20+size(data,i);
          const bytes=size(data,i);i+=4;
          if(!bytes || i+bytes!==end)break;
        }else{
          const step=[1,2].includes(data[i++])?2:1;
          while(i<end && data[i]!==0)i++;
          i+=2;
          while(i<end && (data[i] || (step===2 && data[i+1])))i+=step;
          i+=step;
        }
        const type=data[i]===255 && data[i+1]===216?"image/jpeg":size(data,i)===0x89504e47?"image/png":"";
        if(type && i<end){
          fileArt.set(track.preview,URL.createObjectURL(file.slice(i,end,type)));
          if(state.current?.preview===track.preview || playingSource?.preview===track.preview)updateNowPlaying();
          return;
        }
      }
      if(flac && data[pos]&128)break;
      pos=end;
    }
  }catch{ /* Missing artwork must not interrupt playback. */ }
}
const localProbe=LocalMedia.queue(t=>new Promise(resolve=>{
  const probe=new Audio();
  const finish=value=>{
    clearTimeout(deadline);
    probe.onloadedmetadata=probe.onerror=null;
    probe.removeAttribute("src");probe.load();
    resolve(value);
  };
  const deadline=setTimeout(()=>finish(0),7000);
  probe.onloadedmetadata=()=>finish(Number.isFinite(probe.duration)?probe.duration:0);
  probe.onerror=()=>finish(0);
  probe.preload="metadata";
  probe.src=t.preview;
}),2);
const finishedProbes=new Set();
let metadataFlush=0;
function refreshDurations(){
  metadataFlush=0;
  for(const node of $$(".track-row[data-list],.track-card[data-list]")){
    const track=state.lists[node.dataset.list]?.[+node.dataset.idx];
    if(!finishedProbes.has(track))continue;
    const value=node.querySelector(".tr-dur,.dur");
    if(value)value.textContent=fmt(Math.round(availableDuration(track)));
  }
  finishedProbes.clear();
}
function addFiles(fileList){
  const files=[...fileList].filter(f=>f.type.startsWith("audio") || /\.(mp3|wav|ogg|m4a|flac|opus)$/i.test(f.name));
  if(!files.length){toast("Аудиофайлы не найдены");return;}
  const existing=new Set(state.localTracks.map(t=>t.id)), added=[], byId=new Map(), byOld=new Map();
  const identity=t=>t.title+"\u0000"+t.artist;
  for(const f of files){
    const id="loc:"+f.name+":"+f.size+":"+f.lastModified;
    if(existing.has(id))continue;
    existing.add(id);
    const url=URL.createObjectURL(f);
    const clean=f.name.replace(/\.[^.]+$/, "").replace(/^\d+\s*[-–.]\s*/, "");
    const parts=clean.split(" - ");
    const t={
      id, source:"local", title:parts.length>1?parts.slice(1).join(" - ").trim():clean,
      artist:parts.length>1?parts[0].trim():"Локальный файл",
      album:f.webkitRelativePath?f.webkitRelativePath.split("/").slice(0,-1).join("/"):"Мои файлы",
      cover:"", duration:0, preview:url, local:true,
      external:serviceLinks(parts.length>1?parts.slice(1).join(" - "):clean,parts.length>1?parts[0]:"")
    };
    byId.set(id,t);if(!byOld.has(identity(t)))byOld.set(identity(t),t);
    filesByUrl.set(url,f);added.push(t);
  }
  if(!added.length){toast("Эти аудиофайлы уже в библиотеке");return;}
  for(const list of [state.history,state.liked,...state.playlists.map(p=>p.tracks)]){
    for(let n=0;n<list.length;n++){
      if(!list[n].local)continue;
      const t=byId.get(list[n].id)||(/^loc\d+_/.test(list[n].id)?byOld.get(identity(list[n])):null);
      if(t)list[n]=t;
    }
  }
  // Existing library order is newest first; maintain it for equivalent lists.
  state.localTracks=added.slice().reverse().concat(state.localTracks);
  persistUser();renderUserLists();rebuildWave();
  switchView("local");toast("Добавлено файлов: "+added.length);
  for(const track of added){
    localProbe.add(track).then(value=>{
      if(!value)return;
      track.duration=value;finishedProbes.add(track);
      if(!metadataFlush)metadataFlush=setTimeout(refreshDurations,110);
    }).catch(()=>{});
  }
}
$("#chooseFiles").onclick=()=>$("#fileInput").click();
$("#chooseFolder").onclick=()=>$("#folderInput").click();
$("#fileInput").addEventListener("change", e=>{ addFiles(e.target.files); e.target.value=""; });
$("#folderInput").addEventListener("change", e=>{ addFiles(e.target.files); e.target.value=""; });
let dragDepth = 0;
["dragenter","dragover"].forEach(ev=>document.addEventListener(ev, e=>{ e.preventDefault(); if(draggingQueue())return; if(ev==="dragenter") dragDepth++; $("#dropOverlay").classList.add("show"); }));
document.addEventListener("dragleave", e=>{ dragDepth=Math.max(0,dragDepth-1); if(!dragDepth) $("#dropOverlay").classList.remove("show"); });
document.addEventListener("drop", e=>{
  e.preventDefault(); dragDepth=0; $("#dropOverlay").classList.remove("show");
  if(!draggingQueue() && e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
});
$("#dropHint").addEventListener("click", ()=>switchView("local"));

/* ---------- Воспроизведение ---------- */
let queuePlaylist=null;
const favoritesOrigin={id:"liked"};
const playlistPlayed=new Set();
function renderPlaylistWave(){
  const section=$("#playlistWave");
  const visible=queuePlaylist && state.waveActive && state.playlists[state.currentPlaylistId]===queuePlaylist;
  section.hidden=!visible;
  if(!visible){
    if(state.lists.playlistWave){
      delete state.lists.playlistWave;
      $("#playlistWaveTracks").replaceChildren();
    }
    return;
  }
  state.lists.playlistWave=state.queue.slice(state.currentIdx);
  renderRows($("#playlistWaveTracks"),state.lists.playlistWave,"playlistWave");
}
function playFromList(list, idx,resume=null,requestMatch=false,options=null,waveOrigin=null){
  if(!list || !list.length) return;
  const track=list[idx];if(!track)return;
  if(list===state.lists.playlistWave)return playAt(state.currentIdx+idx,false,resume,requestMatch,1,options);
  if(list!==state.queue){
    queuePlaylist=waveOrigin || (!window.MobileAudio && list===state.liked?favoritesOrigin:null) ||
      state.playlists.find(p=>p.tracks===list) || null;
    playlistPlayed.clear();
  }
  state.waveActive = list===state.lists.wave || (list===state.queue && state.waveActive);
  // Generated lists can alternate SDK and ordinary tracks. Keep imported queues separate.
  const mixed=list===state.queue || state.waveActive || list===state.lists.radio || list===state.lists.searchView || list===state.lists.artist;
  const sourceGroup=t=>mixed || (t.source==="spotify" && !t.publicLink)===(track.source==="spotify" && !track.publicLink);
  const queue=[];
  let start=0;
  for(let i=0;i<list.length;i++){
    if(!sourceGroup(list[i]))continue;
    if(i===Number(idx))start=queue.length;
    queue.push(list[i]);
  }
  state.queue=queue;state.lists.queue=queue;
  waveQueueSnapshot=state.waveActive?state.queue.slice():null;
  return playAt(start,false,resume,requestMatch,1,options);
}
let hlsInstance = null, manifestUrl = "", playSequence = 0, historySequence = -1;
let activeSequence=-1, stallTimer=0, cancelAudioStart=null, joinedAudio=null, joinedPreparation=null;
const crossfadeDuration=()=>Number.isFinite(uiSettings.crossfadeSeconds)?
  Math.max(1,Math.min(10,uiSettings.crossfadeSeconds)):4;
function transitionMode(){
  if(state.shuffle || state.repeat===2 || state.waveActive)return "off";
  return uiSettings.crossfade===true?"fade":uiSettings.gapless===true?"gapless":"off";
}
async function joinedRecording(track,sequence){
  const mode=transitionMode();
  if(mode==="off" || track!==state.current)return null;
  const entries=[];
  for(const candidate of state.queue.slice(state.currentIdx,state.currentIdx+64)){
    const file=filesByUrl.get(candidate.preview);
    if(!candidate.local || !file || !/\.wav$/i.test(file.name))break;
    entries.push({track:candidate,file});
  }
  if(entries.length<2)return null;
  let timer=0, joined;
  const controller=new AbortController();joinedPreparation=controller;
  const budget=mode==="fade"?430:235;
  try {
    joined=await Promise.race([
      LocalMedia.continuous(entries,{deadline:performance.now()+budget,
        crossfade:mode==="fade"?crossfadeDuration():0,signal:controller.signal}).catch(()=>null),
      new Promise(resolve=>{
        controller.signal.addEventListener("abort",()=>resolve(null),{once:true});
        timer=setTimeout(()=>controller.abort(),budget+35);
      })
    ]);
  }finally{clearTimeout(timer);if(joinedPreparation===controller)joinedPreparation=null;}
  if(!joined || sequence!==playSequence || mode!==transitionMode() ||
     !joined.segments.every((s,i)=>s.track===state.queue[state.currentIdx+i]))return null;
  return {sequence,mode,seconds:joined.crossfade,segments:joined.segments,overlapSeconds:joined.overlapSeconds,
    position:0,url:URL.createObjectURL(joined.blob)};
}
function advanceJoined(){
  const joined=joinedAudio;
  if(!joined || joined.sequence!==activeSequence || activeSequence!==playSequence)return;
  const last=joined.position;
  while(joined.segments[joined.position+1]?.cue<=audio.currentTime)joined.position++;
  if(joined.position===last)return;
  const jumped=joined.position-last;
  state.currentIdx+=jumped;
  state.current=joined.segments[joined.position].track;
  if(state.playing){historySequence=playSequence;pushHistory(state.current);}
  updateNowPlaying();refreshPlayingMarks();sendPresence(true);
  if(!$("#queueDrawer").classList.contains("hidden")){renderQueue();revealQueueTrack();}
  if("mediaSession" in navigator)updateMediaSession();
}
function reconcileJoined(){
  if(!joinedAudio)return;
  const future=joinedAudio.segments.slice(joinedAudio.position+1);
  if(!future.length || (joinedAudio.mode===transitionMode() &&
     future.every((s,i)=>s.track===state.queue[state.currentIdx+i+1])))return;
  const {cur}=getProgress();
  if(state.queue[state.currentIdx]===state.current)
    void playAt(state.currentIdx,false,{offset:cur,paused:audio.paused,plain:true});
}
function stopHls(){
  if(hlsInstance){ const old=hlsInstance;hlsInstance=null;old.destroy(); }
  if(manifestUrl){URL.revokeObjectURL(manifestUrl);manifestUrl="";}
}
function resetAudio(){
  if(joinedPreparation){joinedPreparation.abort();joinedPreparation=null;}
  const cancel=cancelAudioStart;cancelAudioStart=null;
  if(cancel)cancel();
  const old=joinedAudio;joinedAudio=null;
  clearTimeout(stallTimer);
  activeSequence=-1;
  stopHls();audio.pause();audio.removeAttribute("src");audio.load();
  if(old)URL.revokeObjectURL(old.url);
}
// Only these sources can supply a recording. Old library entries can still
// contain sample URLs, so never trust the mere presence of a URL.
function fullSource(t){
  if(window.MobileAudio && t?.source==="local")return MobileAudio.hasFile(t.id);
  if(window.MobileAudio && t?.source!=="audius")return false;
  if(t?.source==="local")return typeof t.preview==="string" && t.preview.startsWith("blob:") && filesByUrl.has(t.preview);
  if(t?.source==="demo")return !window.MobileAudio && DEMO.some(f=>f.preview===t.preview);
  if(/(?:^|[\s(\[])(?:preview|snippet|превью|отрывок)(?:$|[\s)\]])/i.test(t?.title))return false;
  if(t?.source==="soundcloud")return /^sc\d+$/.test(t.id);
  if(["youtube","riff"].includes(t?.source))return /^\/api\/full\/[a-f0-9]{48}$/.test(t.preview);
  return t?.source==="audius" && /^https:\/\/api\.audius\.co\/v1\/tracks\/[\w-]+\/stream(?:\?|$)/.test(t.preview);
}
async function startRecording(t,sequence,resume=null){
  if(!fullSource(t) || sequence!==playSequence)return false;
  if(window.MobileAudio)return playResolved(t,sequence,t.source==="local"?MobileAudio.file(t.id):t.preview,null,resume);
  if(t.local)loadFileArt(t);
  ensureEqGraph();
  await LocalPlayback.attach(eqCtx);
  if(sequence!==playSequence)return false;
  if(t.source==="local"){
    const run=resume?.plain?null:await joinedRecording(t,sequence);
    if(sequence!==playSequence)return false;
    if(run){
      joinedAudio=run;
      if(await playResolved(t,sequence,run.url,null,resume))return true;
      if(sequence!==playSequence)return false;
    }
  }
  if(t.source!=="soundcloud")return playResolved(t,sequence,audioUrlForTrack(t),null,resume);
  const track=t.id.slice(2);
  const stream=await desktop("sc.stream",{track},25000);
  if(sequence!==playSequence)return false;
  if(stream.manifest)return playResolved(t,sequence,"",stream.manifest,resume);
  const url=audioUrlForTrack({source:t.source,preview:stream.url});
  if(await playResolved(t,sequence,url,null,resume))return true;
  if(sequence!==playSequence)return false;
  // A stale or undecodable direct stream may still have a supported HLS rendition.
  const fallback=await desktop("sc.stream",{track,hlsOnly:true},25000);
  if(sequence!==playSequence || !fallback.manifest)return false;
  return playResolved(t,sequence,"",fallback.manifest,resume);
}
function playResolved(t,sequence,url,manifest,resume=null){
  if(!manifest && !url)return false;
  return new Promise(resolve=>{
    let done=false;
    const valid=()=>sequence===playSequence && !done;
    const timeout=setTimeout(()=>finish(false),18000);
    const cancel=()=>finish(false,false);
    cancelAudioStart=cancel;
    function finish(ok,reset=true){
      if(done)return;
      done=true;clearTimeout(timeout);
      if(cancelAudioStart===cancel)cancelAudioStart=null;
      audio.removeEventListener("loadedmetadata",ready);
      audio.removeEventListener("error",failed);
      audio.removeEventListener("emptied",cancelled);
      if(sequence===playSequence){
        if(ok){activeSequence=sequence;sendPresence();}
        else if(reset)resetAudio();
      }
      resolve(ok && sequence===playSequence);
    }
    function failed(){if(audio.error)finish(false);}
    function cancelled(){if(sequence!==playSequence)finish(false);}
    function ready(){
      if(!valid())return;
      const expected=state.current?.duration||t.duration;
      if(t.source!=="demo" && expected && Number.isFinite(audio.duration) && audio.duration>0 &&
          audio.duration<expected-Math.max(3,Math.min(12,expected*.045)))return finish(false);
      if(resume?.offset>0 && Number.isFinite(audio.duration))audio.currentTime=Math.max(0,Math.min(resume.offset,audio.duration-.035));
      if(resume?.paused){drawWave(true);finish(true);return;}
      audio.play().then(()=>finish(true),()=>finish(false));
    }
    audio.addEventListener("error",failed);
    audio.addEventListener("emptied",cancelled);
    audio.addEventListener("loadedmetadata",ready,{once:true});
    try{
      if(!manifest){audio.preload="auto";audio.src=url;return;}
      if(!window.Hls || !Hls.isSupported())return finish(false);
      manifestUrl=URL.createObjectURL(new Blob([manifest],{type:"application/vnd.apple.mpegurl"}));
      const hls=hlsInstance=new Hls({enableWorker:true});
      hls.on(Hls.Events.ERROR,(_,data)=>{
        if(!data?.fatal || hls!==hlsInstance)return;
        if(!done)finish(false);
        else retryRecording(sequence);
      });
      hls.loadSource(manifestUrl);hls.attachMedia(audio);
    }catch{finish(false);}
  });
}
// Keep the library identity separate from the temporary, playable recording.
function matchesRecording(t, candidate){
  const norm=s=>String(s||"").normalize("NFKC").toLowerCase().replace(/ё/g,"е").replace(/[^\p{L}\p{N}]+/gu," ").trim();
  const artist=s=>norm(String(s||"").split(/,| feat\.? | ft\.? /i)[0]);
  const requested=norm(t.title), offered=norm(candidate.title);
  const sameTitle=requested===offered ||
    (candidate.source==="audius" && norm(candidate.artist)+" "+requested===offered);
  return artist(t.artist)===artist(candidate.artist) && sameTitle &&
    (!t.duration || !candidate.duration || Math.abs(candidate.duration-t.duration)<=Math.max(6,t.duration*.04));
}
async function soundCloudMatches(t){
  const first=t.artist.split(/,| feat\.? | ft\.? | & /i)[0].trim();
  const rows=await searchSoundCloud(first+" "+t.title,25000);
  const norm=s=>s.normalize("NFKC").toLowerCase().replace(/ё/g,"е").replace(/[^\p{L}\p{N}]+/gu," ").trim();
  const artist=norm(first), title=norm(t.title);
  const scores=new Map();
  for(const row of rows||[]){
    const name=norm(row.title), by=norm(row.artist);
    const delta=t.duration?Math.abs(t.duration-row.duration):0;
    if(!row.duration || delta>Math.max(4,Math.min(10,t.duration*.04||0)))continue;
    if(/(?:^| )(?:preview|snippet|teaser|превью|отрывок)(?: |$)/.test(name))continue;
    const exact=matchesRecording(t,row);
    const credited=[artist,norm(t.artist)].some(a=>name===a+" "+title || name===title+" "+a);
    if(exact || credited)scores.set(row,(exact?20:0)+(by===artist?10:0)-delta);
  }
  return [...scores.keys()].sort((a,b)=>scores.get(b)-scores.get(a)).slice(0,2);
}
function canResolve(t){
  if(window.MobileAudio)return false;
  return t && !t.local && t.source!=="demo" && (t.source!=="spotify" || t.publicLink) && t.artist && t.title;
}
function riffRecording(t,options={}){
  return desktop("riff.resolve",{title:t.title,artist:t.artist,duration:t.duration||0,
    origin:t.source,id:t.riffId || (t.source==="soundcloud"?t.id.slice(2):""),...options},43000).catch(()=>null);
}
let prefetchTimer, retriedSequence=-1;
function prefetchQueue(sequence){
  clearTimeout(prefetchTimer);
  if(!uiSettings.autoFull || !canResolve(state.current))return;
  prefetchTimer=setTimeout(async()=>{
    for(const t of state.queue.slice(state.currentIdx+1,state.currentIdx+4)){
      if(sequence!==playSequence || !state.playing || !uiSettings.autoFull)return;
      if(canResolve(t) && !fullSource(t))await riffRecording(t,{prefetch:true});
    }
  },1800);
}
function retryRecording(sequence){
  if(sequence!==playSequence)return;
  if(retriedSequence===sequence || !canResolve(state.current) || !uiSettings.autoFull)return skipFailed(sequence);
  const resume={offset:audio.currentTime || 0};
  const blocked=(playingSource || state.current).id;
  retriedSequence=sequence+1;
  return playAt(state.currentIdx,true,resume,true,1,{switch:true,blocked:String(blocked).replace(/^sc(?=\d+$)/,"")});
}
function recordingMenu(t,list,idx){
  const current=state.current && key(t)===key(state.current);
  const active=current && (playingSource || state.current);
  const label=active && SRC_LABEL[active.provider || active.source];
  const choices=[["","Автоматически"],["ytmusic","YouTube Music"],["youtube","YouTube"],["soundcloud","SoundCloud"],["next","Другая запись"]];
  showModal('<h3>Источник аудио</h3><p>'+esc(t.title)+(label?" · "+esc(label):"")+'</p><div class="row" style="flex-wrap:wrap">'+
    choices.map(([id,name])=>'<button class="btn-ghost" data-provider="'+id+'">'+name+'</button>').join("")+'</div>');
  for(const button of modalRoot.querySelectorAll("[data-provider]"))button.onclick=()=>{
    const source=button.dataset.provider;
    closeModal();
    const options=source==="next"?{switch:true,blocked:active?.id || ""}:source?{source}:{reset:true};
    if(current && state.current && key(t)===key(state.current))
      return playAt(state.currentIdx,false,{offset:getProgress().cur || audio.currentTime || 0,paused:!state.playing},true,1,options);
    playFromList(list,idx,null,true,options);
  };
}
async function resolveFull(t,sequence,resume,options){
  resolving=true;syncSource();
  const valid=()=>sequence===playSequence;
  async function attempt(source){
    if(!source || !valid())return false;
    playingSource=source;
    const ok=await startRecording(source,sequence,resume).catch(()=>false);
    if(!valid())return false;
    if(ok){
      if(!t.cover && source.cover && t.source!=="spotify")t.cover=source.cover;
      updateNowPlaying();
      if("mediaSession" in navigator)updateMediaSession();
      return true;
    }
    playingSource=null;resolving=true;
    return false;
  }
  try{
    const local=state.localTracks.find(x=>matchesRecording(t,x));
    if(!options && local && await attempt(local))return true;
    if(!valid() || (t.source==="spotify" && !t.publicLink))return false;
    const primary=riffRecording(t,options);
    // Keep explicit source selection exclusive. For a slow automatic match
    // let the existing alternatives compete, but start only one player at a time.
    const slow=Symbol();
    let timer;
    const recording=options ? await primary : await Promise.race([primary,
      new Promise(resolve=>{timer=setTimeout(()=>resolve(slow),1800);})]);
    clearTimeout(timer);
    if(valid() && options?.source && recording && recording.provider!==options.source)
      toast("Выбранный источник недоступен. Найдена другая запись.");
    if(!valid() || (recording!==slow && await attempt(recording)))return true;
    if(!valid())return false;
    if(options?.source)toast("Источник недоступен. Ищем другую запись.");
    const query=(t.artist+" "+t.title).slice(0,240);
    const full=()=>desktop("audio.full",{title:t.title,artist:t.artist,duration:t.duration||0},26000);
    const jobs=[recording===slow?primary:full()];
    if(t.source!=="audius")jobs.push(catalogue("audio.search",{query},11000)
      .then(rows=>rows.filter(r=>matchesRecording(t,r)).slice(0,2)));
    if(t.source!=="soundcloud")jobs.push(soundCloudMatches(t));
    const pending=new Map(jobs.map((p,id)=>[id,p.catch(()=>null).then(source=>({id,source}))]));
    while(valid() && pending.size){
      const {id,source}=await Promise.race(pending.values());
      pending.delete(id);
      for(const row of [source].flat())if(row && await attempt(row))return true;
      if(valid() && id===0 && recording===slow)
        pending.set(-1,full().catch(()=>null).then(source=>({id:-1,source})));
    }
    return false;
  }finally{
    if(valid()){resolving=false;syncSource();}
  }
}
// Each failed index is visited at most once, even in repeat or shuffle mode.
let failedIndices=new Set();
function skipFailed(sequence,reason=""){
  if(sequence!==playSequence || !state.current)return;
  failedIndices.add(state.currentIdx);
  let nextIndex;
  if(state.shuffle && !(queuePlaylist && state.waveActive)){
    const choices=state.queue.map((_,i)=>i).filter(i=>!failedIndices.has(i) &&
      (!queuePlaylist || state.repeat || !playlistPlayed.has(state.queue[i])));
    nextIndex=choices[Math.floor(Math.random()*choices.length)];
  }else{
    for(let i=state.currentIdx+1;i<state.queue.length;i++)if(!failedIndices.has(i)){nextIndex=i;break;}
    if(nextIndex==null && state.repeat===1)
      for(let i=0;i<state.currentIdx;i++)if(!failedIndices.has(i)){nextIndex=i;break;}
  }
  if(nextIndex!=null){
    if(failedIndices.size===1)toast(reason || "Не удалось воспроизвести «"+state.current.title+"». Пропускаем.");
    // A long run of unavailable tracks should never recurse synchronously or block a new selection.
    return new Promise(resolve=>setTimeout(resolve,0)).then(()=>{
      if(sequence===playSequence)return playAt(nextIndex,true);
    });
  }
  ++playSequence;resolving=false;playingSource=null;state.sdkActive=false;
  clearInterval(remote.refreshTimer);resetAudio();setPlayingUI(false);syncSource();
  if(queuePlaylist && !state.waveActive && !state.repeat)return continuePlaylistWave();
  toast(reason || "Нет доступных полных записей до конца очереди.");
}
async function playAt(idx,recovering=false,resume=null,requestMatch=false,direction=1,options=null){
  const t=state.queue[idx];if(!t)return;
  if(!recovering)failedIndices.clear();
  LocalPlayback.save(true);
  if(!window.MobileAudio)Listening.starting();
  const sequence=++playSequence;
  const old=state.sdkActive && state.spotifyPlayer;
  clearInterval(remote.refreshTimer);
  state.sdkActive=false;playingSource=null;resolving=false;
  resetAudio();setPlayingUI(false,true);
  state.currentIdx=idx;state.current=t;
  updateNowPlaying(direction);if(!$("#queueDrawer").classList.contains("hidden")){renderQueue();revealQueueTrack();}
  refreshPlayingMarks();
  drawWave();
  if(old){try{await Promise.race([old.pause(),new Promise(r=>setTimeout(r,3000))]);}catch{}}
  if(sequence!==playSequence)return;
  if(!options && t.uri && spotifyToken() && (!t.publicLink || !uiSettings.autoFull)){
    const ok=await playViaSpotifySdk(t.uri,sequence,resume?.offset).catch(()=>false);
    if(sequence!==playSequence)return;
    if(ok){activeSequence=sequence;setPlayingUI(true);if("mediaSession" in navigator)updateMediaSession();return;}
  }
  let reason="";
  if(!options && fullSource(t)){
    const ok=await startRecording(t,sequence,resume).catch(error=>{
      if(t.source==="soundcloud" && error.message?.startsWith("SoundCloud:"))reason=error.message;
      return false;
    });
    if(sequence!==playSequence)return;
    if(ok){if("mediaSession" in navigator)updateMediaSession();return;}
  }
  if((options || autoMatch(t,requestMatch || uiSettings.autoFull)) && await resolveFull(t,sequence,resume,options).catch(()=>false))return;
  if(t.source==="yandex" && !reason)reason="Полная запись «"+t.title+"» недоступна в плеере.";
  return skipFailed(sequence,reason);
}
function setPlayingUI(playing,changing=false){
  const changed=state.playing!==playing;
  state.playing=playing;
  if(!window.MobileAudio)Workshop.refreshWelcome();
  syncTrayTrack();
  if(playing && state.current && historySequence!==playSequence){
    historySequence=playSequence; prefetchQueue(playSequence); pushHistory(state.current);
  }
  sendPresence();
  updateWaveButton();
  if (!changed) return;
  Cinema.continueFrom();
  document.body.classList.toggle("playing", playing);
  if ("mediaSession" in navigator) navigator.mediaSession.playbackState=playing ? "playing":"paused";
  restartVisuals();
  Studio.buttons(changing);
  refreshPlayingMarks();
  updateEqNote();syncSource();
}
function refreshPlayingMarks(){
  const current=state.current && key(state.current);
  for (const item of $$(".track-row,.track-card")) {
    const t=state.lists[item.dataset.list]?.[+item.dataset.idx];
    const on=item.dataset.list==="queue"?+item.dataset.idx===state.currentIdx:!!(current && t && key(t)===current);
    if(!on && !item.classList.contains("playing"))continue;
    item.classList.toggle("playing",on);
    const button=item.querySelector(".tc-play");
    if (button) {button.innerHTML=Studio.icon(on && state.playing); button.title=on && state.playing ? "Пауза" : "Играть";}
    else {
      const mark=item.querySelector(".tr-signal");
      if(!mark)continue;
      mark.classList.toggle("np-ind",on);
      const label=on?(state.playing?"Сейчас играет":"На паузе"):"";
      if(on && mark.getAttribute("aria-label")!==label){
        mark.innerHTML=rowPlayGlyph(state.playing);
        mark.setAttribute("role","img");mark.setAttribute("aria-label",label);mark.removeAttribute("aria-hidden");
      }else if(!on){
        mark.replaceChildren();mark.removeAttribute("role");mark.removeAttribute("aria-label");mark.setAttribute("aria-hidden","true");
      }
    }
  }
  updateNowPlayingLike();
}
let trayImage="", trayState="";
function syncTrayTrack(force=false){
  if(!uiSettings.tray || !window.chrome?.webview)return;
  const t=state.current, img=$("#npCover");
  const data={title:t?.title?.slice(0,200)||"Ничего не выбрано",
    artist:t?.artist?.slice(0,200)|| (t?"Неизвестный исполнитель":"Включите Волну"),
    playing:state.playing,queued:state.queue.length>0,volume:audio.muted?0:Math.round(audio.volume*100)};
  const image=t && img.complete && img.naturalWidth && img.src===img.currentSrc?img.src:"";
  const fingerprint=JSON.stringify(data);
  if(!force && fingerprint===trayState && trayImage===image)return;
  if(force || trayImage!==image){
    data.art="";
    if(image){
      try{
        const cv=document.createElement("canvas"),ctx=cv.getContext("2d");
        cv.width=cv.height=120;
        const w=img.naturalWidth,h=img.naturalHeight,d=Math.min(w,h);
        ctx.drawImage(img,(w-d)/2,(h-d)/2,d,d,0,0,120,120);
        data.art=cv.toDataURL("image/jpeg",.88).split(",")[1];
      }catch{} // External artwork without canvas permission uses the record icon.
    }
    trayImage=image;
  }
  trayState=fingerprint;
  window.chrome.webview.postMessage({op:"trayTrack",args:data});
}
let backdropRequest=null;
function syncTrackBackdrop(){
  const layer=$("#trackBackdrop");
  layer.hidden=uiSettings.coverBackground!==true;
  if(layer.hidden){
    backdropRequest=null;
    layer.replaceChildren();
    return;
  }
  const src=state.current?coverSource(state.current):APP_ART;
  if(backdropRequest?.src===src)return;
  const image=new Image();
  const request=backdropRequest={src};
  image.alt="";
  image.onload=()=>{
    if(request!==backdropRequest)return;
    const previous=layer.lastElementChild;
    if(previous?.src===image.src)return;
    image.classList.toggle("fallback",image.getAttribute("src")===APP_ART);
    if(!previous || motionLimited() || document.hidden){
      layer.replaceChildren(image);
      return;
    }
    // Keep the existing cover visible until its replacement has loaded.
    // At most two decoded covers need to be composited during rapid skips.
    while(layer.firstElementChild!==previous)layer.firstElementChild.remove();
    const opacity=getComputedStyle(previous).opacity;
    layer.append(image);
    const timing={duration:460,easing:"ease-in-out"};
    image.animate([{opacity:0},{}],timing);
    previous.animate([{opacity},{opacity:0}],{...timing,fill:"forwards"}).onfinish=()=>previous.remove();
  };
  image.onerror=()=>{
    if(request===backdropRequest && image.getAttribute("src")!==APP_ART)image.src=APP_ART;
  };
  image.src=src;
}
$("#npCover").addEventListener("load",()=>syncTrayTrack(true));
function trayCommand(action){
  if(!uiSettings.tray)return;
  if(/^volume:\d{1,3}$/.test(action)){
    vol.value=Math.min(100,Number(action.slice(7)));
    vol.dispatchEvent(new Event("input"));
    return;
  }
  if(action==="toggle")return state.current?togglePlay():startWave();
  if(!state.queue.length)return;
  if(action==="next")next(true);
  if(action==="previous")playAt((state.currentIdx+state.queue.length-1)%state.queue.length,false,null,false,-1);
}
window.chrome?.webview?.addEventListener("message",e=>{
  if(e.data?.trayAction)trayCommand(e.data.trayAction);
});
function updateNowPlaying(direction=1){
  if(!window.MobileAudio)Workshop.refreshWelcome();
  if(queuePlaylist && !state.waveActive && state.current)playlistPlayed.add(state.current);
  renderPlaylistWave();
  const t = state.current;
  if(window.MobileAudio)document.body.classList.toggle("has-track",!!t);
  else Listening.track(t);
  Score.track(t,direction);
  Signal.queue();
  setCover($("#npCover"),t);
  syncTrackBackdrop();
  syncTrayTrack();
  $("#npTitle").textContent = t ? t.title : "Нет трека";
  $("#npArtist").innerHTML = t ? Collection.artistLink(t.artist,t.source) : "Выберите трек";
  updateFsMeta(); Lyrics.trackChanged(); drawWave(); updateWaveButton(); Cinema.continueFrom();
  updateNowPlayingLike();
}
function updateNowPlayingLike(){
  const t = state.current;
  const liked = !!(t && isLiked(t));
  ["#npLikeBtn", "#fsLikeBtn"].forEach(sel=>{
    const b = $(sel); if(!b) return;
    b.disabled=!t;
    b.setAttribute("aria-pressed",liked);
    b.classList.toggle("on", liked); b.classList.toggle("liked", liked);
  });
}
$("#npLikeBtn").addEventListener("click", ()=>{ if(state.current) toggleLike(state.current); });
function trackMenu(row,x,y){
  const {list,idx}=row.matches(".now-playing") ? {list:"queue",idx:state.currentIdx} : row.dataset;
  const t=state.lists[list]?.[+idx];
  if(!t)return;
  const menu=$("#trackMenu");
  const item=(action,icon,label)=>`<button role="menuitem" data-action="${action}" data-list="${list}" data-idx="${idx}">${icon}${label}</button>`;
  const active=state.current && key(t)===key(state.current) && (playingSource || state.current);
  const label=active && !resolving && SRC_LABEL[active.provider || active.source];
  menu.innerHTML=item("like",HEART_SVG,isLiked(t)?"Убрать из любимых":"В любимые")+
    item("add",PLUS_SVG,"В плейлист")+
    (window.MobileAudio?"":Listening.menu(t,item))+
    (canResolve(t)?item("recording-source",LIST_SVG,label?"Источник аудио · "+esc(label):"Источник аудио"):"")+
    (t.source!=="soundcloud" && t.album && t.album!=="Мои файлы" && list!=="album"?item("album",LIST_SVG,"К альбому"):"")+
    (list!=="queue"?item("queue-add",LIST_SVG,"В очередь"):+idx!==state.currentIdx?
      item("remove-queue",`<svg ${SVG_ATTRS}><path d="M5 12h14"/></svg>`,"Убрать из очереди"):"");
  if(label && !canResolve(t)){
    const info=document.createElement("div");
    info.className="menu-source";
    info.textContent=label;
    menu.append(info);
  }
  menu.showPopover();
  const scale=uiZoom();
  menu.style.left=Math.max(8/scale,Math.min(x/scale,(innerWidth-12)/scale-menu.offsetWidth))+"px";
  menu.style.top=Math.max(8/scale,Math.min(y/scale,(innerHeight-12)/scale-menu.offsetHeight))+"px";
  menu.firstElementChild.focus({preventScroll:true});
}
document.addEventListener("contextmenu",e=>{
  const row=e.target.closest(".track-row,.track-card");
  const target=row || (state.current && e.target.closest("#playerBar .now-playing"));
  if(target){e.preventDefault();trackMenu(target,e.clientX,e.clientY);}
});
$("#trackMenu").addEventListener("click",()=>$("#trackMenu").hidePopover());
$("#trackMenu").addEventListener("keydown",e=>{
  e.stopPropagation();
  if(!["ArrowUp","ArrowDown"].includes(e.key))return;
  e.preventDefault();
  const items=[...e.currentTarget.querySelectorAll("button")],step=e.key==="ArrowUp"?-1:1;
  items[(items.indexOf(document.activeElement)+step+items.length)%items.length].focus();
});
function renderQueue(center=state.currentIdx){
  if(!window.MobileAudio)Workshop.refreshWelcome();
  window.MobileAudio?.syncQueue();
  reconcileJoined();
  Signal.queue();
  syncTrayTrack();
  $("#trackMenu").hidePopover();
  $("#queueCount").textContent=state.queue.length||"";
  $("#clearQueueBtn").disabled=state.queue.length<=(state.queue[state.currentIdx]?1:0);
  state.lists.queue = state.queue;
  renderPlaylistWave();
  const start=Math.floor(Math.max(0,center)/100)*100;
  const page=state.queue.slice(start,start+100);
  const link=(idx,label)=>'<button class="btn-ghost queue-page" data-start="'+idx+'">'+label+'</button>';
  $("#queueList").innerHTML = state.queue.length ?
    (start?link(start-100,"← Предыдущие 100"):"")+
    page.map((t,i)=>trackRow(t,"queue",start+i,false)).join("")+
    (start+100<state.queue.length?link(start+100,"Следующие треки →"):"")
    : `<div class="empty">Очередь пуста</div>`;
}
function moveQueueItem(from,to){
  if(to<0 || to>=state.queue.length || from===to)return;
  const positions=Score.queueOrigin(from,to);
  state.currentIdx=MusicIndex.move(state.queue,state.currentIdx,from,to);
  if(!window.MobileAudio)Listening.snapshot();
  failedIndices.clear();
  renderQueue(to);
  const target=$('#queueList .track-row[data-idx="'+to+'"]');
  target?.focus({preventScroll:true});
  target?.scrollIntoView({block:"nearest"});
  Score.queueSettle(positions);
}
function bindQueue(list){
  let drag=null;
  const row=e=>e.target.closest(".track-row");
  function reset(){
    drag=null;
    for(const node of list.querySelectorAll(".drop-before,.drop-after,.moving"))
      node.classList.remove("drop-before","drop-after","moving");
  }
  list.addEventListener("click",e=>{
    if(!e.target.matches(".queue-page"))return;
    const start=+e.target.dataset.start;
    renderQueue(start);list.scrollTop=0;list.querySelector(".track-row")?.focus({preventScroll:true});
  });
  list.addEventListener("keydown",e=>{
    if(!e.altKey || !["ArrowUp","ArrowDown"].includes(e.key) || !row(e))return;
    e.preventDefault();e.stopPropagation();
    const from=+row(e).dataset.idx;
    moveQueueItem(from,from+(e.key==="ArrowUp"?-1:1));
  });
  list.addEventListener("dragstart",e=>{
    const item=row(e);
    if(!item || e.target!==item){e.preventDefault();return;}
    const index=+item.dataset.idx;
    drag={index,queue:state.queue,track:state.queue[index]};
    item.classList.add("moving");
    e.dataTransfer.effectAllowed="move";
    e.dataTransfer.setData("application/x-maclourier-index",String(index));
  });
  for(const name of ["dragenter","dragover","dragleave","drop"])list.addEventListener(name,e=>{
    if(!drag)return;
    e.stopPropagation();e.preventDefault();
    const item=row(e);
    if(name==="dragleave"){item?.classList.remove("drop-before","drop-after");return;}
    if(name==="drop"){
      const {queue,track,index}=drag;
      reset();
      if(item && queue===state.queue && track===queue[index])moveQueueItem(index,+item.dataset.idx);
    }else if(item && item!==e.target.closest(".moving")){
      item.classList.add(+item.dataset.idx<drag.index?"drop-before":"drop-after");
    }
  });
  document.addEventListener("dragend",reset);
  return ()=>!!drag;
}
const draggingQueue=bindQueue($("#queueList"));
function revealQueueTrack(){
  const list=$("#queueList"), row=list.querySelector(".playing");
  if(!row || !list.clientHeight)return;
  if(row.offsetTop<list.scrollTop || row.offsetTop+row.offsetHeight>list.scrollTop+list.clientHeight)
    list.scrollTop=Math.max(0,row.offsetTop-list.clientHeight*.3);
}
// The native popovers and the two transport panels share one overlay slot.
for(const popover of [$("#shelf"),$("#lookDock")]){
  popover.addEventListener("beforetoggle",e=>{if(e.newState==="open")setPlayerPanel();});
}
function setPlayerPanel(active=null){
  if(active && !$("#deckPreview").hidden)$("#deckToggle").click();
  if(active)for(const open of $$("#shelf:popover-open,#lookDock:popover-open"))open.hidePopover();
  for(const [button,panel] of [["#queueBtn","#queueDrawer"],["#eqBtn","#eqPanel"]]){
    $(panel).classList.toggle("hidden",panel!==active);
    $(button).setAttribute("aria-controls",panel.slice(1));
    $(button).setAttribute("aria-expanded",panel===active);
  }
}
const dockQueueHome={parent:$("#queueDrawer").parentNode,anchor:$("#queueDrawer").nextSibling};
const dockMenuHome={parent:$("#trackMenu").parentNode,anchor:$("#trackMenu").nextSibling};
function closePlayerPanel(){
  if($("#fsView").classList.contains("with-queue"))return showStageQueue(false);
  const trigger=$("#eqPanel").classList.contains("hidden")?"#queueBtn":"#eqBtn";
  setPlayerPanel();
  $(trigger).focus({preventScroll:true});
}
setPlayerPanel();
$("#queueBtn").addEventListener("click",()=>{
  if(!$("#queueDrawer").classList.contains("hidden"))return closePlayerPanel();
  setPlayerPanel("#queueDrawer");renderQueue();revealQueueTrack();
  $("#queueClose").focus({preventScroll:true});
});
$("#queueClose").onclick=closePlayerPanel;
$("#clearQueueBtn").addEventListener("click", ()=>{
  state.queue = state.queue.filter((_,i)=>i===state.currentIdx);
  state.currentIdx = state.queue.length?0:-1; failedIndices.clear();renderQueue(); toast("Очередь очищена");
  if(!window.MobileAudio)Listening.snapshot();
});
function continuePlaylistWave(){
  rebuildWave(state.current);
  return startWave(queuePlaylist);
}
function next(manual=true){
  if(!state.queue.length) return;
  if(manual && uiSettings.personalization!==false && state.waveActive && state.current && state.playing && getProgress().cur<30){
    const id=Wave.identity(state.current);
    waveSkips.delete(id);waveSkips.add(id);
    if(waveSkips.size>100)waveSkips.delete(waveSkips.values().next().value);
    LS.set("nw_wave_skips",[...waveSkips]);
  }
  if(state.repeat===2 && !manual){ playAt(state.currentIdx); return; }
  let n = state.currentIdx + 1;
  if(queuePlaylist && !state.waveActive && !state.repeat){
    if(state.shuffle){
      const remaining=state.queue.filter(t=>!playlistPlayed.has(t));
      if(remaining.length)return playAt(state.queue.indexOf(remaining[Math.floor(Math.random()*remaining.length)]));
      n=state.queue.length;
    }
    if(n>=state.queue.length)return continuePlaylistWave();
  }
  if(n>=state.queue.length && state.waveActive && state.repeat!==1) {
    rotateWave();rebuildWave();
    if(state.lists.wave.length) { startWave(queuePlaylist); return; }
    if(!window.MobileAudio && Listening.filter(Wave.signals(state,waveSession))){
      if(state.sdkActive)state.spotifyPlayer?.pause().catch(()=>{});
      else audio.pause();
      setPlayingUI(false);toast("Нет новых треков с этими настройками волны");return;
    }
  }
  if(n >= state.queue.length){ if(state.repeat===1 || manual) n = 0; else { setPlayingUI(false); return; } }
  // The Wave is already mixed. Follow the order shown below its source playlist.
  if(state.shuffle && !(queuePlaylist && state.waveActive) && state.queue.length>1){
    let r; do{ r = Math.floor(Math.random()*state.queue.length);}while(r===state.currentIdx); n=r;
  }
  playAt(n);
}
function prev(){
  if(!state.current) return;
  if(getProgress().cur>3 && !state.sdkActive){seekToRatio(0);return;}
  let p = state.currentIdx - 1; if(p < 0) p = state.queue.length - 1;
  playAt(p,false,null,false,-1);
}
async function togglePlay(){
  if(resolving){
    ++playSequence;resolving=false;playingSource=null;resetAudio();setPlayingUI(false);syncSource();return;
  }

  if(state.sdkActive && state.spotifyPlayer){
    const sequence=playSequence;
    try{ await state.spotifyPlayer.togglePlay(); }catch{skipFailed(sequence);}
    return;
  }
  if(!state.current){
    if(state.queue.length)playFromList(state.queue,0);
    else playFromList(state.lists.wave,0);
    return;
  }
  if(!audio.getAttribute("src") || audio.error) { playAt(state.currentIdx,false,window.MobileAudio?null:Listening.resume());return; }
  const sequence=playSequence;
  if(audio.ended && joinedAudio)return playAt(state.currentIdx);
  if(audio.ended)activeSequence=sequence;
  if(audio.paused) audio.play().catch(e=>{if(e.name!=="AbortError")skipFailed(sequence);});
  else audio.pause();
}
$("#playBtn").addEventListener("click", togglePlay);
$("#nextBtn").addEventListener("click", ()=>next(true));
$("#prevBtn").addEventListener("click", prev);
$("#shuffleBtn").addEventListener("click", e=>{
  state.shuffle = !state.shuffle;
  window.MobileAudio?.syncQueue();
  playlistPlayed.clear();
  if(state.shuffle && queuePlaylist && state.current)playlistPlayed.add(state.current);
  reconcileJoined();
  e.currentTarget.classList.toggle("on", state.shuffle);
  toast(state.shuffle ? "Случайный порядок включён" : "Случайный порядок выключен");
});
$("#repeatBtn").addEventListener("click", e=>{
  state.repeat = (state.repeat+1)%3;
  window.MobileAudio?.syncQueue();
  reconcileJoined();
  const b = e.currentTarget;
  b.classList.toggle("on", state.repeat>0); b.classList.toggle("one", state.repeat===2);
  $("#fsRepeatBtn").classList.toggle("on",state.repeat>0);$("#fsRepeatBtn").classList.toggle("one",state.repeat===2);
  toast(["Повтор выключен","Повтор: вся очередь","Повтор: один трек"][state.repeat]);
});
audio.addEventListener("playing", ()=>{if(!state.sdkActive && !audio.paused){resolving=false;setPlayingUI(true);}});
audio.addEventListener("pause", ()=>{ LocalPlayback.save(true);if(!state.sdkActive && audio.paused) setPlayingUI(false); });
let seekPresenceTimer;
function notifySeek(){
  drawWave(true);
  clearTimeout(seekPresenceTimer);
  seekPresenceTimer=setTimeout(()=>{if(uiSettings.discord)sendPresence(true);},450);
}
audio.addEventListener("seeked",notifySeek);
audio.addEventListener("ended",()=>{
  if(activeSequence!==playSequence || state.sdkActive || !audio.ended)return;
  advanceJoined();activeSequence=-1;next(false);
});
audio.addEventListener("error",()=>{
  if(!state.sdkActive && audio.error && activeSequence===playSequence)retryRecording(playSequence);
});
function watchBuffer(){
  if(audio.paused || state.sdkActive || activeSequence!==playSequence)return;
  const sequence=playSequence;
  sendPresence();clearTimeout(stallTimer);
  stallTimer=setTimeout(()=>{
    if(sequence===playSequence && !audio.paused && audio.readyState<3)retryRecording(sequence);
  },18000);
}
audio.addEventListener("waiting",watchBuffer);
audio.addEventListener("stalled",watchBuffer);
audio.addEventListener("playing",()=>clearTimeout(stallTimer));
audio.addEventListener("timeupdate", ()=>{
  if(state.sdkActive) return;
  advanceJoined();
  LocalPlayback.save();
  if(!vizFrame)drawWave();
});
audio.addEventListener("loadedmetadata", ()=>{
  const t=state.current;
  if(!t || state.sdkActive)return;
  drawWave();
});
audio.addEventListener("durationchange",()=>{if(!state.sdkActive)drawWave();});
function paintRange(el){
  const min = +el.min||0, max = +el.max||100, v = +el.value;
  const p = max>min ? (v-min)/(max-min)*100 : 0;
  if(window.MobileAudio)el.style.background = `linear-gradient(90deg, var(--accent) ${p}%, var(--border) ${p}%)`;
  else el.style.setProperty("--level",p+"%");
}
/* ---------- Waveform progress + fullscreen cover ---------- */
let sdkProg = {pos:0, dur:0, ts:0, paused:true};
function getProgress(){
  if(state.sdkActive){
    const elapsed = sdkProg.paused ? 0 : (Date.now()-sdkProg.ts);
    const dur = sdkProg.dur || (state.current?.duration||0)*1000;
    return {cur: Math.min(Math.max(0, sdkProg.pos+elapsed), dur||0)/1000, dur: dur/1000};
  }
  const segment=joinedAudio?.segments[joinedAudio.position];
  if(segment)return {cur:Math.max(0,Math.min(segment.end,audio.currentTime)-segment.start),dur:segment.end-segment.start};
  return {cur:audio.currentTime||0,dur:Number.isFinite(audio.duration) && audio.duration>0?audio.duration:availableDuration(state.current)};
}
// A drag previews the clock in both modes but commits only on pointer-up.
let seekDrag=null, seekLoading=null, sdkSeek=null, sdkSeekRevision=0;
function displayProgress(){
  if(!window.MobileAudio && Listening.resume())return {cur:Listening.resume().offset,dur:state.current.duration||0,seekable:false};
  const p=getProgress();
  const seekable=state.sdkActive ? !!state.spotifyPlayer && p.dur>0 :
    !!joinedAudio || Number.isFinite(audio.duration) && audio.duration>0;
  if(seekDrag?.sequence===playSequence)return {...p,cur:p.dur*seekDrag.ratio,seekable};
  if(seekLoading?.sequence===playSequence && audio.readyState<1)return {...seekLoading.progress,seekable:false};
  return {...p,seekable};
}
const seekUnit=r=>Math.max(0,Math.min(1,Number.isFinite(r)?r:0));
function activeSpotifySeek(){
  return state.sdkActive && sdkSeek?.sequence===playSequence && sdkSeek.player===state.spotifyPlayer?sdkSeek:null;
}
function acceptSpotifyClock(position,duration,paused){
  const job=activeSpotifySeek();
  if(!job)return true;
  if(!job.inFlight && Date.now()>=job.until){sdkSeek=null;return true;}
  job.lastActual={pos:position||0,dur:duration||0,ts:Date.now(),paused:!!paused};
  // Ignore stale server clocks while the command settles, not indefinitely.
  const projected=sdkProg.pos+(sdkProg.paused?0:Date.now()-sdkProg.ts);
  return Number.isFinite(position) && Math.abs(position-projected)<=1000 && !!paused===sdkProg.paused;
}
async function flushSpotifySeek(job){
  if(job.inFlight)return;
  job.inFlight=true;
  try {
    while(activeSpotifySeek()===job && job.received!==job.desired){
      const request=job.desired;
      let failed=false;
      try{await job.player.seek(request.ms);}
      catch{failed=true;}
      if(activeSpotifySeek()!==job)return;
      job.received=request;
      if(failed){
        if(job.desired!==request)continue;
        sdkSeek=null;
        sdkProg=job.lastCommitted||job.lastActual||job.previous;
        drawWave(true);
        toast("Не удалось перемотать Spotify");
      }else{
        job.until=Date.now()+1750;
        job.lastCommitted={...sdkProg,pos:request.ms,ts:Date.now()};
        if(job.desired===request)notifySeek();
      }
    }
  }finally{job.inFlight=false;}
}
function seekToRatio(r){
  const ratio=seekUnit(r);
  seekDrag=null;
  if(state.sdkActive && state.spotifyPlayer){
    const dur = sdkProg.dur || (state.current?.duration||0)*1000;
    if(!dur)return false;
    const ms=Math.max(0,Math.min(dur-65,Math.round(ratio*dur)));
    let job=activeSpotifySeek();
    if(!job || !job.inFlight && Date.now()>=job.until)job=sdkSeek={sequence:playSequence,player:state.spotifyPlayer,previous:sdkProg,until:0};
    job.desired={ms};++sdkSeekRevision;
    sdkProg={...sdkProg,pos:ms,ts:Date.now()};
    drawWave(true);
    void flushSpotifySeek(job);
    return true;
  }
  const segment=joinedAudio?.segments[joinedAudio.position];
  if(segment){
    const target=Math.min(segment.end-.035,segment.start+ratio*(segment.end-segment.start));
    // The overlap is shared between tracks. A seek explicitly into the part
    // assigned to the adjacent title must still reach the selected raw track.
    const next=joinedAudio.segments[joinedAudio.position+1];
    if(joinedAudio.mode==="fade" && (target<segment.cue || (next&&target>=next.cue))){
      const offset=Math.max(0,target-segment.start), sequence=playSequence+1;
      seekLoading={sequence,progress:{cur:offset,dur:segment.end-segment.start}};
      void playAt(state.currentIdx,false,{offset,paused:audio.paused,plain:true}).finally(()=>{
        if(seekLoading?.sequence===sequence){seekLoading=null;drawWave(true);}
      });
    }else audio.currentTime=Math.max(segment.start,target);
  }
  else if(Number.isFinite(audio.duration) && audio.duration>0){
    // Leave enough samples for a subsequent Play without firing ended from pause.
    audio.currentTime=Math.min(Math.max(0,audio.duration-.035),ratio*audio.duration);
  }else return false;
  drawWave(true);
  return true;
}
function drawWave(forceLyrics=false){if(!Score.sleeping()){Studio.drawProgress();Lyrics.tick(forceLyrics);}}
function initWaveBar(bar){
  let pointer=null;
  const ratioFromEvent=e=>{
    const rect=bar.querySelector(".transport-rail").getBoundingClientRect();
    return seekUnit(rect.width?(e.clientX-rect.left)/rect.width:0);
  };
  bar.addEventListener("pointerdown",e=>{
    if(e.button!==0 || !e.isPrimary || pointer!==null || !displayProgress().seekable)return;
    pointer=e.pointerId;
    seekDrag={bar,sequence:playSequence,ratio:ratioFromEvent(e)};
    bar.focus({preventScroll:true});
    try{bar.setPointerCapture(pointer);}catch{}
    bar.classList.add("scrubbing");drawWave();
  });
  bar.addEventListener("pointermove",e=>{
    if(e.pointerId===pointer && seekDrag?.bar===bar && seekDrag.sequence===playSequence){
      seekDrag.ratio=ratioFromEvent(e);drawWave();
    }
  });
  const finish=(e,commit)=>{
    if(e.pointerId!==pointer)return;
    pointer=null;bar.classList.remove("scrubbing");
    const ok=seekDrag?.bar===bar&&seekDrag.sequence===playSequence;
    if(seekDrag?.bar===bar)seekDrag=null;
    if(ok&&commit)seekToRatio(ratioFromEvent(e));
    else drawWave();
  };
  bar.addEventListener("pointerup",e=>finish(e,true));
  for(const name of ["pointercancel","lostpointercapture"])bar.addEventListener(name,e=>finish(e,false));
}
function updateFsMeta(){
  const t = state.current, view = $("#fsView");
  if(!view) return;
  $("#fsTitle").textContent = t ? t.title : "Ничего не выбрано";
  $("#fsArtist").innerHTML=t?Collection.artistLink(t.artist,t.source):"";
  syncSource();
  setCover($("#fsCover"),t);
  updateNowPlayingLike();
}
let fsReturn=null;
// Keep one live queue: moving the existing DOM preserves reorder, context
// actions and pagination and avoids an interactive clone behind the scene.
function showStageQueue(open,{motion=true,focus=true,paint=true}={}){
  const view=$("#fsView"), hasQueue=view.classList.contains("with-queue");
  if(open===hasQueue || open&&view.classList.contains("hidden"))return;
  const ticket=motion&&Score.stageStart(open?"queue":"expanded");
  const button=$("#fsQueueBtn"),slot=$("#fsQueueSlot"),drawer=$("#queueDrawer"),menu=$("#trackMenu");
  menu.hidePopover();
  if(open){
    Lyrics.hide();
    setPlayerPanel("#queueDrawer");
    view.classList.add("with-queue");slot.hidden=false;
    slot.append(drawer);view.append(menu);
    renderQueue();revealQueueTrack();
  }else{
    setPlayerPanel();
    dockQueueHome.parent.insertBefore(drawer,dockQueueHome.anchor);
    dockMenuHome.parent.insertBefore(menu,dockMenuHome.anchor);
    view.classList.remove("with-queue");slot.hidden=true;
  }
  button.setAttribute("aria-expanded",String(open));
  button.title=open?"Вернуться к плееру":"Открыть очередь";
  if(focus)button.focus({preventScroll:true});
  if(paint){Studio.clearBeat();restartVisuals();}
  Score.stageFinish(ticket);
}
function openFs(origin){
  if(document.body.classList.contains("mini-mode"))return;
  if(!state.current){toast("Сначала выберите трек");return;}
  const view=$("#fsView"), wasHidden=view.classList.contains("hidden");
  if(wasHidden)fsReturn=document.activeElement;
  const flight=wasHidden && Score.stageStart(true,origin?.currentTarget||fsReturn);
  $("#trackMenu").hidePopover();$("#shelf").hidePopover();
  if(wasHidden)setPlayerPanel();
  updateFsMeta();view.classList.remove("hidden");$("#app").inert=true;
  if(wasHidden)$("#fsCloseBtn").focus({preventScroll:true});
  Score.stageFinish(flight);
  Studio.clearBeat();restartVisuals();
}
function closeFs(){
  const view=$("#fsView"), wasOpen=!view.classList.contains("hidden");
  const flight=wasOpen && Score.stageStart(false);
  showStageQueue(false,{motion:false,focus:false,paint:false});
  if(window.MobileAudio && view.contains($("#trackMenu"))){
    $("#trackMenu").hidePopover();
    dockMenuHome.parent.insertBefore($("#trackMenu"),dockMenuHome.anchor);
  }
  Lyrics.hide();
  view.classList.add("hidden");$("#app").inert=false;
  if(wasOpen && fsReturn?.isConnected && !document.body.classList.contains("mini-mode"))fsReturn.focus({preventScroll:true});
  fsReturn=null;
  Score.stageFinish(flight);
  Studio.clearBeat();restartVisuals();
}
function initFs(){
  Lyrics.init();
  initWaveBar($("#waveBar"));initWaveBar($("#fsBar"));
  const open = ()=>openFs();
  $("#npCover").addEventListener("click",open);
  $("#npCover").addEventListener("keydown",event=>{
    if(event.key==="Enter" || event.key===" "){
      event.preventDefault();event.stopPropagation();open();
    }
  });
  $("#fsCloseBtn")?.addEventListener("click", closeFs);
  $("#fsQueueBtn").addEventListener("click",()=>showStageQueue(!$("#fsView").classList.contains("with-queue")));
  $("#fsPlayBtn")?.addEventListener("click", togglePlay);
  $("#fsPrevBtn")?.addEventListener("click", prev);
  $("#fsNextBtn")?.addEventListener("click", ()=>next(true));
  $("#fsLikeBtn")?.addEventListener("click", ()=>{ if(state.current) toggleLike(state.current); });
}

const vol = $("#volumeBar");
{
  const mute=$("#muteBtn"),track=vol.parentElement;
  const arcs=mute.querySelectorAll(".arc"),cross=mute.querySelector(".cross"),speaker=mute.querySelector(".speaker");
  const base=track.querySelector(".base"),fill=track.querySelector(".fill");
  const knob=track.querySelector(".knob"),halo=track.querySelector(".halo");
  vol.value=LS.get("nw_volume",80);
  audio.volume=+vol.value/100;
  let previous=+vol.value || Math.min(100,Math.max(1,+LS.get("nw_last_volume",80)||80));
  let level=+vol.value,hover=false,down=false,lift=0,frame=0,last=0;
  function schedule(){if(!frame)frame=requestAnimationFrame(draw)}
  function ease(v){
    const x=Math.max(0,Math.min(1,v));
    return x*x*(3-2*x);
  }
  function draw(now){
    frame=0;
    const dt=Math.min(40,now-last),target=+vol.value,desired=down ? 1 : hover ? .48 : 0;
    last=now;
    const limited=motionLimited();
    level+=(target-level)*(limited?1:1-Math.exp(-dt/45));
    lift+=(desired-lift)*(limited?1:1-Math.exp(-dt/85));
    if(Math.abs(level-target)<.015)level=target;
    if(Math.abs(lift-desired)<.002)lift=desired;
    const end=Math.max(4,vol.clientWidth-4),head=4+level*(end-4)/100;
    const y=x=>12-3*lift*Math.exp(-(((x-head)/9)**2));
    function curve(to){
      let d="M4 "+y(4);
      if(lift)for(let x=5;x<to;x++)d+=" L"+x+" "+y(x);
      return d+" L"+to+" "+y(to);
    }
    base.setAttribute("d",curve(end));
    fill.setAttribute("d",curve(head));
    for(const circle of [knob,halo]){
      circle.setAttribute("cx",head);
      circle.setAttribute("cy",y(head));
    }
    knob.setAttribute("r",3.65+lift*.85);
    halo.setAttribute("r",3.65+lift*4.8);
    const silent=1-ease(level/1.5);
    arcs.forEach((arc,i)=>{
      const strength=i?ease((level-(i===1?27:61))/18):1-silent;
      const scale=(.65+.35*strength)*(.83+.17*level/100);
      arc.style.opacity=strength;
      arc.setAttribute("transform","translate(12 12) scale("+scale+") translate(-12 -12)");
    });
    cross.style.opacity=silent;
    cross.setAttribute("transform","translate(18 12) scale("+silent+") translate(-18 -12)");
    speaker.setAttribute("transform","translate("+(-.85*silent)+" 0)");
    if(level!==target||lift!==desired)schedule();
  }
  function reflect(){
    vol.value=audio.muted?0:Math.round(audio.volume*100);
    vol.title="Громкость "+vol.value+"%";
    mute.title=+vol.value?"Выключить звук (M)":"Вернуть звук (M)";
    mute.setAttribute("aria-label",mute.title);
    schedule();
  }
  function change(value){
    if(!value && audio.volume>0)LS.set("nw_last_volume",previous);
    if(value)previous=value;
    audio.volume=value/100;
    audio.muted=false;
    LS.set("nw_volume",value);
    reflect();
    syncSpotifyVolume();
  }
  vol.addEventListener("input",()=>change(+vol.value));
  mute.addEventListener("click",()=>{
    if(!audio.volume)return change(previous);
    audio.muted=!audio.muted;
    reflect();
    syncSpotifyVolume();
  });
  vol.addEventListener("pointerenter",()=>{hover=true;schedule()});
  vol.addEventListener("pointerleave",()=>{hover=false;schedule()});
  vol.addEventListener("pointerdown",()=>{down=true;schedule()});
  for(const name of ["pointerup","pointercancel","blur"])
    window.addEventListener(name,()=>{if(down){down=false;schedule()}});
  new ResizeObserver(schedule).observe(vol);
  audio.addEventListener("volumechange",reflect);
  audio.addEventListener("volumechange",()=>syncTrayTrack());
  reflect();
}
let volumeTimer;
function syncSpotifyVolume(){
  clearTimeout(volumeTimer);
  if(state.sdkActive && state.spotifyPlayer) volumeTimer=setTimeout(()=>state.spotifyPlayer?.setVolume(audio.muted?0:audio.volume).catch(()=>{}),180);
}
function updateMediaSession(){
  const t = state.current; if(!t) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title:t.title, artist:t.artist, album:t.album||"",
    artwork:[{src:new URL(coverSource(t),location.href).href}]
  });
  navigator.mediaSession.setActionHandler("play", ()=>{if(!state.playing)togglePlay();});
  navigator.mediaSession.setActionHandler("pause", ()=>{if(state.playing)togglePlay();});
  navigator.mediaSession.setActionHandler("previoustrack", prev);
  navigator.mediaSession.setActionHandler("nexttrack", ()=>next(true));
}

/* ---------- Персональная волна: признаки считаются только на этом компьютере ---------- */
let waveTimer=0, waveSession=LS.get("nw_wave_session",null);
if(!Wave.validSession(waveSession))waveSession=null;
if(waveSession)state.waveSalt+=waveSession.seed;
let previousSearch=null,previousArtist=null;
function persistWaveSession(){
  if(waveSession) LS.set("nw_wave_session",waveSession);
}
function resetWave(){
  const session=Wave.freshSession();
  const savedCounts=localStorage.getItem("nw_listens");
  try{
    // Write only the private recommendation index, never nw_history/nw_liked.
    localStorage.removeItem("nw_listens");
    localStorage.setItem("nw_wave_session",JSON.stringify(session));
  }catch{
    if(savedCounts!==null)try{localStorage.setItem("nw_listens",savedCounts);}catch{}
    $("#waveResetStatus").textContent="Не удалось сохранить сброс. Проверьте свободное место.";
    return false;
  }
  clearTimeout(waveTimer);
  waveSession=session;state.listens={};
  clearDiscovery();waveSkips.clear();LS.set("nw_wave_skips",[]);
  state.waveSalt=Math.floor(Date.now()/86400000)+session.seed;
  previousSearch=state.lists.search;previousArtist=state.lists.artist;
  if(state.waveActive){
    state.waveActive=false;
    queuePlaylist=null;
    state.queue=state.current?[state.current]:[];state.currentIdx=state.current?0:-1;
    renderQueue();
  }
  const first=state.lists.wave[0];
  rebuildWave(first);
  $("#waveGrid").scrollLeft=0;
  $("#waveResetStatus").textContent="Волна сброшена. Новые прослушивания, лайки и плейлисты будут формировать подборку.";
  return true;
}
$("#resetWaveBtn").onclick=()=>{
  showModal('<h3>Сбросить Волну?</h3><p>Начнём подбор заново и очистим очередь Волны. Текущий трек, история, лайки и плейлисты останутся.</p>'+
    '<div class="row"><button class="btn-ghost" data-action="close-modal">Отмена</button>'+
    '<button class="btn-primary" id="confirmWaveReset">Сбросить Волну</button></div>');
  $("#confirmWaveReset").onclick=()=>{resetWave();closeModal();$("#resetWaveBtn").focus({preventScroll:true});};
  $('#modalRoot [data-action="close-modal"]').focus();
};
function renderWaveSoon(){
  clearTimeout(waveTimer);
  waveTimer=setTimeout(()=>{if(!state.waveActive)rebuildWave();},500);
}
let discoveryPending=false, waveQueueSnapshot=null, waveVersion=0, waveRequest="", waveGroups=[], previousWave=new Set(), discoveryTimer;
let waveInputs=null;
function waveSources(){
  return [state.lists.search,state.lists.search.length,state.lists.artist,state.lists.artist?.length,
    state.lists.chart,state.current,state.waveSalt,state.history,waveRequest,waveGroups];
}
function waveChanged(){
  return !waveInputs || waveSources().some((value,i)=>value!==waveInputs[i]);
}
const waveCache=new Map(), waveSkips=new Set(LS.get("nw_wave_skips",[])), emptySkips=new Set();
function clearDiscovery(){
  discoveryPending=false;++waveVersion;clearTimeout(discoveryTimer);waveRequest="";waveGroups=[];
  previousWave.clear();waveCache.clear();
}
function rotateWave(){
  previousWave=new Set((state.lists.wave||[]).map(Wave.identity));
  state.waveSalt++;
}
const seedKey=t=>JSON.stringify([t.source,t.id,Wave.identity(t)]);
async function relatedGroup(seed,provider){
  const key=JSON.stringify([seedKey(seed),provider,provider==="spotify"?remote.epoch:0]);
  const old=waveCache.get(key);
  if(old && old.until>Date.now())return old.pending;
  const pending=(async()=>{
    const artist=Wave.creditedTrack(seed).artist.split(/,| feat\.? | ft\.? | & /i)[0].trim();
    if(provider==="soundcloud"){
      const sc=seed.source==="soundcloud" && /^sc\d+$/.test(seed.id)?seed:
        seed.title?(await soundCloudMatches(seed).catch(()=>[]))[0]:null;
      if(!uiSettings.waveOnline)return {seed,tracks:[]};
      if(sc){
        const tracks=await desktop("sc.related",{track:sc.id.slice(2)},11000).catch(()=>[]);
        if(tracks.length)return {seed,tracks:soundCloudRows(tracks),related:true};
      }
    }
    if(!uiSettings.waveOnline)return {seed,tracks:[],related:false};
    const rows=await (provider==="apple"?searchApple(artist,null,0,"artist"):
      provider==="youtube"?searchYouTube(artist):
      provider==="spotify"?searchSpotify('artist:"'+artist.replace(/"/g,"")+'"'):
      searchSoundCloud(artist,10000));
    return {seed,tracks:(rows||[]).filter(t=>Wave.credits(Wave.creditedTrack(t)).includes(Wave.norm(artist))),related:false};
  })().catch(()=>({seed,tracks:[],related:false}));
  const entry={pending,until:Date.now()+900000};
  waveCache.set(key,entry);
  if(waveCache.size>40)waveCache.delete(waveCache.keys().next().value);
  const group=await pending;
  if(!group.tracks.length)entry.until=Date.now()+30000;
  return group;
}
// The desktop bridge has ten slots shared with playback, lyrics and search.
// Bound background work and deliver fast catalogues without waiting for the slowest.
let discoveryBusy=0;
const discoveryJobs=[];
function pumpDiscovery(){
  while(discoveryBusy<3 && discoveryJobs.length){
    const job=discoveryJobs.shift();
    discoveryBusy++;
    job().finally(()=>{discoveryBusy--;pumpDiscovery();});
  }
}
function collectGroups(seeds,current,update,radio=false){
  const groups=[], jobs=[];
  for(const seed of seeds){
    // Keep private Spotify listening data inside the account service.
    const account=seed.source==="spotify" && !seed.publicLink;
    const providers=account?[]:["soundcloud"];
    if(!account && uiSettings.autoFull)providers.push("apple","youtube");
    if(spotifyToken())providers.push("spotify");
    for(const provider of providers)jobs.push({seed,provider});
  }
  if(!jobs.length)return update([],true);
  let remaining=0;
  const artists=new Set(seeds.flatMap(t=>Wave.credits(Wave.creditedTrack(t))));
  function schedule(seed,provider,parent=null){
    remaining++;
    const job=async()=>{
      if(!current())return;
      let group=await relatedGroup(seed,provider);
      if(!current())return;
      if(parent){
        // Verify the artist against the actual recommendation before expanding
        // their catalogue. Radio only accepts the directly related recordings.
        const ids=new Set(parent.tracks.map(Wave.recordingKey));
        const matches=group.tracks.filter(t=>ids.has(Wave.recordingKey(t)));
        group={seed:parent.seed,related:true,tracks:radio || !matches.length?matches:group.tracks};
      }else if(group.related && uiSettings.autoFull){
        // One or two additional artist lookups per seed, never one per result.
        const catalogues=spotifyToken()?["apple","youtube","spotify"]:["apple","youtube"];
        let count=0;
        for(const peer of group.tracks){
          const artist=Wave.credits(Wave.creditedTrack(peer))[0];
          if(!artist || artists.has(artist))continue;
          artists.add(artist);
          schedule(peer,catalogues[(seeds.indexOf(seed)+count)%catalogues.length],group);
          if(++count>=(seeds.length===1?2:1))break;
        }
      }
      remaining--;
      if(group.tracks.length)groups.push(group);
      if(group.tracks.length || !remaining)update(groups.slice(),!remaining);
    };
    if(radio)discoveryJobs.unshift(job);
    else discoveryJobs.push(job);
  }
  for(const {seed,provider} of jobs)schedule(seed,provider);
  pumpDiscovery();
}
function requestDiscovery(signals){
  const seeds=uiSettings.waveOnline?Listening.seeds(signals):[];
  const signature=JSON.stringify([state.waveSalt,uiSettings.autoFull,spotifyToken(),remote.epoch,...seeds.map(seedKey)]);
  if(waveRequest===signature)return;
  waveRequest=signature;
  const version=++waveVersion;
  clearTimeout(discoveryTimer);
  discoveryPending=seeds.length>0;
  if(!seeds.length){waveGroups=[];return;}
  waveGroups=waveGroups.filter(g=>seeds.some(t=>seedKey(t)===seedKey(g.seed)));
  discoveryTimer=setTimeout(()=>{
    collectGroups(seeds,()=>version===waveVersion,(groups,done)=>{
      discoveryPending=!done;
      if(done && !groups.length)setTimeout(()=>{if(version===waveVersion)waveRequest="";},30000);
      waveGroups=groups;
      const last=waveQueueSnapshot;
      // Preserve the playing track and never overwrite a manually edited queue.
      const untouched=state.waveActive && last && state.queue.length===last.length &&
        state.queue.every((t,i)=>t===last[i]);
      const count=rebuildWave(null,true);
      if(untouched && count){
        const prefix=state.queue.slice(0,state.currentIdx+1);
        const played=new Set(prefix.map(Wave.recordingKey));
        state.queue=[...prefix,...state.lists.wave.filter(t=>!played.has(Wave.recordingKey(t)))];
        waveQueueSnapshot=state.queue.slice();renderQueue();
      }
    });
  },200);
}
function rebuildWave(previous=null,fromNetwork=false){
  const usable=window.MobileAudio?fullSource:recommendationPlayable;
  const personal=uiSettings.personalization!==false;
  const signals=personal?Wave.signals(state,waveSession):{history:[],liked:[],likedArtists:[],listens:{},playlists:[]};
  if(personal && !fromNetwork && !window.MobileAudio)requestDiscovery(signals);
  waveInputs=waveSources();
  const skips=personal?waveSkips:emptySkips;
  const filter=window.MobileAudio?null:Listening.filter(signals);
  const groups=waveGroups.map(g=>({...g,tracks:g.tracks.filter(t=>usable(t) && (!filter || filter.accept(t)))}));
  const fresh=personal?Wave.discover(groups,signals,state.localTracks,state.current,skips,previousWave,state.waveSalt,filter?.mood?60:18):[];
  const pools=[state.localTracks,state.lists.chart,
    !personal || previousSearch===state.lists.search?[]:state.lists.search,
    !personal || previousArtist===state.lists.artist?[]:state.lists.artist||[],
    ...signals.playlists.map(p=>p.tracks)];
  const real=pools.some(pool=>pool.some(t=>usable(t) && t.source!=="demo")) ||
    [...signals.history,...signals.liked].some(t=>usable(t) && t.source!=="demo");
  if(!real && !window.MobileAudio) pools.push(DEMO);
  const newIds=new Set(fresh.map(Wave.recordingKey));
  const limit=filter?.mood?60:18;
  const fallback=fresh.length>=limit?[]:Wave.choose({...signals,pools,salt:state.waveSalt,current:state.current,size:limit-fresh.length,
    bonus:filter?.bonus,playable:t=>usable(t) && (!filter || filter.accept(t)) && !newIds.has(Wave.recordingKey(t)) && !skips.has(Wave.identity(t)) && (!real || t.source!=="demo")});
  const items=[...fresh,...fallback];
  if(filter?.mood)items.sort((a,b)=>filter.bonus(b)-filter.bonus(a)).splice(18);
  if(previous && items.length>1 && Wave.identity(items[0])===Wave.identity(previous))items.push(items.shift());
  state.lists.wave=items;
  if(window.MobileAudio)updateRecentVisibility();
  $("#mixCount").textContent=items.length?items.length+" "+(items.length===1?"трек":items.length<5?"трека":"треков"):"";
  const row=$("#waveGrid");
  const demoMix=items.length>0 && items.every(t=>t.source==="demo");
  row.classList.toggle("demo-mix",demoMix);
  const chartIds=new Set(state.lists.chart.map(key));
  const chartMix=items.length>0 && items.every(t=>chartIds.has(key(t)));
  row.classList.toggle("chart-mix",chartMix);
  $("#chartGrid").hidden=$("#chartGrid").previousElementSibling.hidden=chartMix;
  $("#mixKind").textContent=demoMix?"Демо SoundHelix":chartMix?(window.MobileAudio?"Из чарта Audius":"Из чарта Deezer"):personal?"Персональный микс":"Подборка дня";
  $("#demoGrid").hidden=$("#demoGrid").previousElementSibling.hidden=demoMix;
  $("#mixTools h2").textContent=fresh.length?"Открытия для вас":demoMix?"Знакомство с плеером":"В этой волне";
  row.innerHTML=items.map((t,i)=>trackCard(t,"wave",i)).join("");
  const names=[...new Set([...signals.likedArtists.map(artist=>({artist})),...signals.history.slice(0,4),...signals.liked.slice(0,6),...signals.playlists.flatMap(p=>p.tracks.slice(0,2))]
    .map(t=>t.artist).filter(a=>a && a!=="Локальный файл" && a!=="SoundHelix Ensemble" && a!=="SoundHelix"))];
  $("#waveSummary").textContent=!personal?"Подборка без учёта вашей истории и лайков.":fresh.length
    ? "Новых треков: "+fresh.length+" из "+items.length+". По вашей истории и отметкам «Нравится»."
    : discoveryPending?"Ищем похожие треки в каталогах…":names.length
    ? "Вдохновили: "+names.slice(0,2).map(s=>s.slice(0,30)).join(", ")+"."
    : waveSession?"Начинаем с чистого листа. Слушайте музыку и ставьте лайки, чтобы настроить Волну.":"Подборка меняется с каждым прослушиванием и лайком.";
  if(demoMix && personal && !waveSession)$("#waveSummary").textContent="Отмечайте любимые треки, чтобы настроить подборку под себя.";
  if(!items.length)row.innerHTML='<div class="empty" role="status">Пока нет доступных треков. <button class="text-link" data-action="browse" data-target="local">Добавить файлы</button></div>';
  $("#wavePlayBtn").disabled=!items.length && !discoveryPending;
  if(!window.MobileAudio)Listening.home(signals,items,filter);
  updateWaveButton();
  refreshPlayingMarks();
  return fresh.length;
}
function updateWaveButton(){
  Studio.sync();
  const pause=state.waveActive && state.playing;
  $("#wavePlayBtn").classList.toggle("is-playing",pause);
  $("#wavePlayText").textContent=pause ? "Пауза" : state.waveActive && state.current ? "Продолжить" : "Слушать";
}
let startTicket=0;
async function startWave(waveOrigin=null){
  const ticket=++startTicket, seq=playSequence, version=waveVersion;
  // Give matching recordings a head start on a cold launch, with a bounded offline fallback.
  const wait=discoveryPending && !state.lists.wave[0]?.local;
  if(wait){
    $("#wavePlayText").textContent="Подбираем…";
    for(let i=0;i<50 && discoveryPending && !waveGroups.some(g=>g.tracks.length);i++){
      await new Promise(resolve=>setTimeout(resolve,100));
      if(ticket!==startTicket || seq!==playSequence || version!==waveVersion)return;
    }
  }
  updateWaveButton();
  if(!state.lists.wave.length){
    setPlayingUI(false);
    toast("Для волны пока нет доступных треков.");
    return;
  }
  return playFromList(state.lists.wave,0,null,false,null,waveOrigin);
}
$("#wavePlayBtn").onclick=()=>state.waveActive && state.current ? togglePlay() : startWave();
$("#waveRefresh").onclick=()=>{
  const playing=state.waveActive && state.playing;
  rotateWave();state.waveActive=false;
  rebuildWave();
  const grid=$("#waveGrid"); grid.scrollLeft=0;
  if (!motionLimited()) $("#waveRefresh svg").animate([{transform:"rotate(0deg)"},{transform:"rotate(360deg)"}],{duration:540,easing:"ease-out"});
  if (playing) startWave();
};
for(const grid of $$(".track-grid")){
  const arrows=grid.previousElementSibling.querySelector(".rail-arrows");
  const [back,next]=arrows.children;
  const syncArrows=()=>{
    if(!grid.clientWidth)return;
    const end=grid.scrollWidth-grid.clientWidth;
    arrows.style.visibility=end>1?"visible":"hidden";
    back.disabled=grid.scrollLeft<=1;
    next.disabled=grid.scrollLeft>=end-1;
  };
  for(const button of [back,next]){
    button.onclick=()=>grid.scrollBy({left:button.dataset.scroll*grid.clientWidth*.8,behavior:motionLimited()?"instant":"smooth"});
  }
  grid.addEventListener("scroll",syncArrows,{passive:true});
  new ResizeObserver(syncArrows).observe(grid);
  new MutationObserver(syncArrows).observe(grid,{childList:true});
}

async function importLibrary(event){
  const file=event.target.files[0]; event.target.value="";
  if (!file) return;
  try {
    if (file.size>12*1024*1024) throw Error();
    const data=JSON.parse(await file.text());
    if (!["maclourier-library-1","jirsquad-library-1"].includes(data.format) || ![data.liked,data.history,data.playlists].every(Array.isArray)) throw Error();
    function sanitize(t){
      if (!t || typeof t.source!=="string" || !Object.hasOwn(SRC_LABEL,t.source) || !t.id || typeof t.title!=="string") return null;
      const clean={source:t.source,id:String(t.id),title:t.title, artist:String(t.artist||""),album:String(t.album||""),
        platform:Object.hasOwn(SRC_LABEL,t.platform)?t.platform:null, duration:Math.max(0,+t.duration||0),
        local:t.source==="local",cover:MusicIndex.importedCover(t.cover),
        preview:t.source!=="local" && /^https:\/\//.test(t.preview)?String(t.preview):""};
      if (clean.source==="spotify" && /^spotify:track:[A-Za-z0-9]{22}$/.test(t.uri)){
        clean.uri=t.uri;clean.publicLink=!!t.publicLink;
      }
      if(catalogOnly(clean) || clean.source==="spotify")clean.preview="";
      if (clean.source==="soundcloud" && /^sc\d+$/.test(clean.id)) clean.preview="/api/sc/stream/"+clean.id.slice(2);
      return clean;
    }
    const merge=(existing, incoming)=>{
      const ids=new Set(existing.map(key));
      return [...existing,...incoming.map(sanitize).filter(t=>t && !ids.has(key(t)) && ids.add(key(t)))];
    };
    const nextLiked=merge(state.liked,data.liked), nextHistory=merge(state.history,data.history).slice(0,60);
    const nextPlaylists=state.playlists.slice();
    for(const entry of data.playlists) {
      if(!entry || !Array.isArray(entry.tracks) || typeof entry.name!=="string" || !entry.name.trim()) continue;
      if(nextPlaylists.some(p=>String(p.id)===String(entry.id) || (entry.spotifyId && entry.spotifyId===p.spotifyId)))continue;
      nextPlaylists.push({id:String(entry.id||crypto.randomUUID()),name:entry.name,spotifyId:entry.spotifyId?String(entry.spotifyId):null,
                          tracks:merge([],entry.tracks)});
    }
    const old=["nw_liked","nw_history","nw_playlists"].map(k=>[k,localStorage.getItem(k)]);
    try{
      localStorage.setItem("nw_liked",MusicIndex.serialize(nextLiked));
      localStorage.setItem("nw_history",MusicIndex.serialize(nextHistory));
      localStorage.setItem("nw_playlists",MusicIndex.serialize(nextPlaylists));
    } catch(e) {
      for(const [k,v] of old) if(v===null) localStorage.removeItem(k); else localStorage.setItem(k,v);
      throw e;
    }
    if(waveSession){
      for(const t of nextLiked.slice(state.liked.length))Wave.mark(waveSession,"likes",key(t));
      for(const p of nextPlaylists.slice(state.playlists.length))Wave.listChanges(waveSession,p);
      persistWaveSession();
    }
    state.liked=nextLiked;state.history=nextHistory;state.playlists=nextPlaylists;
    refreshTrackViews();rebuildWave();toast("Медиатека добавлена. Локальные файлы выберите заново.");
  } catch(e) { toast("Не удалось перенести медиатеку. Проверьте файл JSON и свободное место."); }
}

/* ---------- Индикатор уровня и реакция обложек на бас ---------- */
const mini=$("#miniViz"), mctx=mini.getContext("2d");
let miniVisible=false;
new ResizeObserver(([entry])=>{miniVisible=entry.contentRect.width>0;}).observe(mini);
const vizData=new Uint8Array(1024), reduceMotion=matchMedia("(prefers-reduced-motion: reduce)");
let vizFrame=0, vizTimer=0;
function motionLimited(){return !!uiSettings.game || uiSettings.motion==="off" || reduceMotion.matches;}
function drawViz(ts){
  if(Score.sleeping() || motionLimited() || !state.playing || state.sdkActive)return;
  if(!Score.sample(ts)){Lyrics.tick();vizFrame=requestAnimationFrame(drawViz);return;}
  const live=eqAnalyser && eqCtx?.state==="running" && !audio.muted && audio.volume>0;
  if(live)eqAnalyser.getByteFrequencyData(vizData);
  const visible=$("#view-home").classList.contains("active") && $("#main").scrollTop<440;
  Studio.beat(ts,live?vizData:null,eqCtx?.sampleRate,eqAnalyser?.fftSize,visible);
  Lyrics.spectrum(live?vizData:null);
  advanceJoined();
  if(miniVisible){
    mctx.clearRect(0,0,mini.width,mini.height);
    if(live){
      mctx.fillStyle=Studio.secondary();
      for(let i=0;i<7;i++){
        const height=3+15*vizData[2+i*i]/255;
        mctx.fillRect(1+5*i,(mini.height-height)/2,3,height);
      }
    }
  }
  drawWave();
  vizFrame=requestAnimationFrame(drawViz);
}
function restartVisuals(){
  cancelAnimationFrame(vizFrame);clearInterval(vizTimer);
  vizFrame=vizTimer=0;
  Score.reset();
  Lyrics.spectrum(null);
  const staticFrame=Score.sleeping() || motionLimited();
  // Media3 supplies progress events, but no PCM for the desktop visualizer.
  const reactive=state.playing && !staticFrame && !state.sdkActive && !window.MobileAudio;
  if(!reactive){
    Studio.clearBeat(!staticFrame);
    mctx.clearRect(0,0,mini.width,mini.height);
  }
  document.body.classList.toggle("score-locked",!!(state.playing && state.sdkActive));
  if(Score.sleeping())return;
  drawWave();
  if(reactive)vizFrame=requestAnimationFrame(drawViz);
  // A restricted SDK provides state and progress, not PCM. Don't manufacture bars.
  if(state.sdkActive && state.playing)vizTimer=setInterval(drawWave,250);
}
reduceMotion.addEventListener("change",restartVisuals);
/* ---------- Глобальная обработка кликов по трекам ---------- */
document.addEventListener("click", e=>{
  const bg = e.target.closest('[data-action="close-modal-bg"]');
  if(bg && e.target===bg){ closeModal(); return; }
  const el = e.target.closest("[data-action]"); if(!el) return;
  const a = el.dataset.action, list = state.lists[el.dataset.list] || [];
  const idx = +el.dataset.idx;
  const track = list[idx];
  if(!window.MobileAudio && track && a.startsWith("listen-")){Listening.action(a,track);return;}
  if(a==="browse"){ $(`[data-view="${el.dataset.target}"]`).click();return; }
  if(a==="revise-search"){
    const input=$("#searchInput");input.focus();input.select();return;
  }
  if(a==="reset-library"){
    $("#librarySource").value="all";$("#librarySearch").value="";
    renderUnified();$("#librarySearch").focus();return;
  }
  if(a==="create-first"){ $("#newPlaylistBtn").click();return; }
  if(a==="album" && track){Collection.openAlbum(track,list);return;}
  if(a==="artist"){Collection.openArtist(el.dataset.artist);return;}
  if(a==="recording-source" && track){recordingMenu(track,list,idx);return;}
  if(a==="more"){
    const rect=el.getBoundingClientRect();
    trackMenu(el.closest(".track-row"),rect.left,rect.bottom+4);return;
  }
  if(a==="remove-queue" && track && idx!==state.currentIdx){
    state.queue.splice(idx,1);
    if(idx<state.currentIdx)state.currentIdx--;
    if(!window.MobileAudio)Listening.snapshot();
    failedIndices.clear();renderQueue();return;
  }
  if(a==="row-play"){
    if(e.target.closest("a,.brand-badge")) return;
    if(track?.local && !fullSource(track)){
      toast("Выберите исходный файл или папку, чтобы восстановить доступ.");
      switchView("local");return;
    }
    if(state.current && track && key(state.current)===key(track) && state.queue[state.currentIdx] && (list!==state.queue || idx===state.currentIdx)){
      togglePlay(); return;
    }
    if(track) playFromList(list, idx);
  }
  else if(a==="like"){ e.stopPropagation(); if(track) toggleLike(track,el); }
  else if(a==="add"){ e.stopPropagation(); if(track) openAddToPlaylist(track); }
  else if(a==="queue-add"){ e.stopPropagation(); if(track){ if(state.queue.length && state.queue.every(t=>(track.source==="spotify" && !track.publicLink)!==(t.source==="spotify" && !t.publicLink))){toast("У Spotify отдельная очередь. Сначала включите трек нужного источника.");return;} state.queue.push(track); if(!window.MobileAudio)Listening.snapshot();renderQueue(); toast("Добавлено в очередь"); } }
  else if(a==="open-playlist"){ state.currentPlaylistId = idx; renderUserLists(); switchView("playlist"); }
  else if(a==="add-to-playlist"){
    const p = state.playlists[idx], t = state.pendingAddTrack;
    if(p && t && !p.tracks.some(x=>key(x)===key(t))){ 
      if((p.spotifyId || p.tracks.length) && (p.spotifyId || p.tracks.some(x=>x.source==="spotify")?true:false)!==(t.source==="spotify")){
        toast("Для Spotify используйте отдельный плейлист.");return;
      }
      if(p.spotifyAuto){p.spotifyAuto=false;toast("Автообновление отключено, чтобы сохранить ваши изменения.");}
      if(p.publicUrl)p.edited=true;
      p.tracks.push(t);
      if(waveSession && !waveSession.lists.includes(String(p.id))){Wave.mark(waveSession,"additions",Wave.addedKey(p.id,t));persistWaveSession();}
      persistUser(); renderUserLists(); rebuildWave(); toast(`В плейлисте «${p.name}»`); }
    else toast("Трек уже в этом плейлисте");
  }
  else if(a==="new-playlist"){
    showModal(`<h3>Новый плейлист</h3><input id="plNameInput" class="text-input" aria-label="Название плейлиста" placeholder="Название плейлиста">
      <div class="row"><button class="btn-ghost" data-action="close-modal">Отмена</button>
      <button class="btn-primary" data-action="create-playlist-confirm">Создать</button></div>`);
  }
  else if(a==="create-playlist-confirm"){
    const name = $("#plNameInput")?.value || "Мой плейлист";
    const i = createPlaylist(name);
    if(state.pendingAddTrack){ state.playlists[i].tracks.push(state.pendingAddTrack); persistUser(); renderUserLists(); rebuildWave(); toast("Плейлист создан, трек добавлен"); }
    closeModal();
  }
  else if(a==="delete-playlist-confirm"){
    if(waveSession){const p=state.playlists[state.currentPlaylistId];Wave.mark(waveSession,"lists",String(p.id),false);
      const prefix=JSON.stringify([String(p.id)]).slice(0,-1)+",";
      waveSession.additions=waveSession.additions.filter(x=>!x.startsWith(prefix));persistWaveSession();}
    state.playlists.splice(state.currentPlaylistId,1); state.currentPlaylistId=null;
    persistUser(); renderUserLists(); closeModal(); switchView("home"); toast("Плейлист удалён");
  }
  else if(a==="close-modal"){ closeModal(); }
});
document.addEventListener("keydown", e=>{
  if(e.key==="Enter" && e.target.id==="plNameInput" && !e.isComposing){
    e.preventDefault();$('[data-action="create-playlist-confirm"]')?.click();
  }
  if(e.key!=="Escape" || $("dialog[open],:popover-open"))return;
  if($("#fsView").classList.contains("with-queue"))showStageQueue(false);
  else if(!$("#fsView").classList.contains("hidden"))closeFs();
  else if($("#queueDrawer:not(.hidden),#eqPanel:not(.hidden)"))closePlayerPanel();
  else if(!$("#deckPreview").hidden){$("#deckToggle").click();$("#deckToggle").focus();}
});

/* ---------- Горячие клавиши ---------- */
document.addEventListener("keydown", e=>{
  if(e.defaultPrevented || e.isComposing || $("dialog[open]"))return;
  const tag = (e.target.tagName||"").toUpperCase();
  if(e.target===vol && e.code==="KeyM" && !e.ctrlKey && !e.altKey && !e.metaKey){
    if(!e.repeat)$("#muteBtn").click();
    return;
  }
  if(tag==="INPUT"||tag==="TEXTAREA"||tag==="SELECT"||e.target.isContentEditable){
    if(e.key==="Escape") e.target.blur();
    return;
  }
  if((e.key==="Enter" || e.key===" ") && e.target.matches(".track-card,.track-row")){
    e.preventDefault(); e.target.click();return;
  }
  if(e.key===" " && tag==="BUTTON") return;
  if(e.ctrlKey && e.key==="ArrowRight"){ next(true); return; }
  if(e.ctrlKey && e.key==="ArrowLeft"){ prev(); return; }
  switch(e.key){
    case " ": e.preventDefault(); togglePlay(); break;
    case "ArrowRight": { const p=getProgress(); if(p.dur) seekToRatio(Math.min(1,(p.cur+10)/p.dur)); } break;
    case "ArrowLeft": { const p=getProgress(); if(p.dur) seekToRatio(Math.max(0,(p.cur-10)/p.dur)); } break;
    case "ArrowUp": e.preventDefault(); vol.value = Math.min(100, +vol.value+10); vol.dispatchEvent(new Event("input")); break;
    case "ArrowDown": e.preventDefault(); vol.value = Math.max(0, +vol.value-10); vol.dispatchEvent(new Event("input")); break;
    case "m": case "ь": $("#muteBtn").click(); break;
    case "s": case "ы": $("#shuffleBtn").click(); break;
    case "l": case "д": if(state.current) toggleLike(state.current); break;
  }
});

/* ---------- Прокси аудио (для эквалайзера) и сам эквалайзер ---------- */
function audioUrlForTrack(t){
  if(!t || !t.preview) return "";
  if(t.source==="local") return t.preview;
  if(t.preview.startsWith("/")) return t.preview;
  if(location.origin.startsWith("http") && /^https?:\/\//.test(t.preview) && !t.preview.includes(location.host))
    return location.origin + "/api/proxy?u=" + encodeURIComponent(t.preview);
  return t.preview;
}
const EQ_BANDS = [
  {freq:100, type:"lowshelf", label:"Низкие"},
  {freq:250, type:"peaking", label:"Нижние средние"},
  {freq:1000, type:"peaking", label:"Средние"},
  {freq:4000, type:"peaking", label:"Верхние средние"},
  {freq:10000, type:"highshelf", label:"Высокие"},
];
const EQ_PRESETS = [
  {id:"flat", name:"Без изменений", gains:[0,0,0,0,0], desc:"Плоская характеристика — звук как в оригинале, эквалайзер выключен."},
  {id:"rock", name:"Rock / Metal", gains:[4,-2,3,5,2], desc:"Выделяет электрогитары и ударные, добавляет агрессии. Низкие +4, нижние средние −2, средние +3, верхние средние +5, высокие +2."},
  {id:"hiphop", name:"Hip-Hop / EDM", gains:[8,2,-3,1,4], desc:"Максимальный бас и чистые высокие без «каши». Низкие +8, нижние средние +2, средние −3, верхние средние +1, высокие +4."},
  {id:"pop", name:"Pop / Top 40", gains:[2,-1,4,2,3], desc:"Яркий вокал поверх бита. Низкие +2, нижние средние −1, средние +4, верхние средние +2, высокие +3."},
  {id:"acoustic", name:"Acoustic / Classical", gains:[0,0,1,1,2], desc:"Естественное и ровное звучание: средние +1, верхние средние +1, высокие +2 для «воздуха» скрипок и гитар."},
  {id:"jazz", name:"Jazz / Blues", gains:[3,2,1,-1,1], desc:"Тёплый мягкий звук, меньше резкости духовых. Низкие +3, нижние средние +2, средние +1, верхние средние −1, высокие +1."},
  {id:"earbuds", name:"Earbuds Boost", gains:[6,0,2,-2,-3], desc:"Для дешёвых вкладышей: компенсирует отсутствие баса и резкость высоких. Низкие +6, средние +2, верхние средние −2, высокие −3."},
  {id:"car", name:"Car Audio", gains:[5,-2,3,2,4], desc:"Перебивает шум дороги и возвращает проваленные средние частоты. Низкие +5, нижние средние −2, средние +3, верхние средние +2, высокие +4."},
  {id:"night", name:"Night Mode", gains:[5,0,2,2,3], desc:"Для тихих ночных сессий: бас и высокие +5/+3, средние и верхние средние +2 — звук не «проваливается» на низкой громкости."},
  {id:"voice", name:"Voice Boost (подкасты)", gains:[-6,-4,4,5,-2], desc:"Убирает гул, речь максимально разборчива. Низкие −6, нижние средние −4, средние +4, верхние средние +5, высокие −2."},
  {id:"lofi", name:"Lo-Fi / Vintage", gains:[-2,3,2,-4,-8], desc:"Приглушённое ретро-звучание старой кассеты. Низкие −2, нижние средние +3, средние +2, верхние средние −4, высокие −8."},
  {id:"live", name:"Live Concert", gains:[4,-2,-1,2,5], desc:"Ощущение большого зала: низкие +4, высокие +5 при слегка проваленной середине."},
  {id:"basshead", name:"Basshead", gains:[10,6,-4,0,2], desc:"Сабвуфер на максимум для рэпа и дабстепа. Низкие +10, нижние средние +6, средние −4, высокие +2."},
];
let eqCtx = null, eqFilters = [], eqAnalyser = null, eqInputGain = null;
let eqPresetId = LS.get("nw_eq_preset", "flat");
let eqGains = LS.get("nw_eq_gains", [0,0,0,0,0]);
const validGains=value=>Array.isArray(value) && value.length===EQ_BANDS.length ?
  value.map(v=>Number.isFinite(v)?Math.max(-12,Math.min(12,v)):0) : EQ_BANDS.map(()=>0);
eqGains=validGains(eqGains);
const preampValue=v=>Number.isFinite(v)?Math.max(-18,Math.min(6,v)):0;
let eqPreamp=preampValue(LS.get("nw_eq_preamp",0)), eqProtect=LS.get("nw_eq_protect",true)!==false;
const named=LS.get("nw_eq_custom",[]);
let eqNamed=(Array.isArray(named)?named:[]).filter(p=>p && typeof p.name==="string" && /^user-[a-f\d-]{36}$/i.test(p.id))
  .slice(0,12).map(p=>({id:p.id,name:p.name.slice(0,44),gains:validGains(p.gains),preamp:preampValue(p.preamp)}));
function eqIsFlat(){return eqPreamp===0 && eqGains.every(v=>Math.abs(v)<.01);}
function persistEq(){
  LS.set("nw_eq_preset",eqPresetId);LS.set("nw_eq_gains",eqGains);
  LS.set("nw_eq_preamp",eqPreamp);LS.set("nw_eq_protect",eqProtect);
}
function eqProfile(){return [...EQ_PRESETS,...eqNamed];}

let fxState=AudioEffects.settings(LS.get("nw_fx",{}));
let fxGraph=null,fxUnavailable=false;
function applyFx(){fxGraph?.set(fxState);}
function persistFx(){LS.set("nw_fx",fxState);}
function initFxUi(){
  for(const [enabled,id,level] of [["mode8d","fx8d","depth8d"],["reverb","fxReverb","reverbMix"]]){
    const toggle=$("#"+id),slider=$("#"+level),label=$("#"+level+"Value");
    function refresh(){
      toggle.checked=fxState[enabled];slider.value=fxState[level];
      label.textContent=slider.value+"%";
      slider.setAttribute("aria-valuetext",slider.value+" процентов");
      slider.closest(".effect-block").classList.toggle("engaged",toggle.checked);
      paintRange(slider);
    }
    function commit(){
      refresh();persistFx();ensureEqGraph();applyFx();updateEqNote();
    }
    toggle.onchange=()=>{
      fxState[enabled]=toggle.checked;
      if(toggle.checked && !fxState[level])fxState[level]=AudioEffects.settings()[level];
      commit();
    };
    slider.oninput=()=>{
      fxState[level]=+slider.value;
      fxState[enabled]=fxState[level]>0;
      commit();
    };
    refresh();
  }

}
function applyUi(){
  Cinema.preferences();
  Studio.appearance();
  document.body.classList.toggle("game-mode", !!uiSettings.game);

  $("#gameMode").checked=!!uiSettings.game;
  $("#gameStatus").textContent=uiSettings.game?"Включён · облегчённая отрисовка":"Выключен";
  show("#gamePill",!!uiSettings.game);
  restartVisuals();

  Atlas.sync();
}
function persistUi(){
  // Retain dormant legacy choices so downgrading to 4.0 does not erase the user's layout.
  LS.set("nw_ui",Focus.persistable(uiSettings,savedUI));
}
// Old wallpaper data remains untouched in the previous profile.
function initUi(){
  LocalPlayback.init();
  window.addEventListener("pagehide",()=>LocalPlayback.save(true));
  const gapless=$("#gaplessWav"),fade=$("#crossfadeWav"),length=$("#crossfadeLength");
  function paintTransitions(){
    fade.checked=uiSettings.crossfade===true;
    gapless.checked=uiSettings.gapless===true&&!fade.checked;
    length.disabled=!fade.checked;length.value=crossfadeDuration();
    const label=length.value.replace(".",",")+" с";
    $("#crossfadeValue").textContent=label;
    length.setAttribute("aria-valuetext",label);
    paintRange(length);
  }
  gapless.onchange=()=>{
    uiSettings.gapless=gapless.checked;
    if(gapless.checked)uiSettings.crossfade=false;
    paintTransitions();persistUi();reconcileJoined();
  };
  fade.onchange=()=>{
    uiSettings.crossfade=fade.checked;
    if(fade.checked)uiSettings.gapless=false;
    paintTransitions();persistUi();reconcileJoined();
  };
  length.oninput=()=>{
    uiSettings.crossfadeSeconds=+length.value;paintTransitions();persistUi();
  };
  paintTransitions();
  const personal=$("#wavesPersonal"),online=$("#waveOnline");
  personal.checked=uiSettings.personalization!==false;
  online.checked=uiSettings.waveOnline;
  online.disabled=!personal.checked;
  personal.onchange=()=>{
    uiSettings.personalization=personal.checked;online.disabled=!personal.checked;
    persistUi();clearDiscovery();rebuildWave();
  };
  $("#clearHistoryBtn").onclick=()=>{
    if(!state.history.length){toast("История уже пуста");return;}
    showModal('<h3>Очистить историю?</h3><p>Удалятся записи о прослушивании в MACLOURIER и их счётчики. Лайки и плейлисты останутся.</p>'+
      '<div class="row"><button class="btn-ghost" data-action="close-modal">Отмена</button><button id="confirmHistory" class="btn-primary">Очистить</button></div>');
    $("#confirmHistory").onclick=()=>{
      const keys=["nw_history","nw_listens"], saved=keys.map(k=>[k,localStorage.getItem(k)]);
      try{localStorage.setItem(keys[0],"[]");localStorage.setItem(keys[1],"{}");}
      catch{
        for(const [k,v] of saved)try{if(v===null)localStorage.removeItem(k);else localStorage.setItem(k,v);}catch{}
        toast("Историю не удалось очистить");return;
      }
      LS.set("nw_resume",null);
      if(!window.MobileAudio)Listening.clearResume();
      state.history=[];state.listens={};clearDiscovery();renderUserLists();rebuildWave();closeModal();
      $("#historyList [data-action=browse]").focus({preventScroll:true});toast("История очищена");
    };
    $('#modalRoot [data-action="close-modal"]').focus();
  };
  online.onchange=()=>{
    uiSettings.waveOnline=online.checked;persistUi();clearDiscovery();rebuildWave();
  };
  const tray=$("#trayEnabled");
  tray.checked=uiSettings.tray;
  async function applyTray(){
    tray.disabled=true;
    try{
      const enabled=await desktop("tray",{enabled:tray.checked});
      tray.checked=uiSettings.tray=enabled;persistUi();if(enabled)syncTrayTrack(true);
    }catch{tray.checked=false;toast("Не удалось включить значок в трее.");}
    finally{tray.disabled=false;}
  }
  tray.onchange=applyTray;applyTray();
  $("#coverBackground").checked=uiSettings.coverBackground===true;
  $("#coverBackground").onchange=e=>{
    uiSettings.coverBackground=e.target.checked;
    persistUi();
    syncTrackBackdrop();
  };
  syncTrackBackdrop();
  $("#autoFull").checked=uiSettings.autoFull;
  $("#autoFull").onchange=e=>{
    uiSettings.autoFull=e.target.checked;persistUi();refreshTrackViews();rebuildWave();
  };
  const toggleGame=enabled=>{uiSettings.game=enabled;persistUi();applyUi();};
  $("#gameMode").onchange=e=>toggleGame(e.target.checked);
  $("#gamePill").onclick=()=>toggleGame(false);
  $("#goLocal").onclick=()=>switchView("local");
  $("#goHistory").onclick=()=>switchView("history");
  $("#libraryImport").onclick=()=>$("#libraryFile").click();
  $("#libraryFile").onchange=importLibrary;
  applyUi();

}
function ensureEqGraph(){
  if(window.MobileAudio)return;
  if(eqCtx){ if(eqCtx.resume) eqCtx.resume().catch(()=>{}); return; }
  let srcNode=null;
  try{
    const AC = window.AudioContext || window.webkitAudioContext;
    if(!AC) return;
    eqCtx = new AC();
    LocalPlayback.attach(eqCtx);
    srcNode=eqCtx.createMediaElementSource(audio);
    eqAnalyser = eqCtx.createAnalyser();
    eqAnalyser.fftSize=2048;
    eqAnalyser.smoothingTimeConstant=.32;
    eqAnalyser.minDecibels=-90;eqAnalyser.maxDecibels=-10;
    eqFilters = EQ_BANDS.map(b=>{
      const f = eqCtx.createBiquadFilter();
      f.type = b.type; f.frequency.value = b.freq; f.Q.value = 0.9;
      return f;
    });
    eqInputGain=eqCtx.createGain();
    srcNode.connect(eqInputGain);
    let node = eqInputGain;
    eqFilters.forEach(f=>{ node.connect(f); node = f; });
    node.connect(eqAnalyser);
    fxGraph=AudioEffects.attach(eqCtx,eqAnalyser,eqCtx.destination);
    applyFx();applyEqGains(false);
    if(eqCtx.state==="suspended")eqCtx.resume().catch(()=>{});
  }catch(e){
    // If optional DSP is unavailable, preserve playback instead of a silent graph.
    if(srcNode){srcNode.disconnect();srcNode.connect(eqCtx.destination);}
    fxUnavailable=true;updateEqNote();
  }
}
function applyEqGains(ramp=true){
  const guard=AudioEffects.headroom(eqPreamp,eqGains,eqProtect);
  if(eqInputGain){
    if(ramp)eqInputGain.gain.setTargetAtTime(guard.gain,eqCtx.currentTime,.03);
    else eqInputGain.gain.value=guard.gain;
  }
  const input=$("#eqPreamp");
  if(input){input.value=eqPreamp;paintRange(input);$("#eqPreampValue").textContent=(eqPreamp>0?"+":"")+eqPreamp+" дБ";}
  $("#eqHeadroom").textContent=eqProtect?(guard.attenuation?" −"+guard.attenuation.toFixed(1)+" дБ":""): "";
  eqFilters.forEach((f,i)=>{
    const v = +eqGains[i] || 0;
    try{
      if(ramp && f.gain.setTargetAtTime) f.gain.setTargetAtTime(v, eqCtx.currentTime, 0.03);
      else f.gain.value = v;
    }catch{}
  });
  $$("#eqSliders .eq-band").forEach((band,i)=>{
    const input = band.querySelector("input"), val = band.querySelector(".val");
    if(input){ input.value = eqGains[i]; paintRange(input); }
    if(val) val.textContent = (eqGains[i] > 0 ? "+" : "") + eqGains[i];
  });
  updateEqNote();
}
function updateEqNote(){
  const el = $("#eqNote"); if(!el) return;
  const disabled=state.sdkActive || fxUnavailable || !(window.AudioContext||window.webkitAudioContext);
  for(const control of $$("#eqSliders input, #eqPresets button, .eq-effects input, .eq-setup input, .eq-setup button"))control.disabled=!!disabled;
  el.textContent=state.sdkActive?"Spotify управляет звуком отдельно. Эквалайзер, 8D и реверб здесь недоступны.":
    disabled?"Аудиоэффекты недоступны в этом режиме.":"8D лучше слышно в наушниках. Нулевой уровень отключает эффект.";
}
function renderEqPresets(){
  $("#eqPresets").innerHTML=eqProfile().map(p=>
    '<button class="chip '+(eqPresetId===p.id?'active':'')+'" data-eq-preset="'+esc(p.id)+'" title="'+esc(p.desc||p.name)+'" aria-pressed="'+(eqPresetId===p.id)+'">'+esc(p.name)+'</button>').join("");
  const cur=eqProfile().find(p=>p.id===eqPresetId);
  $("#eqPresetRemove").hidden=!eqNamed.some(p=>p.id===eqPresetId);
  $("#eqDesc").textContent = eqPresetId==="custom"
    ? "Свои настройки: двигайте ползунки полос. Значения в децибелах (дБ)."
    : (cur ? cur.desc||"Пользовательский пресет" : "");
}
function applyEqPreset(id){
  const p=eqProfile().find(x=>x.id===id);if(!p)return;
  eqPresetId=id;eqGains=[...p.gains];eqPreamp=p.preamp||0;
  persistEq(); ensureEqGraph(); applyEqGains(true); renderEqPresets();
}
function renderEqSliders(){
  $("#eqSliders").innerHTML = EQ_BANDS.map((b,i)=>`
    <div class="eq-band">
      <span class="val">${eqGains[i] > 0 ? "+" : ""}${eqGains[i]}</span>
      <div class="eq-slider-wrap"><input type="range" min="-12" max="12" step="1" value="${eqGains[i]}" data-eq-band="${i}" aria-label="${esc(b.label)}"></div>
      <label><span class="band-name">${esc(b.label)}</span><span class="band-freq">${b.freq >= 1000 ? (b.freq/1000) + " кГц" : b.freq + " Гц"}</span></label>
    </div>`).join("");
  $$("#eqSliders input[type=range]").forEach(inp=>{
    paintRange(inp);
    inp.addEventListener("input", ()=>{
      const i = +inp.dataset.eqBand;
      eqGains[i] = +inp.value;
      eqPresetId = "custom";
      persistEq(); ensureEqGraph(); applyEqGains(true); renderEqPresets();
    });
  });
}
function initEq(){
  renderEqPresets();renderEqSliders();
  $("#eqProtect").checked=eqProtect;applyEqGains(false);
  $("#eqPreamp").oninput=event=>{
    eqPreamp=preampValue(+event.target.value);
    eqPresetId="custom";persistEq();ensureEqGraph();applyEqGains();renderEqPresets();
  };
  $("#eqProtect").onchange=event=>{
    eqProtect=event.target.checked;persistEq();ensureEqGraph();applyEqGains();
  };
  $("#eqPresetSave").onclick=()=>{
    const field=$("#eqPresetName"),name=field.value.trim();
    if(!name){field.focus();return;}
    const same=eqNamed.find(p=>p.name.toLowerCase()===name.toLowerCase());
    if(!same && eqNamed.length>=12){toast("Можно сохранить до 12 пресетов.");return;}
    const id=same?.id||"user-"+crypto.randomUUID();
    eqNamed=[...eqNamed.filter(p=>p.id!==id),{id,name,preamp:eqPreamp,gains:[...eqGains]}];
    eqPresetId=id;LS.set("nw_eq_custom",eqNamed);persistEq();renderEqPresets();field.value="";
    toast("Пресет сохранён");
  };
  $("#eqPresetName").onkeydown=e=>{if(e.key==="Enter")$("#eqPresetSave").click();};
  $("#eqPresetRemove").onclick=()=>{
    eqNamed=eqNamed.filter(p=>p.id!==eqPresetId);
    eqPresetId="custom";LS.set("nw_eq_custom",eqNamed);persistEq();renderEqPresets();$("#eqPresetName").focus();
  };
  $("#eqBtn").addEventListener("click", ()=>{
    if(!$("#eqPanel").classList.contains("hidden"))return closePlayerPanel();
    setPlayerPanel("#eqPanel");ensureEqGraph();
    $("#eqPanel").scrollTop=0;$("#eqCloseBtn").focus({preventScroll:true});
  });
  $("#eqCloseBtn").addEventListener("click",closePlayerPanel);
  $("#eqPresets").addEventListener("click", e=>{
    const btn = e.target.closest("[data-eq-preset]"); if(!btn) return;
    applyEqPreset(btn.dataset.eqPreset);
  });
}

// Native account and device logic is in integrations.js.
/* ---------- Инициализация ---------- */
(function init(){
  $$(".nav-item").forEach(b=>{ if(!b.title) b.title = b.textContent.trim().replace(/\s+\d+$/,""); });
  Score.init();Studio.init();Cinema.init();Atlas.init();Collection.init();SpotifyHub.init();RecordFinder.init();initUnified();
  renderServices(); renderUserLists(); renderDemo(); updateNowPlaying(); renderQueue(); initFs();
  renderRows($("#searchResults"),[],"search");
  initEq(); initFxUi(); initUi();
  if(!window.MobileAudio){Listening.init();Workshop.init();}
  Signal.init();initIntegrations(); rebuildWave(); loadChart();
  const launch=$("#launch");
  if(launch && motionLimited())launch.remove();
  else if(launch){
    requestAnimationFrame(()=>{
      if(motionLimited())launch.remove();
      else launch.classList.add("ready");
    });
    launch.addEventListener("animationend",e=>{
      // Let the nested icon finish its events even if WebView2 coalesces frames.
      if(e.target===launch)requestAnimationFrame(()=>launch.remove());
    });
  }
})();
