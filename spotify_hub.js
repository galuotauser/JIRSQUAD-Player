"use strict";
const SpotifyHub=(()=>{
  let card=null, loadId=0, preview=null, choices=[], generation=0;
  const types={track:"Трек",playlist:"Плейлист",artist:"Исполнитель",album:"Альбом"};
  const playlistId=id=>/^[A-Za-z0-9]{22}$/.test(id);
  const external=(url,title)=>'<a target="_blank" rel="noopener noreferrer" href="'+esc(url)+'">'+esc(title)+' ↗</a>';
  const listUrl=id=>id==="liked"?"https://open.spotify.com/collection/tracks":"https://open.spotify.com/playlist/"+id;
  function direct(value){
    const text=String(value||"").trim();
    if(/^[a-zA-Z0-9]{22}$/.test(text))return direct("spotify:playlist:"+text);
    const match=text.match(/^spotify:(track|album|playlist|artist):([a-zA-Z0-9]{22})$/) ||
      text.match(/^https:\/\/open\.spotify\.com\/(?:intl-[\w-]+\/)?(?:embed\/)?(track|album|playlist|artist)\/([a-zA-Z0-9]{22})\/?(?:[?#][^\s]*)?$/i);
    if(!match)return null;
    const kind=match[1].toLowerCase(),id=match[2];
    return {kind,id,url:"https://open.spotify.com/"+kind+"/"+id};
  }
  function isLink(text){
    return /^(?:spotify:|(?:https?:\/\/)?(?:open\.spotify\.com|spotify\.link)(?:\/|$))/i.test(text.trim());
  }
  function view(name){
    const panel=$("#spotifyPanel");
    if(name==="spotify"){
      if(panel.parentNode!==$("#spAccountSlot"))$("#spAccountSlot").append(panel);
    }else if(panel.parentNode===$("#spAccountSlot"))$("#retainedPlaybackBindings").prepend(panel);
    show("#spotifyImportBtn",name!=="spotify");
  }
  function open(url){
    switchView("spotify");
    if(typeof url==="string" && url.trim()){
      $("#spUrl").value=url;return inspect(url);
    }
    $("#spUrl").focus({preventScroll:true});
  }
  function saved(){
    const data=LS.get("nw_sp_links",[]);
    return Array.isArray(data)?data.filter(l=>direct(l?.url)?.url===l?.url && !!l?.url).slice(0,100):[];
  }
  function changeSaved(items){
    try{localStorage.setItem("nw_sp_links",JSON.stringify(items));}
    catch{toast("Не хватает места для закладки.");return;}
    drawSaved();
  }
  function drawSaved(){
    const list=saved();
    $("#spSaved").innerHTML=list.length?'<h4>Сохранённые ссылки</h4>'+list.map((l,i)=>
      '<div class="hub-item"><button class="hub-copy hub-link" data-bookmark="'+i+'"><strong>'+esc(l.title)+'</strong><span>Spotify · '+types[direct(l.url).kind]+'</span></button>'+
      '<button class="btn-ghost" data-forget="'+i+'" title="Убрать из сохранённых">Убрать</button></div>').join(""):"";
    if($("#spBookmark"))$("#spBookmark").textContent=list.some(l=>l.url===card?.url)?"Ссылка сохранена ✓":"Сохранить ссылку";
  }
  function mark(){
    if(!card)return;
    const old=saved();
    if(old.some(l=>l.url===card.url)){toast("Ссылка уже в сохранённых.");return;}
    if(old.length>=100){toast("Уберите ненужную ссылку: сохранено 100 из 100.");return;}
    changeSaved([{url:card.url,title:card.title},...old]);
  }
  async function publicMusic(save=false){
    const entry=card, ticket=loadId, status=$("#spNotice");
    if(!entry)return;
    const buttons=$$("#spPublic,#spListen");
    buttons.forEach(b=>b.disabled=true);
    status.textContent="Читаем открытый список…";
    try{
      const data=await desktop("spotify.public",{url:entry.url});
      if(ticket!==loadId)return;
      const tracks=data.tracks.filter(t=>direct(t.uri)?.kind==="track").map(row=>({
        ...Collection.mapped(row,"spotify"),duration:row.duration||0,
        cover:entry.kind==="playlist"?"":entry.cover,publicLink:true
      }));
      if(!tracks.length)throw Error("Spotify не показал записи. Проверьте доступность ссылки.");
      const partial=data.partial || data.tracks.length!==tracks.length;
      status.textContent="Доступно треков: "+tracks.length+(partial?". На открытой странице может быть только часть списка.":".");
      if(!save){return await playFromList(tracks,0);}
      const old=state.playlists.find(l=>l.publicUrl===entry.url);
      if(old && (partial || old.tracks.length>tracks.length || old.edited)){
        throw Error("Сохранённая копия содержит изменения или больше треков. Она оставлена без изменений.");
      }
      const list={id:old?.id||crypto.randomUUID(),name:data.name||entry.title,tracks,partial,publicUrl:entry.url};
      state.currentPlaylistId=commit(list,old);
      renderUserLists();switchView("playlist");
      toast("Импортировано из Spotify: "+tracks.length);
    }catch(e){if(ticket===loadId)status.textContent=e.message;}
    finally{buttons.forEach(b=>b.disabled=false);}
  }
  function drawCard(){
    const box=$("#spCard");
    if(!card){box.replaceChildren();return;}
    box.innerHTML='<div class="hub-item">'+coverImg(card,"hub-art",true)+
      '<div class="hub-copy"><strong>'+esc(card.title)+'</strong><span>Spotify · '+types[card.kind]+'</span></div>'+
      (direct(card.url)?.kind==="track"?Focus.badge("spotify"):external(card.url,"Открыть в Spotify"))+'</div>'+
      '<div class="hub-tools">'+
      (card.kind!=="artist"?'<button class="btn-primary" id="spListen">Слушать</button>':"")+
      (["playlist","album"].includes(card.kind)?'<button class="btn-primary" id="spPublic">Импортировать без входа</button>':"")+
      '<button class="btn-ghost" id="spBookmark">Сохранить ссылку</button>'+
      '<button class="btn-ghost" id="spPreviewList">Посмотреть треки</button>'+
      '<button class="btn-ghost" id="spDirect">Играть через Spotify</button></div>';
    if($("#spListen"))$("#spListen").onclick=()=>publicMusic();
    if($("#spPublic"))$("#spPublic").onclick=()=>publicMusic(true);
    $("#spBookmark").onclick=mark;
    $("#spPreviewList").onclick=()=>prepare({id:card.id,name:card.title});
    $("#spDirect").onclick=()=>{
      const t={source:"spotify",platform:"spotify",title:card.title,artist:"Spotify",id:"sp"+card.id,
        uri:"spotify:track:"+card.id,cover:card.cover,external:{spotify:card.url},preview:"",duration:0};
      playFromList([t],0);
    };
    account();drawSaved();
  }
  async function inspect(value){
    const ticket=++loadId, status=$("#spNotice");
    const text=String(value||"").trim().replace(/^(open\.spotify\.com|spotify\.link)\//i,"https://$1/");
    const fallback=direct(text);
    card=null;drawCard();
    if(!fallback && !/^https:\/\/spotify\.link\/[A-Za-z0-9_-]{3,72}\/?(?:[?#].*)?$/.test(text)){
      status.textContent="Вставьте ссылку или URI Spotify на трек, альбом, плейлист или исполнителя.";return;
    }
    const clean=fallback?.url||text.split(/[?#]/)[0];
    $("#spUrl").value=clean;
    status.textContent="Получаем карточку Spotify…";
    try{
      const data=await desktop("spotify.card",{url:clean});
      if(ticket!==loadId)return;
      const verified=direct(data.url);
      if(!verified || fallback && verified.url!==fallback.url)throw Error("Spotify не подтвердил ссылку.");
      card={...verified,title:data.title,cover:data.cover};
      status.textContent="Вход не нужен. Для полного воспроизведения подберём запись по исполнителю, названию и длительности.";
    }catch(e){
      if(ticket!==loadId)return;
      status.textContent=e.message+(fallback?" Можно попробовать прочитать открытую страницу.":" Вставьте полную ссылку open.spotify.com.");
      if(fallback)card={...fallback,title:types[fallback.kind]+" Spotify · "+fallback.id.slice(-6),cover:""};
    }
    if(card)$("#spUrl").value=card.url;
    drawCard();
    return card;
  }
  function account(){
    if($("#spDirect")){
      show("#spDirect",remote.connected && card?.kind==="track");
      show("#spPreviewList",remote.connected && card?.kind==="playlist");
    }
    if(!remote.connected){show("#spLibrary",false);preview=null;choices=[];generation++;}
  }
  function clear(){
    generation++;preview=null;choices=[];
    $("#spChoices").replaceChildren();$("#spLibraryNote").textContent="";
    show("#spLibrary",false);show("#spConfirm",false);
  }
  function detach(){
    clear();
    for(const p of state.playlists)if(p.spotifyAuto)p.spotifyAuto=false;
    persistUser();
  }
  function note(text){
    $("#spLibraryNote").textContent=text;
    show("#spLibrary",true);
  }
  function focusLibrary(){
    if($("#view-spotify.active"))$("#spLibrary").scrollIntoView({block:"nearest"});
  }
  async function browse(){
    if(!remote.connected || remote.syncing)return;
    switchView("spotify");clear();
    const ticket=++generation;
    remote.syncing=true;updateSpotifyUI();note("Загружаем ваши списки…");focusLibrary();show("#spBack",false);
    try{
      choices=[{id:"liked",name:"Любимые треки"}];
      const data=await spotifyPages("me/playlists?limit=50",500);
      if(ticket!==generation)return;
      choices.push(...data.filter(p=>p && playlistId(p.id)));
    }catch(e){
      if(ticket!==generation)return;
      remote.libraryStatus=e.message;
      note(e.message);choices=[];
    }finally{
      remote.syncing=false;updateSpotifyUI();
    }
    if(!choices.length || ticket!==generation)return;
    note("Выберите список. Перед сохранением покажем состав. Права на треки зависят от доступа аккаунта.");
    $("#spChoices").innerHTML=choices.map((p,i)=>{
      const old=state.playlists.find(l=>l.spotifyId===p.id);
      return '<div class="hub-item"><div class="hub-copy"><strong>'+esc(p.name||"Spotify")+'</strong><span>'+
        external(listUrl(p.id),"Spotify")+(old?" · "+old.tracks.length+" сохранено"+(old.spotifyAuto?" · Автообновление":""):"")+'</span></div>'+
        (old?.spotifyAuto?'<button class="btn-ghost" data-noauto="'+i+'">Не обновлять</button>':"")+
        '<button class="btn-ghost" data-collection="'+i+'">'+(old?"Обновить":"Посмотреть")+'</button></div>';
    }).join("");focusLibrary();
  }
  async function fetchList(entry,auto=false,old=null){
    const liked=entry.id==="liked";
    if(!liked && !playlistId(entry.id))throw Error("Неверная ссылка на плейлист.");
    const meta=liked?entry:await spotifyApi("playlists/"+entry.id);
    if(!meta || !liked && meta.id && meta.id!==entry.id)throw Error("Список недоступен.");
    if(auto && !liked && meta.snapshot_id && old?.spotifySnapshot===meta.snapshot_id)return null;
    const items=await spotifyPages(liked?"me/tracks?limit=50":"playlists/"+entry.id+"/items?limit=50",5000);
    const tracks=items.map(x=>mapSpotifyTrack(x?.item||x?.track)).filter(Boolean);
    const total=Number(meta.items?.total??meta.tracks?.total??items.length);
    if(!tracks.length || items.length<total)throw Error("Нет полного списка. Сохранённая копия не изменена.");
    const skipped=items.length-tracks.length;
    if(skipped && (auto || old))throw Error("Есть недоступные треки. Сохранённая копия не изменена.");
    return {id:old?.id||crypto.randomUUID(),spotifyId:entry.id,name:meta.name||entry.name||"Spotify",
      spotifySnapshot:meta.snapshot_id||"",tracks,partial:skipped>0,skipped,spotifyAuto:false};
  }
  function commit(value,old){
    const next=state.playlists.slice(),i=next.findIndex(l=>value.publicUrl?l.publicUrl===value.publicUrl:l.spotifyId===value.spotifyId);
    if((next[i]||null)!==(old||null))throw Error("Список изменился. Откройте его заново.");
    if(i===-1)next.unshift(value);else next[i]=value;
    try{localStorage.setItem("nw_playlists",MusicIndex.serialize(next));}
    catch{throw Error("Хранилище заполнено. Старые списки сохранены.");}
    if(i===-1 && state.currentPlaylistId!=null)state.currentPlaylistId++;
    Wave.listChanges(waveSession,value,old);persistWaveSession();
    state.playlists=next;renderUserLists();rebuildWave();
    return i<0?0:i;
  }
  async function prepare(entry){
    if(!entry || !remote.connected || remote.syncing)return;
    const ticket=++generation;
    remote.syncing=true;updateSpotifyUI();preview=null;
    show("#spConfirm",false);show("#spBack",true);$("#spChoices").replaceChildren();
    note("Читаем список…");focusLibrary();
    const old=state.playlists.find(p=>p.spotifyId===entry.id);
    try{
      const length=old?.tracks.length;
      const list=await fetchList(entry,false,old);
      if(ticket!==generation)return;
      preview={list,old,length};
      const skipped=list.skipped?" · Пропущено недоступных: "+list.skipped:"";
      note(list.name+" · Треков: "+list.tracks.length+skipped+(old?" · Заменит копию из "+length+" треков.":""));
      $("#spChoices").innerHTML=list.tracks.slice(0,8).map(t=>'<div class="hub-item">'+coverImg(t,"hub-art")+
        '<div class="hub-copy"><strong>'+esc(t.title)+'</strong><span>'+esc(t.artist)+'</span></div>'+
        Focus.badge("spotify")+'</div>').join("")+
        (list.tracks.length>8?'<p class="hub-tip">И ещё '+(list.tracks.length-8)+'.</p>':"");
      $("#spAuto").checked=!!old?.spotifyAuto && !list.partial;$("#spAuto").disabled=list.partial;
      $("#spSave").textContent=old?"Обновить копию":"Сохранить в плеере";
      show("#spConfirm",true);
    }catch(e){if(ticket===generation)note(e.message);}
    finally{remote.syncing=false;updateSpotifyUI();if(ticket===generation)focusLibrary();}
  }
  function save(){
    if(!preview || !remote.connected)return;
    const {list,old,length}=preview;
    if(old?.tracks.length!==length){note("Состав изменился. Откройте список заново.");return;}
    list.spotifyAuto=!list.partial && $("#spAuto").checked;
    try{
      state.currentPlaylistId=commit(list,old);clear();renderUserLists();switchView("playlist");
      toast("Сохранено в плеере. Исходный список Spotify не изменён.");
    }catch(e){note(e.message);}
  }
  async function autoRefresh(){
    const opted=state.playlists.filter(p=>p.spotifyId && p.spotifyAuto);
    if(!remote.connected || remote.syncing || !opted.length)return;
    const epoch=remote.epoch;let updated=0,skipped=0;
    remote.syncing=true;updateSpotifyUI();
    try{
      for(const old of opted){
        if(!remote.connected || epoch!==remote.epoch)break;
        try{
          const value=await fetchList({id:old.spotifyId,name:old.name},true,old);
          if(!value || !old.spotifyAuto || epoch!==remote.epoch || !remote.connected)continue;
          value.spotifyAuto=true;commit(value,old);updated++;
        }catch(e){skipped++;if(e.status===429 || !remote.connected)break;}
      }
      if(epoch===remote.epoch && remote.connected)remote.libraryStatus="Обновлено: "+updated+"."+(skipped?" Не удалось обновить: "+skipped+". Предыдущие копии сохранены.":"");
    }finally{remote.syncing=false;updateSpotifyUI();}
  }
  function init(){
    $("#spForm").onsubmit=e=>{e.preventDefault();inspect($("#spUrl").value);};
    $("#spUrl").oninput=()=>{loadId++;card=null;drawCard();$("#spNotice").textContent="Нажмите «Открыть», чтобы проверить ссылку.";};
    $("#spSaved").onclick=e=>{
      const view=e.target.closest("[data-bookmark]"),remove=e.target.closest("[data-forget]");
      if(view)inspect(saved()[Number(view.dataset.bookmark)]?.url);
      if(remove)changeSaved(saved().filter((_,i)=>i!==Number(remove.dataset.forget)));
    };
    $("#spChoices").onclick=e=>{
      const btn=e.target.closest("[data-collection]"),off=e.target.closest("[data-noauto]");
      if(btn)prepare(choices[Number(btn.dataset.collection)]);
      if(off){
        const id=choices[Number(off.dataset.noauto)]?.id;
        const old=state.playlists.find(p=>p.spotifyId===id);
        if(old){old.spotifyAuto=false;persistUser();off.remove();toast("Автообновление отключено.");}
      }
    };
    $("#spCancel").onclick=clear;$("#spBack").onclick=browse;$("#spSave").onclick=save;
    drawSaved();
  }
  return {init,open,view,inspect,publicMusic,isLink,direct,account,browse,prepare,autoRefresh,detach,clear};
})();
