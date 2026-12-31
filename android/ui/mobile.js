'use strict';
document.documentElement.classList.add('phone');
document.documentElement.style.setProperty('--safe-top',(window.Maclourier?.topInset?.()||0)+'px');
window.MobileAudio = (() => {
  const events=new EventTarget(), files=new Map(), pending=new Map();
  let generation=0, serial=0, position=0, volume=1, muted=false;
  const emit=type=>events.dispatchEvent(new Event(type));
  const send=(op,args={})=>window.Maclourier?.post(JSON.stringify({op,generation,...args}));
  let queueKey='',nativeRows=[];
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
      emit('trackchange');
      emit('timeupdate');
    },
    clearCatalog:PhoneSearch.clear,
    showCatalog:PhoneSearch.show,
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
      for(const row of rows){
        files.set(row.id,row.preview);
        unavailableCovers.delete(row.cover);
      }
      state.localTracks=rows;
      renderUserLists();rebuildWave();
      if(added){switchView('local');toast('Файлов в медиатеке: '+rows.length)}
    },
    back(){
      const picker=document.querySelector('#phoneColor[open]');
      if(picker){picker.close();return true}
      const pop=document.querySelector(':popover-open');
      if(pop){pop.hidePopover();return true}
      if(document.querySelector('#modalRoot')?.open){closeModal();return true}
      const stage=document.querySelector('#fsView');
      if(stage.classList.contains('with-lyrics')){Lyrics.hide();return true}
      if(stage.classList.contains('with-queue')){showStageQueue(false);return true}
      if(!document.querySelector('#fsView').classList.contains('hidden')){closeFs();return true}
      const back=document.querySelector('.view.active > .phone-back');
      if(back){back.click();return true}
      if(document.querySelector('#view-playlist.active')){switchView('library');return true}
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
    setupPhone();
    el('#chartGrid').previousElementSibling.querySelector('h2').textContent='Чарт Audius';
    el('#searchInput').placeholder='Поиск музыки';
    el('#uploadZone b').textContent='Добавьте музыку с телефона';
    el('#fileInput').addEventListener('click',e=>{e.preventDefault();send('pick')});
    el('.np-info').addEventListener('click',()=>openFs());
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
