'use strict';
// Catalogue hits are metadata. Only queue a file or a stream Media3 can play.
const PhoneSearch=(()=>{
  const kinds=['all','youtube','soundcloud','audius','ytmusic','apple','deezer','local'];
  let clearListeners, selection=0;
  function clear(){
    ++selection;
    clearListeners?.();
    clearListeners=null;
    document.querySelector('#mobileSources')?.remove();
    document.querySelector('#mobileCatalog')?.remove();
    document.querySelector('#searchResults').replaceChildren();
    document.querySelector('#searchMeta').textContent='';
    state.lists.search=state.lists.searchView=[];
  }
  function show(query,current){
    const nav=document.createElement('nav'), panel=document.createElement('div');
    nav.id='mobileSources';panel.id='mobileCatalog';
    nav.setAttribute('aria-label','Источники поиска');
    $('#searchInput').value=query;
    $('#searchMeta').before(nav,panel);
    const results=new Map([['local',MusicIndex.select(state.localTracks,'local',query)]]);
    const resolved=new Map(),errors=new Map();
    let active='all',ticket=0,selected=null;
    const valid=()=>current()&&nav.isConnected;
    const localTitles=new Map();
    const titleKey=t=>String(t.title||'').normalize('NFKC').toLowerCase().replace(/ё/g,'е').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
    for(const track of state.localTracks){
      const k=titleKey(track);
      if(!localTitles.has(k))localTitles.set(k,[]);
      localTitles.get(k).push(track);
    }
    const match=(t,rows)=>rows?.find(r=>fullSource(r)&&matchesRecording(t,r));
    function recording(t){
      if(t.source==='local'||t.source==='audius')return fullSource(t)?t:null;
      if(!resolved.has(t)){
        resolved.set(t,match(t,localTitles.get(titleKey(t)))||match(t,results.get('audius')));
      }
      return resolved.get(t);
    }
    function mark(){
      const playing=t=>{
        const r=t&&recording(t);
        return r&&state.current&&state.playing&&key(r)===key(state.current);
      };
      const tracks=state.lists.searchView;
      const highlighted=state.playing&&(tracks.includes(selected)&&playing(selected)?selected:tracks.find(playing));
      for(const row of panel.querySelectorAll('.phone-result')){
        row.classList.toggle('is-playing',tracks[row.dataset.index]===highlighted);
      }
    }
    for(const event of ['playing','pause','trackchange'])MobileAudio.addEventListener(event,mark);
    clearListeners=()=>{for(const event of ['playing','pause','trackchange'])MobileAudio.removeEventListener(event,mark)};
    async function choose(t,menu,button){
      const request=++selection,seq=playSequence;
      const stillCurrent=()=>valid()&&request===selection&&seq===playSequence&&$('#view-search').classList.contains('active');
      $('#searchInput').blur();
      let found=recording(t);
      if(!found){
        button.setAttribute('aria-busy','true');
        const rows=await catalogue('audio.search',{query:t.artist+' '+t.title},11000).catch(()=>null);
        button.removeAttribute('aria-busy');
        if(!stillCurrent())return;
        found=recording(t)||match(t,rows);
        if(!found){toast(rows?'Полная запись недоступна в плеере':'Нет совпадения на телефоне. Audius недоступен.');return}
        resolved.set(t,found);
      }
      if(!stillCurrent())return;
      if(menu){
        state.lists.phoneMenu=[found];
        const anchor=panel.querySelectorAll('.phone-more')[state.lists.searchView.indexOf(t)];
        if(!anchor)return;
        const box=anchor.getBoundingClientRect();
        trackMenu(anchor,box.right,box.bottom);
        return;
      }
      const queue=[...new Map(state.lists.searchView.map(recording).filter(Boolean).map(r=>[key(r),r])).values()];
      selected=t;
      if(t!==found)toast('Источник аудио · '+SRC_LABEL[found.source]);
      playFromList(queue,queue.findIndex(r=>key(r)===key(found)));
    }
    function render(){
      if(!valid())return;
      const all=active==='all';
      const groups=['local','audius','youtube','soundcloud','ytmusic','apple','deezer'].map(k=>results.get(k)||[]);
      const rows=all?[]:results.get(active);
      if(all){
        const max=Math.max(...groups.map(group=>group.length));
        for(let i=0;i<max;i++)for(const group of groups)if(group[i])rows.push(group[i]);
      }
      state.lists.searchView=rows||[];
      state.lists.search=[...results.get('local'),...(results.get('audius')||[])];
      panel.replaceChildren();
      if(!rows?.length){
        const waiting=all?results.size<kinds.length-1:!results.has(active);
        const failed=all?kinds.slice(1,-1).every(k=>results.get(k)===null):rows===null;
        panel.textContent=waiting?'Ищем…':failed?(all?'Сервисы недоступны':errors.get(active)||'Сервис недоступен'):'Нет результатов';
        if(!waiting&&failed){
          const retry=document.createElement('button');
          retry.className='retry-catalog';retry.textContent='Повторить поиск';
          retry.onclick=()=>{
            if(all)return doSearch(query);
            results.delete(active);render();load(active);
          };
          panel.append(retry);
        }
        return;
      }
      const title=document.createElement('h2');title.textContent='Треки';panel.append(title);
      const fragment=document.createDocumentFragment();
      rows.forEach((t,index)=>{
        const row=document.createElement('div');
        row.className='phone-result';row.dataset.index=index;
        row.innerHTML='<button class="mobile-track"><img loading="lazy" data-cover alt=""><span><b></b><small></small></span>'+
          '<svg class="playing-bars" viewBox="0 0 16 16" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M3 14V8m5 6V2m5 12V6"/></svg><small></small></button>'+
          '<button class="phone-more" data-list="phoneMenu" data-idx="0" aria-label="Действия с треком">'+phoneDots+'</button>';
        const play=row.firstElementChild,more=row.lastElementChild;
        play.querySelector('img').src=recording(t)?.cover||t.cover||APP_ART;
        play.querySelector('b').textContent=t.title;
        play.querySelector('span small').textContent=t.artist;
        play.lastElementChild.textContent=SRC_LABEL[t.source];
        play.onclick=()=>choose(t,false,play);
        more.onclick=()=>choose(t,true,more);
        fragment.append(row);
      });
      panel.append(fragment);mark();
    }
    for(const kind of kinds){
      const tab=document.createElement('button');
      tab.dataset.kind=kind;
      tab.textContent=kind==='all'?'Все':SRC_LABEL[kind];
      tab.setAttribute('aria-pressed',String(kind===active));
      tab.onclick=()=>{
        ++selection;active=kind;
        for(const b of nav.children)b.setAttribute('aria-pressed',String(b===tab));
        render();
      };
      nav.append(tab);
    }
    render();
    async function load(kind){
      try{
        const rows=await (kind==='audius'?catalogue('audio.search',{query},11000):
          kind==='apple'?searchApple(query,null):kind==='deezer'?searchDeezer(query,null):catalogue('catalog',{kind,query}));
        if(!valid())return;
        if(kind==='audius')for(const [t,r] of resolved)if(!r)resolved.delete(t);
        results.set(kind,rows.map(t=>({...t,source:kind,cover:['youtube','ytmusic'].includes(kind)?
          'https://i.ytimg.com/vi/'+t.id+'/default.jpg':t.cover})));
      }catch(error){
        if(valid()){
          results.set(kind,null);
          errors.set(kind,error.message);
        }
      }
      if(valid()&&(active==='all'||active===kind||kind==='audius')&&!ticket)ticket=requestAnimationFrame(()=>{ticket=0;render()});
    }
    return Promise.all(kinds.slice(1,-1).map(load));
  }
  return {clear,show};
})();
