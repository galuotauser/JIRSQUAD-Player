"use strict";
const Signal=(()=>{
  const transitions=new WeakMap();
  function enter(element){
    transitions.get(element)?.cancel();
    if(motionLimited())return;
    const quiet=uiSettings.motion==="quiet";
    transitions.set(element,element.animate([
      {opacity:.55,scale:quiet?"1":".985"},{opacity:1,scale:"1"}
    ],{duration:quiet?120:290,easing:getComputedStyle(document.body).getPropertyValue("--spring").trim()}));
  }
  function collection(groups,kind,tracks,limit){
    const albums=kind==="albums",root=$("#libraryGroups");
    root.dataset.kind=kind;
    root.innerHTML=groups.slice(0,limit).map(({name,index,count})=>{
      const t=tracks[index];
      const action=albums?'data-action="album"':'data-action="artist" data-artist="'+esc(name)+'" data-provider="'+esc(t.source)+'"';
      const subtitle=(albums && !t.local?t.artist+" · ":"")+"Треков: "+count;
      return '<button '+action+' data-list="unified" data-idx="'+index+'" title="'+esc(name)+'">'+
        coverImg(t,"group-cover")+'<b>'+esc(name)+'</b><small>'+esc(subtitle)+'</small></button>';
    }).join("")||'<p class="muted">'+(albums?"В записях нет названий альбомов.":"В записях не указаны исполнители.")+'</p>';
  }
  function suggestions(){
    const root=$("#searchStart");
    const tracks=state.history.slice(0,10), seen=new Set(tracks.map(key));
    const saved=[];
    for(const track of state.liked){
      if(!seen.has(key(track)))saved.push(track);
      if(saved.length===6)break;
    }
    state.lists.searchSaved=saved;
    root.hidden=!tracks.length&&!saved.length;
    if(root.hidden){root.replaceChildren();return;}
    const group=(list,title,capt,id,rows)=>!rows.length?"":
      '<section class="search-group" aria-labelledby="'+id+'"><header><h3 id="'+id+'">'+title+'</h3>'+
      '<button class="search-more" data-action="browse" data-target="'+capt+'">'+(capt==="history"?"Вся история":"Все любимые")+
      ' <span aria-hidden="true">→</span></button></header>'+
      rows.map((track,index)=>trackRow(track,list,index,false)).join("")+'</section>';
    root.innerHTML='<div class="search-rack'+(tracks.length&&saved.length?" has-saved":"")+'">'+
      group("history","Вернуться к прослушиванию","history","resumeHeading",tracks)+
      group("searchSaved","Из любимого","liked","savedHeading",saved)+'</div>';
  }
  function favorites(){
    const tracks=state.liked.slice(0,6);
    $("#homeLikes").hidden=!tracks.length;
    $("#playFavorites").hidden=!tracks.length;
    $("#favoriteRows").innerHTML=tracks.map((t,i)=>trackRow(t,"liked",i,false)).join("");
  }
  function queue(){
    if($("#deckPreview").hidden)return;
    const start=state.currentIdx+1;
    $("#deckFocus").disabled=!state.current;
    $("#deckQueue").textContent="Очередь · "+state.queue.length;
    const next=state.queue.slice(start,start+3);
    $("#deckTracks").innerHTML=next.map((t,i)=>
      '<button data-next="'+(start+i)+'" title="'+esc(t.title+" · "+t.artist)+'">'+coverImg(t,"deck-cover")+
      '<span>'+esc(t.title)+'<small>'+esc(t.artist)+'</small></span></button>').join("")||
      '<span class="muted">Дальше нет треков</span>';
  }
  function expand(open){
    const button=$("#deckToggle");
    button.setAttribute("aria-expanded",open);
    button.title=open?"Свернуть панель плеера":"Развернуть панель плеера";
    button.setAttribute("aria-label",button.title);
    $("#deckPreview").hidden=!open;
    queue();
  }
  async function trends(refresh){
    const button=$("#buzzRefresh"),status=$("#buzzState"),list=$("#buzzTracks");
    if(button.disabled)return;
    button.disabled=true;
    status.textContent="Загружаем подборку SoundCloud…";
    list.setAttribute("aria-busy","true");
    try{
      const data=await soundcloudTrends(refresh);
      const messages={
        unavailable:"Для загрузки нужен доступ к API SoundCloud. Подборку можно открыть по ссылке выше.",
        network:"Нет связи с SoundCloud. Проверьте подключение и повторите попытку.",
        denied:"SoundCloud не дал доступ к подборке. Откройте её на сайте.",
        empty:"В подборке пока нет доступных треков."
      };
      status.textContent=data.status==="ok"?(data.cached?"Из кеша · ":"Обновлено · ")+
        new Date(data.updated*1000).toLocaleString("ru",{dateStyle:"short",timeStyle:"short"}):messages[data.status];
      list.replaceChildren(...data.tracks.map(t=>{
        const link=document.createElement("div");
        link.className="buzz-track";
        link.insertAdjacentHTML("beforeend",Focus.badge("soundcloud"));
        const img=new Image(48,48);
        img.loading="lazy";img.alt="";img.referrerPolicy="no-referrer";
        img.onerror=()=>{img.onerror=null;img.src=APP_ART};
        img.src=t.cover||APP_ART;
        const name=document.createElement("b"),artist=document.createElement("span");
        name.textContent=t.title;artist.textContent=t.artist;link.append(img,name,artist);
        return link;
      }));
    }finally{
      button.disabled=false;list.removeAttribute("aria-busy");
    }
  }
  function init(){
    $("#playFavorites").onclick=()=>{
      const rows=state.liked.filter(libraryPlayable);
      if(rows.length)playFromList(rows,0,null,false,null,window.MobileAudio?null:favoritesOrigin);
      else toast("Нет доступных записей. Откройте файлы или подключите источник.");
    };
    $("#sideImport").onclick=()=>Collection.openImport();
    $("#deckToggle").onclick=()=>{setPlayerPanel();expand($("#deckPreview").hidden);};
    document.addEventListener("pointerdown",e=>{
      if(!$("#deckPreview").hidden && !e.target.closest("#deckToggle,#deckPreview"))expand(false);
    });
    $("#deckFocus").onclick=openFs;
    $("#deckQueue").onclick=()=>$("#queueBtn").click();
    $("#deckTracks").onclick=e=>{
      const button=e.target.closest("[data-next]");
      if(button)playAt(+button.dataset.next);
    };
    new MutationObserver(()=>{
      if(document.body.dataset.deck!=="dynamic" && !$("#deckPreview").hidden)expand(false);
    }).observe(document.body,{attributes:true,attributeFilter:["data-deck"]});
    $("#buzzRefresh").onclick=()=>trends(true);
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){
        observer.disconnect();trends(false);
      }
    },{root:$("#main"),rootMargin:"180px"});
    observer.observe($("#buzz"));
  }
  return {init,queue,favorites,collection,suggestions,enter};
})();
