'use strict';
document.documentElement.classList.add('phone');
window.MobileAudio = (() => {
  const events=new EventTarget(), files=new Map(), pending=new Map();
  let generation=0, serial=0, position=0, volume=1, muted=false;
  const emit=type=>events.dispatchEvent(new Event(type));
  const send=(op,args={})=>window.Jirsquad?.post(JSON.stringify({op,generation,...args}));
  const api=Object.assign(events,{
    duration:NaN,paused:true,ended:false,readyState:0,error:null,
    hasFile:id=>files.has(id),file:id=>files.get(id),
    getAttribute:name=>name==='src'?api.src:null,
    removeAttribute(name){
      if(name!=='src')return;
      ++generation;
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
      send('prepare',{url,title,artist});
    }},
    volume:{get:()=>volume,set:v=>{volume=v;volumeChanged()}},
    muted:{get:()=>muted,set:v=>{muted=v;volumeChanged()}}
  });
  document.addEventListener('DOMContentLoaded',()=>{
    const el=s=>document.querySelector(s);
    el('#chartGrid').previousElementSibling.querySelector('h2').textContent='Чарт Audius';
    el('#searchInput').placeholder='Поиск на телефоне и в Audius';
    el('#uploadZone b').textContent='Добавьте музыку с телефона';
    el('#fileInput').addEventListener('click',e=>{e.preventDefault();send('pick')});
    el('.np-info').addEventListener('click',()=>openFs());
    el('#sidebar [data-view="search"]').addEventListener('click',()=>el('#searchInput').focus());
    let start;
    el('#fsView').addEventListener('touchstart',e=>{start=e.target.closest('.fs-art-stage')?e.touches[0]:null},{passive:true});
    el('#fsView').addEventListener('touchend',e=>{
      if(!start)return;
      const dx=e.changedTouches[0].clientX-start.clientX,dy=e.changedTouches[0].clientY-start.clientY;
      start=null;
      if(dy>85&&dy>Math.abs(dx))closeFs();
      else if(Math.abs(dx)>65&&Math.abs(dx)>Math.abs(dy)*1.5)dx<0?next(true):prev();
    });
    send('library');
  });
  return api;
})();
