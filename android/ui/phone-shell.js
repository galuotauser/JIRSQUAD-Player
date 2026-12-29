'use strict';
const phoneDots='<svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>';

function setupPhone(){
  const el=s=>document.querySelector(s);
  const make=(tag,id,parent)=>{
    const node=document.createElement(tag);
    node.id=id;parent.append(node);return node;
  };
  // Keep the existing buttons and their keyboard shortcuts and playback handlers.
  const dock=make('div','phoneDock',el('#app'));
  dock.append(el('#playerBar'),el('#sidebar'));
  const nav=el('#sidebar .nav');
  nav.querySelector('[data-view=library] .navigation-label').textContent='Медиатека';
  const profile=el('#sidebar [data-view=services]');
  profile.querySelector('.nav-ico').replaceChildren(el('#sidebar [data-view=artists] svg').cloneNode(true));
  profile.querySelector('.navigation-label').textContent='Профиль';
  profile.setAttribute('aria-label','Профиль');
  nav.append(profile);
  const shortcuts=make('nav','phoneLibrary',el('#view-library'));
  el('#view-library .hub-heading').after(shortcuts);
  shortcuts.setAttribute('aria-label','Разделы медиатеки');
  for(const name of ['local','liked','history','artists','playlist']){
    const button=name==='playlist'?el('#shelfButton'):el('#sidebar [data-view='+name+']');
    shortcuts.append(button);
  }
  el('#view-services .section-title').firstChild.textContent='Профиль ';
  el('#recentHeading').textContent='Недавно слушали';
  el('#view-search .section-title').textContent='Поиск';
  el('#view-search .hub-heading').after(el('#topbar .search-box'));
  el('#searchInput').setAttribute('enterkeyhint','search');
  el('#searchInput').addEventListener('keydown',e=>{if(e.key==='Enter')e.target.blur()});
  const actions=make('div','phoneActions',el('#fsView .fs-inner'));
  for(const [id,title] of [['fsLyricsBtn','Текст'],['fsQueueBtn','Очередь']]){
    const button=el('#'+id);
    button.replaceChildren(button.querySelector('svg'),title);
    actions.append(button);
  }
  const close=el('#fsCloseBtn');
  close.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 9 7 7 7-7"/></svg>';
  const header=make('div','phoneStageHeader',el('#fsView'));
  header.append(close,'Сейчас играет');
  const more=make('button','phoneStageMore',header);
  more.innerHTML=phoneDots;
  more.setAttribute('aria-label','Действия с треком');
  more.onclick=()=>{
    el('#fsView').append(el('#trackMenu'));
    const box=more.getBoundingClientRect();
    more.dataset.list='queue';more.dataset.idx=state.currentIdx;
    trackMenu(more,box.right,box.bottom);
  };
  el('#fsView .fs-meta').append(el('#fsLikeBtn'));
  el('.fs-controls').prepend(el('#shuffleBtn'));
  el('#fsView').removeAttribute('aria-owns');
  const art=make('div','phoneStageArt',el('#fsView')),cover=el('#fsCover');
  function updateArt(){
    art.hidden=false;
    art.style.backgroundImage='url('+JSON.stringify(cover.src)+')';
  }
  cover.addEventListener('load',updateArt);
  if(cover.complete)updateArt();
  // Decorative ticks use the transport's real seek position, including while dragging.
  const rail=el('#fsBar .transport-rail');
  for(let n=0;n<68;n++){
    const tick=document.createElement('span');
    tick.style.setProperty('--tick',String(n/68));
    tick.style.height=(16+Math.abs(Math.sin(n*.27)*Math.cos(n*.11)+.34*Math.sin(n*2.7))*59)+'%';
    rail.append(tick);
  }
}
