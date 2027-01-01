"use strict";
// This bridge is provided only by the bundled WebView2 window.
const desktop = (() => {
  if(window.MobileAudio)return MobileAudio.request;
  const calls = new Map(), web = window.chrome?.webview;
  web?.addEventListener("message", event => {
    const {id, result, error} = event.data || {}, pending = calls.get(id);
    if (!pending) return;
    clearTimeout(pending.timer);
    calls.delete(id);
    if (error) pending.reject(new Error(error));
    else pending.resolve(result);
  });
  return (op, args = {}, timeout = 25000) => new Promise((resolve, reject) => {
    if (!web) return reject(new Error("Запустите MACLOURIER | МАКЛЮРЬЕР через start.bat или приложение Windows."));
    const id = crypto.randomUUID();
    const timer = setTimeout(() => {
      calls.delete(id);
      reject(new Error("Сервис не ответил вовремя. Повторите попытку."));
    }, timeout);
    calls.set(id, {resolve, reject, timer});
    web.postMessage({id, op, args});
  });
})();
let trendRequest;
function soundcloudTrends(refresh=false){
  if(!trendRequest){
    trendRequest=desktop("sc.trends",{refresh},12000)
      .catch(()=>({status:"network",tracks:[],updated:0,cached:false}))
      .finally(()=>{trendRequest=null;});
  }
  return trendRequest;
}
const remote = {
  connected:false,waiting:false,syncing:false,checking:false,config:{},account:false,epoch:0,
  access:null, device:"", refreshTimer:0, libraryStatus:"", issue:"", playbackHelp:""
};
const show = (sel, visible) => $(sel).classList.toggle("hidden", !visible);
function spotifyToken() { return remote.connected; }
function updateSpotifyUI() {
  const {connected,waiting,account,checking,syncing}=remote;
  const busy=waiting||checking||syncing;
  show("#spotifyConnectBtn",!waiting && !account);
  show("#spotifyCancelBtn",waiting);
  show("#spotifyCheckBtn",account && !waiting && !remote.config.reconnect);
  show("#spotifyRetryBtn",account && !waiting && (!connected || !!remote.issue));
  show("#spotifyDisconnectBtn",account && !waiting);
  show("#spotifyLibraryBtn",connected && !waiting);
  show("#spotifyDevices",connected && !waiting);
  $("#spotifyConnectBtn").disabled=!remote.config.spotifyClientId || busy;
  $("#spotifyRetryBtn").disabled=busy;
  $("#spotifyCheckBtn").disabled=busy;
  $("#spotifyLibraryBtn").disabled=busy;
  $("#spotifyLibraryBtn").textContent=syncing?"Синхронизация…":"Моя медиатека";
  $("#spotifyStatus").textContent=waiting?"Завершите вход в системном браузере.":
    checking?"Проверяем доступ к Spotify…":
    connected?remote.libraryStatus||"Доступ подтверждён. Для полных треков нужен Premium.":
    account?"Подключение не подтверждено.":
    remote.config.spotifyClientId?"Войдите для синхронизации и воспроизведения. Открытые ссылки доступны без входа.":"Подготавливаем вход…";
  const info=waiting?"Если браузер показывает Invalid redirect URI, владельцу приложения нужно добавить http://127.0.0.1:8765/callback в Spotify Dashboard.":
    remote.issue||remote.playbackHelp;
  $("#spotifyHelp").textContent=info;show("#spotifyHelp",!!info);
  SpotifyHub.account();
}
function openSpotifySettings() {
  switchView("spotify");
  $("#spotifyPanel").scrollIntoView({block:"center", behavior:motionLimited() ? "instant" : "smooth"});
}
function forgetSpotifyDevice(){
  clearInterval(remote.refreshTimer);
  if(state.sdkActive){activeSequence=-1;state.sdkActive=false;setPlayingUI(false);updateEqNote();}
  const device=sdkDevice;sdkDevice=null;sdkPromise=null;
  try{device?.disconnect();}catch{}
  state.spotifyDeviceId=null;state.spotifyPlayer=null;remote.device="";remote.access=null;
  $("#spotifyDevice").replaceChildren(new Option("Встроенный плеер",""));
}
async function checkSpotify(){
  if(!remote.account || remote.checking || remote.waiting)return false;
  const epoch=remote.epoch;
  remote.checking=true;remote.issue="";remote.playbackHelp="";updateSpotifyUI();
  try{
    // OAuth alone does not establish access to a Personal application.
    await spotifyApi("me");
    if(epoch!==remote.epoch)return false;
    remote.connected=true;remote.libraryStatus="";
    return true;
  }catch(e){
    if(epoch!==remote.epoch)return false;
    remote.connected=false;remote.issue=e.message;
    return false;
  }finally{
    if(epoch===remote.epoch){remote.checking=false;renderServices();rebuildWave();}
  }
}
async function startSpotifyLogin(){
  if(remote.waiting || remote.checking || remote.syncing || !remote.config.spotifyClientId)return;
  remote.waiting=true;remote.issue="";remote.playbackHelp="";updateSpotifyUI();
  try{
    await desktop("spotify.login",{},205000);
    SpotifyHub.detach();
    remote.epoch++;forgetSpotifyDevice();remote.waiting=false;
    remote.account=true;remote.connected=false;remote.config.reconnect=false;
    if(await checkSpotify()){
      toast("Spotify подключён");
      refreshSpotifyDevices().catch(()=>{});
    }
  }catch(e){remote.issue=e.message;}
  finally{remote.waiting=false;renderServices();rebuildWave();}
}
async function ensureSpotifyToken(force=false){
  if (!remote.connected) return null;
  if (!remote.access) {
    const epoch=remote.epoch;
    const request=desktop("spotify.token",{force})
      .then(token=>epoch===remote.epoch && remote.connected?token:null)
      .finally(()=>{if(remote.access===request)remote.access=null;});
    remote.access=request;
  }
  return remote.access;
}
function spotifyRequest(args){return desktop("spotify.api",args,56000);}
function spotifyProblem(status,reason,path){
  if(status===403 && reason==="allowlist")
    return "Этот аккаунт не добавлен в Spotify Dashboard → User Management. Попросите владельца добавить его, затем нажмите «Проверить доступ».";
  if(status===403 && reason==="scope")return "Spotify не выдал нужные разрешения. Войдите заново и подтвердите доступ.";
  if(status===403 && reason==="premium")return "Для воспроизведения на этом аккаунте нужен Spotify Premium.";
  if(status===403 && path==="/v1/me")return "Spotify запретил доступ. Владелец приложения должен проверить User Management и активную подписку Premium.";
  return ({0:"Spotify не отвечает. Проверьте сеть и нажмите «Проверить доступ».",
    401:"Сеанс Spotify истёк. Нажмите «Войти заново».",
    403:"Spotify ограничил действие. Проверьте права на плейлист или Premium для воспроизведения.",
    404:path.startsWith("/v1/me/player")?"Устройство Spotify недоступно. Запустите Spotify, затем нажмите «Найти устройства».":"Трек или плейлист Spotify недоступен.",
    429:"Лимит запросов Spotify. Повторите позже."})[status]||"Spotify: ошибка "+status+". Повторите попытку.";
}
async function spotifyApi(path,opts={}){
  const endpoint=new URL(path,"https://api.spotify.com/v1/");
  if(endpoint.origin!=="https://api.spotify.com" || !endpoint.pathname.startsWith("/v1/"))throw new Error("Неверный адрес Spotify.");
  if(!remote.account || (!remote.connected && endpoint.pathname!=="/v1/me"))throw new Error("Сначала подключите Spotify.");
  const epoch=remote.epoch;
  const result=await spotifyRequest({path:endpoint.pathname+endpoint.search,method:opts.method||"GET",body:opts.body||""});
  if(epoch!==remote.epoch)throw new Error("Spotify отключён.");
  if(result.status<200 || result.status>=300){
    const message=spotifyProblem(result.status,result.reason,endpoint.pathname);
    if(result.status===401 || result.reason==="allowlist" || result.reason==="scope"){
      remote.connected=false;remote.issue=message;
      forgetSpotifyDevice();updateSpotifyUI();
    }
    throw Object.assign(new Error(message),{status:result.status});
  }
  return result.data??null;
}
function mapSpotifyTrack(d){
  if (!d?.id || !d.name || d.is_local || (d.type && d.type!=="track")) return null;
  const artist=(d.artists||[]).map(a=>a.name).join(", ");
  return {id:"sp"+d.id, source:"spotify", platform:"spotify", title:d.name, artist, album:d.album?.name||"",
    cover:d.album?.images?.[1]?.url||d.album?.images?.[0]?.url||"", duration:Math.round((d.duration_ms||0)/1000),
    preview:"", uri:d.uri||("spotify:track:"+d.id),
    external:{spotify:"https://open.spotify.com/track/"+encodeURIComponent(d.id)}};
}
async function searchSpotify(query,offset=0,onArtists=null) {
  if (!remote.connected) return [];
  const type=onArtists?"track,artist":"track";
  const page=await spotifyApi("search?type="+type+"&limit=10&offset="+offset+"&q="+encodeURIComponent(query));
  if(onArtists)onArtists((page?.artists?.items||[]).filter(a=>a?.name).map(a=>({
    name:a.name,source:"spotify",photo:a.images?.[1]?.url||a.images?.[0]?.url||""
  })));
  return (page?.tracks?.items||[]).map(mapSpotifyTrack).filter(Boolean);
}
async function spotifyPages(path, limit) {
  const result=[];
  const visited=new Set();
  while (path && result.length<limit && !visited.has(path)) {
    visited.add(path);
    const page=await spotifyApi(path);
    if (!Array.isArray(page?.items)) throw new Error("Spotify не вернул список треков.");
    result.push(...page.items);
    path=page.next;
  }
  if (path || result.length>limit) throw new Error("Слишком большой список. Импортируйте плейлисты по одному.");
  return result;
}
async function spotifyTracks(id) {
  const items=await spotifyPages("playlists/"+encodeURIComponent(id)+"/items?limit=50",5000);
  return items.map(it=>mapSpotifyTrack(it?.item||it?.track)).filter(Boolean);
}
async function syncSpotifyPlaylists(){return SpotifyHub.browse();}

let sdkPromise=null, sdkDevice=null;
function loadSpotifySdk(){
  if (sdkDevice && state.spotifyDeviceId) return Promise.resolve(sdkDevice);
  if (sdkPromise) return sdkPromise;
  const epoch=remote.epoch;
  sdkPromise=new Promise(resolve=>{
    let done=false, player;
    const unavailable=(message)=>{
      if(epoch===remote.epoch && remote.connected){
        remote.playbackHelp=message;updateSpotifyUI();
      }
      finish(false);
    };
    const finish=ok=>{
      if (done) return;
      done=true; clearTimeout(timer);
      if (!ok) {
        try { player?.disconnect(); } catch {}
        if (player===sdkDevice) { sdkDevice=null; state.spotifyDeviceId=null; }
      }
      resolve(ok ? player : null);
    };
    const timer=setTimeout(()=>unavailable("Встроенный плеер не ответил. Выберите устройство Spotify Connect."),12000);
    window.onSpotifyWebPlaybackSDKReady=async ()=>{
      if (done || epoch!==remote.epoch) return;
      try {
        player=new Spotify.Player({name:"MACLOURIER | МАКЛЮРЬЕР", volume:audio.muted ? 0 : audio.volume,
          getOAuthToken:async cb=>cb(epoch===remote.epoch ? await ensureSpotifyToken().catch(()=>null)||"" : "")});
        player.addListener("ready", ({device_id})=>{
          if (done || epoch!==remote.epoch) return;
          remote.playbackHelp="";state.spotifyDeviceId=device_id; sdkDevice=player; finish(true);
        });
        player.addListener("not_ready", ()=>{
          if(sdkDevice===player){
            state.spotifyDeviceId=null;sdkDevice=null;
            if(state.spotifyPlayer===player && state.sdkActive){state.sdkActive=false;skipFailed(playSequence);updateEqNote();}
            unavailable("Встроенный плеер Spotify отключился. Повторите попытку или выберите другое устройство.");
          }
        });
        for(const [type,help] of Object.entries({
          initialization_error:"Встроенный плеер не поддерживает защищённый звук. Откройте Spotify и выберите устройство Spotify Connect.",
          authentication_error:"Spotify не подтвердил сеанс плеера. Проверьте доступ или войдите заново.",
          account_error:"Для полного воспроизведения Spotify нужен Premium."
        }))player.addListener(type,()=>{
          if(done && sdkDevice!==player)return;
          if(type==="authentication_error")remote.issue=help;
          const interrupted=state.sdkActive && state.spotifyPlayer===player;
          if(sdkDevice===player)forgetSpotifyDevice();
          if(interrupted)skipFailed(playSequence);
          unavailable(help);
        });
        player.addListener("playback_error",()=>{
          if (state.sdkActive && state.spotifyPlayer===player) {
            state.sdkActive=false;skipFailed(playSequence);
          }
        });
        player.addListener("player_state_changed",st=>{
          if (!st || state.spotifyPlayer!==player || !state.sdkActive || state.current?.uri!==st.track_window?.current_track?.uri) return;
          updateSpotifyProgress(st.position,st.duration,st.paused);
        });
        if(!await player.connect())unavailable("Spotify Web Playback недоступен. Выберите устройство Spotify Connect.");
      }catch{unavailable("Встроенный плеер недоступен. Попробуйте Spotify Connect.");}
    };
    if (window.Spotify?.Player) window.onSpotifyWebPlaybackSDKReady();
    else {
      const script=document.createElement("script"); script.src="https://sdk.scdn.co/spotify-player.js";
      script.async=true;script.onerror=()=>unavailable("Не удалось загрузить Spotify Web Playback. Проверьте сеть или выберите устройство.");
      document.head.appendChild(script);
    }
  }).finally(()=>{if(epoch===remote.epoch)sdkPromise=null;});
  return sdkPromise;
}
function updateSpotifyProgress(position,duration,paused,transport=false) {
  if(!transport && !acceptSpotifyClock(position,duration,paused))return;
  const end=!activeSpotifySeek() && paused && !sdkProg.paused && position===0 && getProgress().cur>Math.max(1,duration/1000-2);
  sdkProg={pos:position||0,dur:duration||0,ts:Date.now(),paused:!!paused};
  drawWave();
  setPlayingUI(!paused);
  if(end){activeSequence=-1;next(false);}
  else checkPresenceClock();
}
async function refreshSpotifyDevices() {
  const box=$("#spotifyDevice"), button=$("#spotifyDevicesBtn");
  button.disabled=true;
  try {
    const {devices=[]}=await spotifyApi("me/player/devices");
    box.replaceChildren(new Option("Встроенный плеер",""));
    for (const d of devices||[]) {
      if (!d.id || d.id===state.spotifyDeviceId || d.is_restricted) continue;
      box.add(new Option(d.name,d.id));
    }
    box.value=[...box.options].some(o=>o.value===remote.device) ? remote.device : "";
    remote.device=box.value;
    remote.libraryStatus=box.options.length===1 ? "Откройте Spotify на нужном устройстве и обновите список." : "Выберите, где будут играть следующие треки Spotify.";
  } catch(e) { remote.libraryStatus=e.message; }
  finally {button.disabled=false;updateSpotifyUI();}
}
function connectControls(id) {
  const send=(cmd,extra="")=>spotifyApi("me/player/"+cmd+"?device_id="+encodeURIComponent(id)+extra,{method:"PUT"});
  return {
    pause:()=>send("pause"),
    async togglePlay(){
      const paused=!sdkProg.paused;
      await send(paused?"pause":"play");
      if (state.spotifyPlayer===this && state.sdkActive)
        updateSpotifyProgress(getProgress().cur*1000,sdkProg.dur,paused,true);
    },
    seek:ms=>send("seek","&position_ms="+Math.floor(ms)),
    setVolume:v=>send("volume","&volume_percent="+Math.round(v*100)),
    async poll(){
      if (this.polling || state.spotifyPlayer!==this || !state.sdkActive) return;
      this.polling=true;
      const sequence=playSequence,revision=sdkSeekRevision;
      try {
        const now=await spotifyApi("me/player");
        if (state.spotifyPlayer!==this || !state.sdkActive || sequence!==playSequence || revision!==sdkSeekRevision) return;
        if (now?.item?.uri!==state.current?.uri || now?.device?.id!==id) {
          const {cur,dur}=getProgress();
          activeSequence=-1;state.sdkActive=false;setPlayingUI(false);clearInterval(remote.refreshTimer);
          if(dur && cur>=dur-1)next(false);
          else if(!now?.item)skipFailed(playSequence);
          return;
        }
        updateSpotifyProgress(now.progress_ms,now.item.duration_ms,!now.is_playing);
      }catch(e){if(state.spotifyPlayer===this && state.sdkActive && sequence===playSequence && revision===sdkSeekRevision){
        clearInterval(remote.refreshTimer);state.sdkActive=false;
        remote.playbackHelp=e.message;updateSpotifyUI();skipFailed(playSequence);
      }}
      finally { this.polling=false; }
    }
  };
}
async function playViaSpotifySdk(uri, sequence, offset=0) {
  if (!remote.connected || !/^spotify:track:[A-Za-z0-9]+$/.test(uri)) return false;
  remote.playbackHelp="";
  const selected=remote.device;
  const player=selected ? connectControls(selected) : await loadSpotifySdk();
  const id=selected || state.spotifyDeviceId;
  if (!id || !player || sequence!==playSequence) return false;
  try {
    const position=Math.max(0,Math.floor(offset*1000));
    await spotifyApi("me/player/play?device_id="+encodeURIComponent(id),{method:"PUT",body:JSON.stringify({uris:[uri],position_ms:position})});
    if (sequence!==playSequence) { if (state.current?.source!=="spotify") player.pause().catch(()=>{}); return false; }
    state.spotifyPlayer=player; state.sdkActive=true;
    sdkSeek=null;
    sdkProg={pos:position,dur:state.current.duration*1000,ts:Date.now(),paused:false};
    if (selected) remote.refreshTimer=setInterval(()=>player.poll(),6500);
    return true;
  }catch(e){remote.playbackHelp=e.message;updateSpotifyUI();return false;}
}
async function disconnectSpotify() {
  try {
    if (state.sdkActive) {
      clearInterval(remote.refreshTimer);
      await state.spotifyPlayer?.pause().catch(()=>{});
      activeSequence=-1;state.sdkActive=false;setPlayingUI(false);
    }
    await desktop("spotify.disconnect");
    SpotifyHub.detach();
    remote.epoch++;remote.connected=false;remote.account=false;remote.checking=false;
    remote.issue=remote.playbackHelp=remote.libraryStatus="";remote.config.reconnect=false;
    forgetSpotifyDevice();
    renderServices(); rebuildWave(); toast("Spotify отключён");
  } catch(e) {$("#spotifyStatus").textContent=e.message;}
}

// Derive Discord's clock from the active media element or Spotify position.
let forcePresence=false, presenceId=0, sentTrack="", retryPresence=0, lastClock=null, presenceTimer=0;
function discordStatus(text){ $("#discordStatus").textContent=text; }
function presenceLink(t){
  if(t?.local || t?.source==="local")return "";
  if(t?.source==="youtube" && /^[A-Za-z0-9_-]{11}$/.test(t.id||""))return "https://music.youtube.com/watch?v="+t.id;
  const host={soundcloud:"soundcloud.com",audius:"audius.co"}[t?.source],text=t?.external?.[t.source];
  if(!host||typeof text!=="string")return "";
  try{
    const url=new URL(text);
    if(url.protocol!=="https:"||url.hostname!==host||url.port||url.username||url.password||
       !/^\/[^/?#]+\/[^/?#]+\/?$/.test(url.pathname))return "";
    return url.origin+url.pathname;
  }catch{return "";}
}
function presencePayload(){
  const clientId=remote.config.discordApplicationId||"";
  const t=state.current;
  if(!uiSettings.discord || !/^\d{17,20}$/.test(clientId) || !t ||
      activeSequence!==playSequence || (!state.sdkActive && (audio.ended || audio.error)))return null;
  if(uiSettings.discordHideLocal===true && (t.local || playingSource?.local))return null;
  if(uiSettings.discordDetail==="app" || t.source==="spotify")
    return {clientId,title:"MACLOURIER | МАКЛЮРЬЕР",artist:"Слушает музыку",paused:false,cover:"",position:""};
  const {cur,dur}=getProgress(), now=Date.now();
  const paused=!state.playing || (!state.sdkActive && (audio.paused || audio.readyState<3));
  const start=Math.round(now/1000-cur);
  const timing=!paused && dur>cur ? {start,end:start+Math.round(dur)}:{};
  const cover=trackArtwork(t);
  return {...timing,clientId,title:t.title?.slice(0,120),artist:t.artist?.slice(0,120)||"Исполнитель неизвестен",
    paused,position:fmt(cur),cover:uiSettings.discordArt!==false && /^https:\/\//.test(cover)?cover:"",
    album:uiSettings.discordAlbum===true&&!t.local&&!playingSource?.local?t.album?.slice(0,120)||"":"",
    trackLink:uiSettings.discordLink===true?presenceLink(playingSource||t):""};
}
function checkPresenceClock(){
  if(!uiSettings.discord || activeSequence!==playSequence)return;
  const now=Date.now(), {cur,dur}=getProgress();
  const drift=lastClock && Math.abs(cur-lastClock.cur-(lastClock.paused?0:(now-lastClock.ts)/1000));
  if(!lastClock || drift>1.5 || Math.abs(dur-lastClock.dur)>1 || now-lastClock.ts>60000)sendPresence(true);
}
setInterval(checkPresenceClock,4000);
function sendPresence(force=false){
  clearTimeout(presenceTimer);
  // Coalesce the pause/load/playing events from one track change.
  forcePresence ||= force;
  presenceTimer=setTimeout(()=>{
    const refresh=forcePresence;forcePresence=false;publishPresence(refresh);
  },uiSettings.discord?220:0);
}
async function publishPresence(force){
  const payload=presencePayload();
  const fingerprint=payload?JSON.stringify([playSequence,payload.title,payload.artist,payload.paused,
    payload.paused?payload.position:"",payload.cover,payload.album,payload.trackLink,payload.end-payload.start]):"";
  if(sentTrack===fingerprint && !force)return;
  const prev=sentTrack;
  sentTrack=fingerprint;
  const revision=++presenceId;
  clearTimeout(retryPresence);
  if(!payload){
    lastClock=null;
    const hidden=uiSettings.discordHideLocal===true && (state.current?.local || playingSource?.local);
    discordStatus(!uiSettings.discord?"Выключен":hidden?"Локальный трек скрыт":"Готово. Включите трек.");
    if(!prev)return;
  }else lastClock={...getProgress(),ts:Date.now(),paused:payload.paused};
  const transmit=data=>desktop("presence",data,10000).catch(()=>"offline");
  let status=await transmit(payload||{clientId:"",title:""});
  if(status==="rejected" && payload?.cover && revision===presenceId && uiSettings.discord)
    status=await transmit({...payload,cover:""});
  if(revision!==presenceId || !payload)return;
  if(status==="active")discordStatus(payload.paused?"Пауза · "+payload.position:"Статус отправлен в Discord.");
  else if(status==="rejected" || status==="invalid")discordStatus("Discord отклонил запрос. Проверьте разрешение на показ активности.");
  else{
    discordStatus("Откройте Discord на этом компьютере. Повторю автоматически.");
    retryPresence=setTimeout(()=>sendPresence(true),30000);
  }
}
function initIntegrations(){
  initNetworkSettings();
  $("#settingsShortcut").onclick=()=>switchView("services");
  $("#spotifyConnectBtn").onclick=startSpotifyLogin;
  $("#spotifyRetryBtn").onclick=startSpotifyLogin;
  $("#spotifyCheckBtn").onclick=async()=>{if(await checkSpotify())refreshSpotifyDevices().catch(()=>{});};
  $("#spotifyCancelBtn").onclick=()=>desktop("spotify.cancel").catch(e=>toast(e.message));
  $("#spotifyLibraryBtn").onclick=syncSpotifyPlaylists;
  $("#spotifyDisconnectBtn").onclick=disconnectSpotify;
  $("#spotifyDevicesBtn").onclick=refreshSpotifyDevices;
  $("#spotifyDevice").onchange=e=>{remote.device=e.target.value;remote.playbackHelp="";remote.libraryStatus="Устройство выбрано для следующих треков Spotify.";updateSpotifyUI();};
  $("#discordEnabled").disabled=true;
  $("#discordEnabled").onchange=e=>{
    uiSettings.discord=!!e.target.checked;
    persistUi();sendPresence(true);
  };
  const detail=$("#discordDetail"),hideLocal=$("#discordHideLocal"),art=$("#discordArt"),album=$("#discordAlbum"),link=$("#discordLink");
  function paintDiscordOptions(){
    detail.value=uiSettings.discordDetail==="app"?"app":"track";
    hideLocal.checked=uiSettings.discordHideLocal===true;
    art.checked=uiSettings.discordArt!==false;album.checked=uiSettings.discordAlbum===true;link.checked=uiSettings.discordLink===true;
    for(const input of [art,album,link])input.disabled=detail.value==="app";
  }
  for(const [input,key] of [[detail,"discordDetail"],[hideLocal,"discordHideLocal"],
                           [art,"discordArt"],[album,"discordAlbum"],[link,"discordLink"]]){
    input.onchange=()=>{
      uiSettings[key]=input===detail?detail.value:input.checked;
      paintDiscordOptions();persistUi();if(uiSettings.discord)sendPresence(true);
    };
  }
  paintDiscordOptions();
  desktop("config").then(config=>{
    remote.config=config;remote.account=!!(config.connected || config.reconnect);
    if(config.reconnect)remote.issue="В плеере изменились настройки Spotify. Войдите заново.";
    // Do not transfer a prior consent to a different Discord application.
    if(uiSettings.discord && uiSettings.discordId && uiSettings.discordId!==config.discordApplicationId){
      uiSettings.discord=false;
    }
    if(Object.hasOwn(uiSettings,"discordId")){delete uiSettings.discordId;persistUi();}
    $("#discordEnabled").disabled=!config.discordApplicationId;
    $("#discordEnabled").checked=uiSettings.discord===true;
    sendPresence(true);renderServices();rebuildWave();
    if(config.connected)checkSpotify().then(ok=>ok && SpotifyHub.autoRefresh()).catch(()=>{});
  }).catch(()=>{
    $("#spotifyStatus").textContent="Подключение недоступно. Перезапустите плеер.";
    discordStatus("Не удалось загрузить параметры подключения.");
  });
}
function initNetworkSettings(){
  const section=$("#networkSettings");
  if(window.MobileAudio){
    section.hidden=true;
    $('.settings-nav a[href="#networkSettings"]').hidden=true;
    return;
  }
  const run=$("#networkRun"),copy=$("#networkCopy"),status=$("#networkStatus"),report=$("#networkReport");
  const services=[
    ["YouTube Music","Сайт"],["SoundCloud","Сайт"],["LRCLIB","Сайт"],
    ["Audius","Поиск"],["Deezer","Поиск"],["Apple","Поиск"]
  ];
  const rows=services.map(([name,scope])=>{
    const row=document.createElement("li"),label=document.createElement("strong"),kind=document.createElement("span");
    const result=document.createElement("span"),time=document.createElement("span");
    label.textContent=name==="Apple"?"Apple Music":name;
    kind.textContent=scope;
    result.textContent="Не проверено";
    row.append(label,kind,result,time);
    $("#networkRows").append(row);
    return {name,row,label,kind,result,time};
  });
  run.onclick=async()=>{
    if(run.disabled)return;
    run.disabled=copy.disabled=true;
    run.textContent="Проверяем…";
    status.textContent="Ждём ответа от сервисов…";
    report.hidden=true;report.value="";
    for(const {row,result,time} of rows){
      delete row.dataset.ok;result.textContent="Проверяем…";time.textContent="";
    }
    try{
      const data=await desktop("network.check",{},20000);
      let count=0;
      for(const {name,row,result,time} of rows){
        const item=data.find(x=>x.name===name);
        row.dataset.ok=String(!!item?.ok);
        if(item?.ok)count++;
        result.textContent=item?.ok?"Доступен":item?.result||"Нет ответа";
        time.textContent=item?item.ms+" мс":"";
      }
      status.textContent="Успешно "+count+" из "+rows.length+" · "+new Date().toLocaleTimeString("ru-RU");
    }catch{
      for(const {result} of rows)result.textContent="Нет данных";
      status.textContent="Проверка не завершена. Повторите попытку.";
    }finally{
      run.disabled=false;run.textContent="Проверить снова";
    }
    report.value=["MACLOURIER | МАКЛЮРЬЕР "+$("#releaseLabel").textContent+" · Windows",status.textContent,
      "Поиск по запросу Bach. Воспроизведение не проверялось.",
      ...rows.map(({label,kind,result,time})=>[label,kind,result,time].map(el=>el.textContent).filter(Boolean).join(" · "))].join("\n");
    copy.disabled=false;
  };
  copy.onclick=async()=>{
    try{
      await navigator.clipboard.writeText(report.value);
      toast("Отчёт скопирован");
    }catch{
      report.hidden=false;report.focus();report.select();
      toast("Нажмите Ctrl+C, чтобы скопировать отчёт");
    }
  };
}
