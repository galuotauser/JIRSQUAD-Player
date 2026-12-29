'use strict';
const phoneDots='<svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>';

function setupPhone(){
  const el=s=>document.querySelector(s);
  el('#gameMode').closest('article').remove();
  el('#gamePill').remove();
  setupPhoneColor();
  el('#waveBar .transport-rail').append(el('#curTime'));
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
  el('#view-library .section-title').textContent='Медиатека';
  const play=el('#libraryPlay');
  play.setAttribute('aria-label',play.textContent);
  play.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4v16l13-8z"/></svg>';
  const labels={local:'Файлы',liked:'Избранное',history:'История',artists:'Артисты',playlist:'Плейлисты'};
  for(const [name,label] of Object.entries(labels)){
    const button=name==='playlist'?el('#shelfButton'):el('#sidebar [data-view='+name+']');
    button.querySelector('.navigation-label').textContent=label;
    shortcuts.append(button);
    if(name==='playlist')continue;
    const back=document.createElement('button');
    back.className='phone-back';
    back.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m15 5-7 7 7 7"/></svg>Медиатека';
    back.onclick=()=>switchView(back.dataset.from||'library');
    button.addEventListener('click',()=>{
      back.dataset.from='library';
      back.lastChild.textContent='Медиатека';
    });
    el('#view-'+name).prepend(back);
  }
  const quick=make('nav','phoneQuick',el('#view-home'));
  el('#mixTools').before(quick);
  quick.after(el('#homeArtists'));
  const add=make('button','phoneAddMusic',el('#view-home'));
  el('#waveGrid').after(add);
  add.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14M12 5v14"/></svg>Добавить музыку с телефона';
  add.onclick=()=>el('#chooseFiles').click();
  quick.setAttribute('aria-label','Быстрый доступ');
  for(const name of ['local','liked','history']){
    const link=document.createElement('button');
    link.append(shortcuts.querySelector('[data-view='+name+'] svg').cloneNode(true),labels[name]);
    link.onclick=()=>{
      const back=el('#view-'+name+' .phone-back');
      back.dataset.from='home';
      back.lastChild.textContent='Главная';
      switchView(name);
    };
    quick.append(link);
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
    art.hidden=cover.classList.contains('app-art');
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

function setupPhoneColor(){
  const dialog=document.createElement('dialog');
  dialog.id='phoneColor';
  dialog.setAttribute('aria-labelledby','colorTitle');
  dialog.innerHTML=`
    <h2 id="colorTitle">Акцентный цвет</h2>
    <div id="colorPlane" aria-hidden="true"><i></i></div>
    <input id="colorHue" type="range" min="0" max="359" aria-label="Оттенок">
    <div id="colorSamples"></div>
    <label class="color-value"><i></i>HEX<input id="colorHex" maxlength="7" spellcheck="false" autocomplete="off"></label>
    <div class="color-actions"><button>Отмена</button><button class="btn-primary">Готово</button></div>`;
  document.body.append(dialog);
  const find=s=>dialog.querySelector(s);
  const plane=find('#colorPlane'),hue=find('#colorHue'),hex=find('#colorHex');
  const save=find('.btn-primary'),samples=find('#colorSamples');
  let input,s,v;
  function paint(color){
    dialog.style.setProperty('--sample',color);
    plane.style.backgroundColor='hsl('+hue.value+' 100% 50%)';
    plane.firstChild.style.left=s*100+'%';
    plane.firstChild.style.top=(1-v)*100+'%';
    hex.value=color.toUpperCase();
    save.disabled=false;
    for(const button of samples.children)button.setAttribute('aria-pressed',String(button.dataset.color===color.toLowerCase()));
  }
  function select(color){
    const [r,g,b]=color.slice(1).match(/../g).map(x=>parseInt(x,16)/255);
    v=Math.max(r,g,b);
    const d=v-Math.min(r,g,b);
    s=v?d/v:0;
    hue.value=d?Math.round(60*(v===r?(g-b)/d:v===g?2+(b-r)/d:4+(r-g)/d)+360)%360:0;
    paint(color);
  }
  function update(){
    const channel=n=>{
      const k=(n+Number(hue.value)/60)%6;
      return Math.round(255*v*(1-s*Math.max(0,Math.min(k,4-k,1)))).toString(16).padStart(2,'0');
    };
    paint('#'+channel(5)+channel(3)+channel(1));
  }
  for(const color of ['#ff995e','#ff667f','#c794ff','#789aff','#57ccdf','#62d698','#faf6ed','#000000']){
    const b=document.createElement('button');
    b.dataset.color=color;b.style.setProperty('--swatch',color);
    b.setAttribute('aria-label',color);
    b.onclick=()=>select(color);
    samples.append(b);
  }
  function pick(e){
    const box=plane.getBoundingClientRect();
    const clamp=n=>Math.min(1,Math.max(0,n));
    s=clamp((e.clientX-box.left)/box.width);
    v=1-clamp((e.clientY-box.top)/box.height);
    update();
  }
  plane.onpointerdown=e=>{
    if(!e.isPrimary)return;
    plane.setPointerCapture(e.pointerId);pick(e);
  };
  plane.onpointermove=e=>{if(plane.hasPointerCapture(e.pointerId))pick(e)};
  hue.oninput=()=>{
    if(!v)v=1;
    if(!s)s=1;
    update();
  };
  hex.oninput=()=>{
    save.disabled=!/^#?[\da-f]{6}$/i.test(hex.value);
    if(!save.disabled)select('#'+hex.value.slice(-6));
  };
  find('.color-actions button').onclick=()=>dialog.close();
  save.onclick=()=>{
    input.value=hex.value.toLowerCase();
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.dispatchEvent(new Event('change',{bubbles:true}));
    dialog.close();
  };
  for(const field of document.querySelectorAll('[data-accent-picker]')){
    field.setAttribute('aria-haspopup','dialog');
    field.onclick=e=>{
      e.preventDefault();
      input=field;
      select(field.value);
      dialog.showModal();
    };
  }
}
