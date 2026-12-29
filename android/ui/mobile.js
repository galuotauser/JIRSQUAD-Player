'use strict';
document.documentElement.classList.add('phone');
window.MobileAudio = (() => {
  const events=new EventTarget(), files=new Map(), pending=new Map();
  let generation=0, serial=0, position=0, volume=1, muted=false;
  const emit=type=>events.dispatchEvent(new Event(type));
  const send=(op,args={})=>window.Jirsquad?.post(JSON.stringify({op,generation,...args}));
  let queueKey='',nativeRows=[];
  let embedRequest=null;
  function queueData(){
    const playable=t=>t && (files.has(t.id)||t.source==='audius'&&fullSource(t));
    let first=state.currentIdx,last=first;
    if(!playable(state.current)||state.current!==state.queue[first])return null;
    while(first>0&&playable(state.queue[first-1]))first--;
    while(playable(state.queue[last+1]))last++;
    const items=state.queue.slice(first,last+1).map(t=>({url:files.get(t.id)||t.preview,title:t.title,artist:t.artist}));
    return {items,first,index:state.currentIdx-first,shuffle:state.shuffle&&!state.waveActive,
      repeat:state.repeat===1&&items.length!==state.queue.length?0:state.repeat};
  }
  function remember(data){
    nativeRows=data.items;
    queueKey=JSON.stringify([data.first,data.shuffle,data.repeat,data.items.map(t=>t.url)]);
  }
  const api=Object.assign(events,{
    duration:NaN,paused:true,ended:false,readyState:0,error:null,
    hasFile:id=>files.has(id),file:id=>files.get(id),
    embedFailed(id){
      if(embedRequest?.id!==id)return;
      const {play,revision}=embedRequest;
      embedRequest=null;
      if(!play.isConnected||revision!==generation)return;
      toast('Ищем совпадение на телефоне и в Audius');
      play.click();
    },
    syncQueue(){
      if(!api.url||!queueKey)return;
      const data=queueData();
      if(!data||data.items[data.index].url!==api.url)return;
      const old=queueKey;
      remember(data);
      if(old!==queueKey)send('queue',data);
    },
    transition(g,index,offset,ms,duration){
      const t=state.queue[index],row=nativeRows[offset];
      if(g!==generation||!row||!t||row.url!==(files.get(t.id)||t.preview))return;
      const direction=index<state.currentIdx?-1:1;
      position=Math.max(0,ms/1000);
      Object.assign(api,{url:row.url,duration:duration>0?duration/1000:t.duration||NaN,ended:false,error:null});
      state.currentIdx=index;state.current=t;playingSource=null;failedIndices.clear();
      activeSequence=++playSequence;
      if(state.playing){historySequence=playSequence;pushHistory(t)}
      updateNowPlaying(direction);refreshPlayingMarks();
      if(!document.querySelector('#queueDrawer').classList.contains('hidden')){renderQueue();revealQueueTrack()}
      if('mediaSession' in navigator)updateMediaSession();
      emit('timeupdate');
    },
    clearCatalog(){
      embedRequest=null;
      document.querySelector('#mobileSources')?.remove();
      document.querySelector('#mobileCatalog')?.remove();
      document.querySelector('#view-search').classList.remove('external-catalog');
    },
    showCatalog(query,current){
      const nav=document.createElement('nav'), panel=document.createElement('div');
      nav.id='mobileSources';panel.id='mobileCatalog';
      nav.setAttribute('aria-label','Источники поиска');
      document.querySelector('#searchMeta').before(nav,panel);
      const results=new Map();
      let active='player',selection=0;
      const valid=()=>current() && nav.isConnected;
      function select(kind){
        active=kind;
        ++selection;
        document.querySelector('#view-search').classList.toggle('external-catalog',kind!=='player');
        for(const b of nav.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.kind===kind));
        panel.replaceChildren();
        if(kind==='player')return;
        const rows=results.get(kind);
        if(!rows?.length){
          panel.textContent=rows===undefined?'Ищем…':rows===null?'Сервис недоступен. Выберите другой источник.':'Нет результатов';
          return;
        }
        const embedded=['ytmusic','youtube','soundcloud'].includes(kind);
        panel.textContent=embedded?'Слушать в приложении':'Ищем запись на телефоне, в Audius и YouTube Music';
        for(const t of rows){
          const video=kind==='ytmusic'||kind==='youtube';
          const a=document.createElement('button'),img=document.createElement('img'),label=document.createElement('span'),artist=document.createElement('small');
          a.className='mobile-track';img.alt='';img.loading='lazy';img.dataset.cover='';
          img.src=video?'https://i.ytimg.com/vi/'+t.id+'/default.jpg':t.cover||'app-icon.png';
          label.textContent=t.title;artist.textContent=t.artist;label.append(artist);
          a.append(img,label);panel.append(a);
          const play=document.createElement('button');
          play.className='btn-ghost';
          play.textContent='Найти запись в плеере';
          play.hidden=!embedded;
          panel.append(play);
          function openWidget(track){
            ++selection;
            const id=++serial;
            embedRequest={id,play,revision:generation};
            send('embed',{id,track});
          }
          let triedVideo=false;
          a.onclick=()=>embedded?openWidget(video?t.id:t.external.soundcloud):play.click();
          play.onclick=async()=>{
            const revision=generation, ticket=++selection;
            const current=()=>valid()&&play.isConnected&&revision===generation&&ticket===selection;
            play.hidden=false;play.disabled=true;play.textContent='Ищем запись…';
            const match=rows=>rows.find(r=>matchesRecording(t,r)&&fullSource(r));
            const query=t.artist+' '+t.title;
            const found=match(state.localTracks)||match(state.lists.search)||match(await catalogue('audio.search',{query},11000).catch(()=>[]));
            let clip;
            if(!found&&!embedded&&!triedVideo&&current()){
              const clips=await catalogue('catalog',{kind:'ytmusic',query}).catch(()=>[]);
              clip=clips.find(r=>matchesRecording(t,r));
            }
            play.disabled=false;play.textContent='Найти запись в плеере';
            if(!current()){play.hidden=!embedded;return}
            if(found){play.hidden=!embedded;playFromList([found],0)}
            else if(clip){triedVideo=true;play.hidden=true;openWidget(clip.id)}
            else {triedVideo=false;play.textContent='Запись не найдена · повторить'}
          };
        }
      }
      for(const kind of ['player','ytmusic','soundcloud','youtube','deezer','apple']){
        const b=document.createElement('button');
        b.dataset.kind=kind;b.textContent=kind==='player'?'Телефон и Audius':SRC_LABEL[kind];
        b.onclick=()=>select(kind);nav.append(b);
        if(kind==='player')continue;
        const job=kind==='deezer'?searchDeezer(query,null):kind==='apple'?searchApple(query,null):catalogue('catalog',{kind,query});
        job.catch(()=>null).then(rows=>{
          if(!valid())return;
          results.set(kind,rows);
          b.textContent+=' · '+(rows?.length??'—');
          if(active===kind)select(kind);
        });
      }
      select(active);
    },
    getAttribute:name=>name==='src'?api.src:null,
    removeAttribute(name){
      if(name!=='src')return;
      ++generation;
      queueKey='';nativeRows=[];
      send('stop');position=0;
      Object.assign(api,{url:'',duration:NaN,ended:false,paused:true,readyState:0,error:null});
      emit('emptied');
    },
    load(){},
    async play(){send('play')},
    pause(){if(!api.paused)send('pause')},
    update(g,event,time,duration){
      if(g!==generation)return;
      position=time/1000;
      if(duration>0)api.duration=duration/1000;
      if(event==='loadedmetadata')api.readyState=4;
      if(event==='playing'){api.paused=false;api.ended=false}
      if(event==='pause'||event==='ended')api.paused=true;
      if(event==='ended')api.ended=true;
      if(event==='error')api.error={code:2};
      emit(event);
    },
    request(op,args={},timeout=15000){
      if(op==='tray')return Promise.resolve(false);
      if(op==='riff.lyrics')return Promise.resolve(null);
      if(!['audio.search','audio.trending','lyrics.find','catalog'].includes(op))
        return Promise.reject(Error('Этот источник пока недоступен на Android'));
      return new Promise((resolve,reject)=>{
        const id=++serial;
        const timer=setTimeout(()=>{pending.delete(id);reject(Error('Источник не ответил вовремя'))},timeout);
        pending.set(id,{resolve,reject,timer});
        send('request',{opName:op,id,args});
      });
    },
    reply(id,value,error){
      const entry=pending.get(id);if(!entry)return;
      clearTimeout(entry.timer);pending.delete(id);
      if(error)entry.reject(Error(error));else entry.resolve(value);
    },
    tracks(rows,added){
      for(const row of rows)files.set(row.id,row.preview);
      state.localTracks=rows;
      renderUserLists();rebuildWave();
      if(added){switchView('local');toast('Файлов в медиатеке: '+rows.length)}
    },
    back(){
      const pop=document.querySelector(':popover-open');
      if(pop){pop.hidePopover();return true}
      if(!document.querySelector('#fsView').classList.contains('hidden')){closeFs();return true}
      if(!document.querySelector('#view-home').classList.contains('active')){switchView('home');return true}
      return false;
    }
  });
  const volumeChanged=()=>{send('volume',{value:muted?0:volume});emit('volumechange')};
  Object.defineProperties(api,{
    currentTime:{get:()=>position,set:v=>{position=v;send('seek',{ms:Math.round(v*1000)});emit('seeked')}},
    src:{get:()=>api.url,set:url=>{
      api.url=url; const {title,artist}=state.current;
      const data=queueData();
      if(data&&data.items[data.index].url===url){remember(data);send('prepare',{url,...data})}
      else send('prepare',{url,items:[{url,title,artist}],index:0,first:state.currentIdx});
    }},
    volume:{get:()=>volume,set:v=>{volume=v;volumeChanged()}},
    muted:{get:()=>muted,set:v=>{muted=v;volumeChanged()}}
  });
  document.addEventListener('DOMContentLoaded',()=>{
    const el=s=>document.querySelector(s);
    el('#chartGrid').previousElementSibling.querySelector('h2').textContent='Чарт Audius';
    el('#searchInput').placeholder='Поиск музыки';
    el('#uploadZone b').textContent='Добавьте музыку с телефона';
    el('#fileInput').addEventListener('click',e=>{e.preventDefault();send('pick')});
    el('.np-info').addEventListener('click',()=>openFs());
    el('#sidebar [data-view="search"]').addEventListener('click',()=>el('#searchInput').focus());
    const stage=el('#fsView .fs-art-stage');
    let start;
    function reset(){start=null;stage.style.translate=''}
    stage.addEventListener('touchcancel',reset);
    stage.addEventListener('touchstart',e=>{
      reset();
      if(e.touches.length===1)start=e.touches[0];
    },{passive:true});
    stage.addEventListener('touchmove',e=>{
      if(e.touches.length!==1)return reset();
      if(!start)return;
      const dx=e.touches[0].clientX-start.clientX;
      if(Math.abs(dx)>Math.abs(e.touches[0].clientY-start.clientY)*1.5)
        stage.style.translate=Math.max(-12,Math.min(12,dx*.14))+'px';
    },{passive:true});
    stage.addEventListener('touchend',e=>{
      if(!start)return;
      const dx=e.changedTouches[0].clientX-start.clientX,dy=e.changedTouches[0].clientY-start.clientY;
      reset();
      if(dy>85&&dy>Math.abs(dx))closeFs();
      else if(Math.abs(dx)>65&&Math.abs(dx)>Math.abs(dy)*1.5 && state.queue.length)
        dx<0?next(true):playAt((state.currentIdx+state.queue.length-1)%state.queue.length,false,null,false,-1);
    });
    send('library');
  });
  return api;
})();
