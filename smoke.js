"use strict";
window.smokeResults = {};
// Render actual recent rows with short/long titles, one and two-digit ranks,
// a playing mark and a long duration, without writing the user's history.
function sampleRecentRows(){
  const grid=$("#recentGrid"),current=state.current;
  const samples=Array.from({length:12},(_,i)=>({...DEMO[i%DEMO.length],id:"sample-"+i,
    title:i%3===0?"После дождя · полная версия записи":DEMO[i%DEMO.length].title,
    duration:i===8?7249:107+i*8}));
  try{
    state.current=samples[0];
    grid.innerHTML=samples.map((t,i)=>trackRow(t,"historyRecent",i,false)).join("");
    $("#recentHeading").hidden=grid.hidden=false;
  }finally{state.current=current;}
}
function alignedPlayer(){
  const get=el=>el.getBoundingClientRect();
  const same=(a,b)=>Math.abs(a-b)<.75;
  const cy=box=>box.top+box.height/2;
  const tools=$$(".player-tools button"), tray=get($(".player-tools"));
  if(tools.length!==3 || !tools.every(el=>{
    const button=get(el), icon=get(el.querySelector("svg"));
    return button.width===button.height && button.width===get(tools[0]).width &&
      same(cy(button),cy(tray)) && same(cy(button),cy(icon)) &&
      same(button.left+button.width/2,icon.left+icon.width/2);
  }))return "tools";
  const rows=$$("#recentGrid .track-row");
  if(rows.length!==12 || !rows[0].classList.contains("playing"))return "recent-fixture";
  const waveCover=$("#waveGrid .tc-cover-wrap");
  if(waveCover && !$("#view-home.show-sleeves") &&
      !same(get(waveCover).left,get(rows[0].querySelector(".tr-cover")).left))return "cover-gutter";
  for(const row of rows){
    const box=get(row), first=get(rows[0]);
    for(const selector of [":scope > :first-child",".tr-cover",".tr-main",".tr-btns",".tr-dur"]){
      const el=row.querySelector(selector), part=get(el), ref=get(rows[0].querySelector(selector));
      if(!same(part.left-box.left,ref.left-first.left) || !same(cy(box),cy(part)) ||
          !same(box.height,first.height) || part.right>box.right+.75 ||
          (selector!==".tr-main" && el.scrollWidth>el.clientWidth+1))
        return ["recent",row.dataset.idx,selector,part.width,el.scrollWidth].join(":");
    }
  }
  return "";
}
// Both the overlay and F11 have to work at all supported window sizes.
function alignedTrackActions(){
  const view=$("#fsView"), body=document.body, original=view.className;
  const full=body.classList.contains("app-fullscreen"), same=(a,b)=>Math.abs(a-b)<.75;
  try{
    view.classList.remove("hidden");
    for(const fullscreen of [true,false]){
      body.classList.toggle("app-fullscreen",fullscreen);
      for(const lyrics of [false,true]){
        view.classList.toggle("with-lyrics",lyrics);
        const close=$("#fsCloseBtn").getBoundingClientRect();
        const text=$("#fsLyricsBtn").getBoundingClientRect();
        if(text.right>=close.left || !same(text.top,close.top) || !same(text.height,close.height))return "track-row";
        const group=$("#fsActions").getBoundingClientRect();
        const caption=$("#windowBar").getBoundingClientRect();
        const center=group.top+group.height/2;
        if(!same(group.left+group.width/2,innerWidth/2) ||
           !same(center,caption.top+caption.height/2) || group.bottom>caption.bottom)return "track-caption";
        if(fullscreen){
          const exit=$("#exitFullscreen").getBoundingClientRect();
          if(!same(exit.top,close.top) || !same(exit.height,close.height) || exit.right>=group.left)return "track-exit";
        }else{
          const logo=$(".brand-cap").getBoundingClientRect(),chrome=$(".window-actions").getBoundingClientRect();
          if(logo.right>=group.left || group.right>=chrome.left || !same(center,logo.top+logo.height/2))return "track-overlap";
        }
        for(const node of $$(".fs-actions button")){
          if(node.id==="fsSpectrumBtn" && (lyrics || motionLimited())){
            if(node.getClientRects().length)return "spectrum-visible";
            continue;
          }
          const box=node.getBoundingClientRect(), icon=node.querySelector("svg").getBoundingClientRect();
          const cy=box.top+box.height/2;
          if(!same(cy,icon.top+icon.height/2))return "track-icon";
          if(document.elementFromPoint(box.left+box.width/2,cy)?.closest("button")!==node)return "track-hit";
        }
      }
    }
  }finally{view.className=original;body.classList.toggle("app-fullscreen",full);}
}
function footerSourceStatus(){
  const original=state.current, source=playingSource, waiting=resolving;
  const clean=()=>!$("#playerBar a[href],#playerBar .source-badge,#npSource") &&
    $("#npPreview").classList.contains("hidden") && !$("#npPreview").textContent;
  try{
    resolving=false;playingSource=null;
    for(const [provider,url] of [["soundcloud","https://soundcloud.com/demo/track"],["audius","https://audius.co/demo/track"]]){
      state.current={source:provider,id:"demo",external:{[provider]:url}};
      syncSource();
      if(!clean() || $("#fsSource").hasAttribute("href") || !$("#fsSource :is(.brand-mark,.brand-mark-art)") ||
        $("#fsSource").title.toLowerCase()!==provider)return false;
    }
    state.current={source:"apple",id:"ap123"};
    playingSource={source:"youtube",id:"demo"};syncSource();
    if($("#playerBar a[href],#playerBar .source-badge") ||
      $("#npPreview").textContent!=="Источник звука: YouTube" || $("#npPreview").classList.contains("hidden") ||
      $("#fsSource").hasAttribute("href") || $("#fsSource").title!=="YouTube")return false;
    resolving=true;syncSource();
    return !$("#playerBar a[href],#playerBar .source-badge") && !!$("#npPreview").textContent &&
      !$("#npPreview").children.length && !$("#npPreview").classList.contains("hidden");
  }finally{state.current=original;playingSource=source;resolving=waiting;syncSource();}
}
window.testScreen = name => {
  switchView(name);
  if(name==="home")sampleRecentRows();
  if(name==="search")renderRecent();
  const items = ["#main", "#playerBar", "#topbar", ".controls", "#app", ".view.active", ".mode-card", ".spotify-card", "#windowBar", ".hero", "#appearanceCard", "#sidebar", ".fs-inner", "#eqPanel"];
  const overflow = items.filter(sel => {
    const el = $(sel);
    return el && el.clientWidth && el.scrollWidth > el.clientWidth + 2;
  });
  if(name==="home"){
    const issue=alignedPlayer() || alignedTrackActions();
    if(issue)overflow.push("onest:"+issue);
    for(const node of $$("#windowBar,#topbar,#sidebar,.nav-item,.hero-btns,.wave-copy,.player-right,.controls,#playerBar,.tc-foot")){
      if(node.clientWidth && node.scrollWidth>node.clientWidth+2)
        overflow.push(["onest",node.id||node.className,node.scrollWidth-node.clientWidth].join(":"));
    }
    const rect=sel=>$(sel).getBoundingClientRect();
    const brand=rect("#windowBar .brand-cap"),search=rect("#topbar .search-box");
    if(brand.width && search.width && brand.right>search.left)overflow.push("brand-overlap");
    const sun=rect(".sun-mark"),frame=rect(".wave-frame"),hero=rect(".wave-sky");
    if(Math.abs(sun.left+sun.width/2-frame.left-.73*frame.width)>1 ||
       Math.abs(sun.top+sun.height/2-frame.top-.54*frame.height)>1 ||
       sun.left<hero.left || sun.right>hero.right || sun.top<hero.top || sun.bottom>hero.bottom)overflow.push("sun");
  }
  if(name==="services"){
    const cards=["#appearanceCard","#sourceSettings",".tray-option","#outputSettings","#waveSettings"];
    const bounds=cards.map(q=>$(q).getBoundingClientRect());
    if(!bounds.every((box,i)=>box.height>0 && (!i||box.top>=bounds[i-1].bottom)))overflow.push("settings:overlap");
    for(const sel of [...cards,"#resetWaveBtn","#outputDevice","#trayEnabled","#wavesPersonal"]){
      const el=$(sel);
      if(el.scrollWidth>el.clientWidth+2)overflow.push("settings:"+sel);
    }
    if($("#view-services :is(#gaplessSettings,#waveOnline,#servicesGrid,#spotifyPanel)"))
      overflow.push("settings:suppressed-controls");
  }
  return {name, width:innerWidth, overflow, ok:!overflow.length};
};
function lyricSample(text) {
  const input=$("#lyricFile"), dt=new DataTransfer();
  dt.items.add(new File([text],"sample.lrc",{type:"text/plain"}));
  input.files=dt.files;
  input.dispatchEvent(new Event("change"));
}
window.testPlayback = async () => {
  try {
    const check = window.smokeResults;
    check.appBranding=[$(".brand-cap img"),$(".logo-icon-img")].every(i=>i?.getAttribute("src")===APP_ART && i.complete && i.naturalWidth>0) &&
      $('link[rel="icon"]')?.getAttribute("href")===APP_ART;
    check.launchFinished=!$("#launch") && !document.querySelector("canvas#visualizer");
    check.launchMotion=motionLimited() || ["mark-arrive","launch-out","mark-release"].every(name=>
      window.__launch.some(([animation,event])=>animation===name && event==="animationstart"));
    switchView("search");
    check.searchToolbar=!!$("#view-search.active") && !$("#view-search :is(.chips,#searchFind,[data-src])");
    $('#servicesGrid [data-platform="vk"]').click();
    check.serviceFilter=state.searchSourceFilter==="vk";
    $("#searchInput").value="Трек";
    $("#clearSearch").click();
    check.clearSearch=!$("#searchInput").value && !lastSearchQuery && document.activeElement===$("#searchInput");
    $("#searchInput").value="Туман & Море";
    $('#servicesGrid [data-platform="youtubeMusic"]').click();
    const ownSearch=$(".provider-actions a");
    check.youtubeMusicOfficial=ownSearch?.target==="_blank" &&
      new URL(ownSearch.href).href==="https://music.youtube.com/search?q=%D0%A2%D1%83%D0%BC%D0%B0%D0%BD+%26+%D0%9C%D0%BE%D1%80%D0%B5" &&
      state.lists.searchView.length===0 && !$("#searchFind");
    const count=state.playlists.length;
    await doSearch("https://music.yandex.ru/users/test/playlists/17?utm_source=public");
    $(".provider-actions button").click();
    check.yandexOfficial=state.searchSourceFilter==="yandex" && $("#view-services.active") &&
      $("#quickImportUrl").value==="https://music.yandex.ru/users/test/playlists/17" && state.playlists.length===count;
    $("#quickImportUrl").value="";
    await doSearch("https://music.youtube.com/watch?v=abcdefghijk");
    check.youtubeMusicTrackIcon=!!$(".provider-panel .brand-badge") && !$(".provider-panel a");
    await doSearch("https://music.yandex.ru/album/27/track/450");
    check.yandexTrackUnavailable=$(".provider-panel a")?.href==="https://music.yandex.ru/album/27/track/450" &&
      $(".provider-panel button")?.textContent==="Найти по названию";
    await doSearch("https://music.yandex.ru/album/419460/track/71263?utm_source=share");
    check.yandexTrackMatch=$(".provider-panel h3")?.textContent==="Gimme Shelter — The Rolling Stones" &&
      $(".provider-panel button")?.textContent==="Слушать совпадение";
    await doSearch("https://invalid.example/private");
    check.rejectForeignLink=!$(".provider-panel") && $("#searchMeta").textContent.includes("не поддерживается");
    $("#clearSearch").click();
    check.searchReset=state.searchSourceFilter==="all" && !$(".provider-panel");
    switchView("find");
    check.footerSources=footerSourceStatus();
    check.matteSurfaces=!$("#optics,feDisplacementMap") &&
      $$(".search-box,.mix-heading")
        .every(el=>[null,"::before","::after"].every(p=>getComputedStyle(el,p).backdropFilter==="none"));
    const pane=$("#playerBar");
    const style=getComputedStyle(pane);
    const glass=matchMedia("(prefers-reduced-transparency:no-preference) and (forced-colors:none)").matches &&
      !document.body.matches(".game-mode,.score-economy");
    const railStyle=getComputedStyle($("#sidebar"));
    check.sidebarGlass=glass?railStyle.backdropFilter.includes("blur") &&
      /rgba|[/]/.test(railStyle.backgroundColor) && railStyle.opacity==="1":railStyle.backdropFilter==="none";
    check.dockSurface=document.body.dataset.theme==="graphite" && style.fontFamily===getComputedStyle(document.body).fontFamily &&
      (glass?style.backdropFilter.includes("blur") && /rgba|[/]/.test(style.backgroundColor):style.backdropFilter==="none");
    switchView("home");
    Collection.openAlbum(DEMO[0],DEMO);
    check.albumGroup=!!$("#view-album.active") && $$("#albumList .track-row").length===10 &&
      $("#albumTitle").textContent===DEMO[0].album && !$("#albumPlay").disabled;
    $("#albumBack").click();check.albumBack=!!$("#view-home.active");
    check.matteNoPointerRepaint=!$("#ambient, #fsBg") && !pane.classList.contains("lit");
    const frame=$(".wave-frame");
    check.mixCover=getComputedStyle(frame,"::before").backgroundImage.includes("horizon.jpg") &&
      !!$("#homeJump button[data-home-view=local]") && $(".sun-mark").naturalWidth>0 &&
      $(".sun-mark").getAttribute("src")===APP_ART;
    check.cinemaPreferences=uiSettings.density==="standard" && uiSettings.size==="regular" &&
      uiSettings.atmosphere===true && document.body.dataset.atmosphere==="on" &&
      !$("#uiDensity,#uiSize,#uiMotion,#uiAtmosphere");
    check.sidebarIcons=$$("#sidebar .nav-item,#shelfButton").every(el=>el.querySelector("svg.folio-glyph[aria-hidden=true] path") &&
      el.hasAttribute("aria-label")) && !$("#sidebar .spotify-sync-row,#spotifySyncBtn");
    const passiveBadge=$("#waveGrid .track-card .brand-badge");
    const now=state.current,queue=state.queue;
    passiveBadge.click();
    check.passiveBadge=state.current===now && state.queue===queue && !passiveBadge.closest("button,a");
    check.mixLayout=$("#view-home").classList.contains("show-sleeves");
    $("#mixLayout").click();
    check.mixList=!$("#view-home").classList.contains("show-sleeves") && uiSettings.waveCards;
    $("#mixLayout").click();
    $("#shelfButton").click();
    check.playlistShelf=$("#shelf").matches(":popover-open") && $("#shelf").contains($("#playlistList"));
    $("#shelf").hidePopover();
    check.offByDefault = !$("#discordEnabled").checked && !$("#gameMode").checked;
    $("#gameMode").click();
    check.game = !$("#gamePill").classList.contains("hidden");
    check.gameStatic=getComputedStyle(pane).animationName==="none" && !pane.classList.contains("lit");
    $("#gamePill").click();
    check.gameOff = !$("#gameMode").checked;
    check.bundledIds=remote.config.spotifyClientId==="598566062b944838b637e7eb1afd6978" && remote.config.discordApplicationId==="1581930618101702729";
    check.noIdPrompt=!$("#discordId") && !$("#spotifyClientId") && !$("#spotifySetup") && !$("#spotifyConnectBtn").disabled;
    $("#discordEnabled").click();
    check.discord = JSON.parse(localStorage.nw_ui).discord === true;
    $("#discordEnabled").click();
    check.discordOff = !JSON.parse(localStorage.nw_ui).discord;
    switchView("search");
    $('#servicesGrid [data-platform="spotify"]').click();
    check.spotifyAccess=!!$("#view-spotify.active") && !$("#spotifyAccess");
    check.publicImport=!!$("#view-spotify.active #spUrl") && !!$("#spAccountSlot #spotifyPanel");
    check.loginButton=$("#spotifyConnectBtn").textContent==="Войти в Spotify" && !remote.connected;
    const initialWidth=innerWidth;
    const waitSize=async predicate=>{
      for(let i=0;i<30 && !predicate();i++)await new Promise(resolve=>setTimeout(resolve,50));
      return !!predicate();
    };
    const full=await Studio.windowAction("fullscreen");
    const restored=await Studio.windowAction("fullscreen");
    check.fullscreen=full?.fullscreen===true && restored?.fullscreen===false;
    check.fullscreenViewport=await waitSize(()=>Math.abs(innerWidth-initialWidth)<3);
    const bounds=el=>el.getBoundingClientRect();
    switchView("home");$("#lookShortcut").click();
    check.lookDock=$("#lookDock").matches(":popover-open") && $$("#lookDock input").length===1 &&
      $$("#appearanceCard input").length===1 && $$("[data-accent-picker][type=color]").length===2;
    check.lookControls=$$("[data-color-mode]").length===4 && !$("#themeChoices,#fontChoices,#lookWorkbench,[data-tab=looks],#themeImport,#wallDim,#uiProgress");
    const swatch=Studio.accent();
    const controlsPressed=key=>$$('[data-color-mode="'+key+'"][aria-pressed=true]').length===2 &&
      $$("[data-color-mode][aria-pressed=true]").length===2;
    $("#lookDock [data-color-mode=light]").click();
    check.lightAppearance=document.body.dataset.scheme==="light" && document.body.dataset.theme==="paper" &&
      document.body.style.getPropertyValue("--bg")===Focus.palette(swatch,"light")[1] &&
      controlsPressed("light") && Studio.accent()===swatch && LS.get("nw_ui",{}).colorMode==="light";
    check.lightMark=getComputedStyle($("#npCover")).filter==="none" && $("#npCover").naturalWidth>0;
    $("#appearanceCard [data-color-mode=dark]").click();
    check.darkAppearance=document.body.dataset.scheme==="dark" && document.body.dataset.theme==="graphite" &&
      document.body.style.getPropertyValue("--bg")===Focus.palette(swatch,"dark")[1] &&
      controlsPressed("dark") && Studio.accent()===swatch && LS.get("nw_ui",{}).colorMode==="dark";
    const rail=bounds($("#sidebar")),banner=bounds($(".wave-sky")),player=bounds($("#playerBar"));
    check.leftRail=rail.right<=banner.left && rail.bottom<=player.top && document.body.dataset.navigation==="floating";
    check.retainedFeatures=["gaplessWav","crossfadeWav","waveOnline","servicesGrid"].every(id=>
       !!$("#retainedPlaybackBindings #"+id) && !$("#"+id).getClientRects().length);
    check.visibleMatchSetting=!!$("#view-services #autoFull");
    check.outputRetained=!!$("#view-services #outputDevice") && !!$("#view-services #wavesPersonal");
    check.profileRetained=Object.entries({autoFull:false,waveOnline:false,gapless:true,discord:false,miniPinned:true})
        .every(([key,val])=>Focus.settings({[key]:val})[key]===val);
    check.legacyAppearanceIsolated=Focus.settings({theme:"pearl",font:"press",navigation:"right"}).font==="onest";
    for(const [scene,color] of Object.entries(sceneColors)){
      chooseAccent(color);
      check[scene+"Picker"]=document.body.dataset.scene===scene && Studio.accent()===color &&
        LS.get("nw_ui",{}).uiAccent===color && $$("[data-accent-picker]").every(el=>el.value===color);
      const cool=["cyan","indigo","violet"].includes(scene),art=cool?"waves/indigo.png":"horizon.jpg";
      const logo=bounds($(".sun-mark")),back=bounds(frame);
      check[scene+"Sun"]=getComputedStyle(frame,"::before").backgroundImage.includes(art) &&
        Math.abs(logo.x+logo.width/2-back.x-back.width*(cool?.7215:.73))<1 &&
        Math.abs(logo.y+logo.height/2-back.y-back.height*(cool?.533:.54))<1;
    }
    for(const image of ["waves/indigo.png","horizon.jpg",...["spotify","applemusic","soundcloud","vk","audius","youtube","youtubemusic","yandexmusic"].map(k=>"brands/"+k+".svg"),"brands/deezer.png"]){
      const asset=new Image();asset.src=image;
      check[image]=await asset.decode().then(()=>asset.naturalWidth>0,()=>false);
    }
    chooseAccent(sceneColors.amber);
    $("#lookDock").hidePopover();$("#finderShortcut").click();
    check.searchDialog=$("#atlasFinder").open && !!$("#appearanceCard [data-accent-picker]");
    $("#atlasFinder [data-cancel]").click();
    await waitSize(()=>Math.abs(innerWidth-initialWidth)<3);
    window.zoomMetrics=[initialWidth,innerWidth];
    check.fixedZoom=uiZoom()===1.25 && uiSettings.winZoom==="100" && uiSettings.maxZoom==="auto" && Math.abs(innerWidth-initialWidth)<3;
    const beforeMini=innerWidth, beforeMiniView=$(".view.active").id;
    const compact=await Studio.windowAction("mini");
    const pin=await Studio.windowAction("mini-pin");
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    check.nativeMini=uiZoom()===1.25 && compact?.mini===true && document.body.classList.contains("mini-mode") &&
      innerWidth<beforeMini && getComputedStyle($("#volumeBar")).display!=="none" && !$("#playerBar").closest("[inert]");
    const coverBox=bounds($("#npCover")),controlsBox=bounds($("#playBtn")),panelBox=bounds($("#playerBar"));
    check.miniLayout=uiSettings.miniStyle==="full" && uiSettings.miniMeter==="line" &&
      coverBox.left>=0 && coverBox.right<=panelBox.right && controlsBox.top>=panelBox.top &&
      controlsBox.bottom<=panelBox.bottom && coverBox.bottom<=controlsBox.top;
    check.nativeMiniPin=pin?.pinned===true && $("#miniPin").getAttribute("aria-pressed")==="true";
    await Studio.windowAction("mini-pin");
    const back=await Studio.windowAction("mini");
    check.nativeMiniRestore=back?.mini===false && !document.body.classList.contains("mini-mode") && $(".view.active").id===beforeMiniView;
    check.fixedAfterMini=document.body.dataset.font==="onest" && uiSettings.uiAccent===sceneColors.amber;
    check.effectsMoved=!!$("#eqPanel #fx8d") && !!$("#eqPanel #fxReverb") && !$("#view-services #fx8d");
    $("#fx8d").click();$("#fxReverb").click();
    check.effects=!!fxGraph && fxState.reverb && fxState.mode8d;
    for(const [id,value] of [["reverbMix",72],["depth8d",61]]){
      const slider=$("#"+id);slider.value=value;slider.dispatchEvent(new Event("input"));
      check[id]=JSON.parse(localStorage.nw_fx)[id]===value && $("#"+id+"Value").textContent===value+"%";
    }
    const previous=AudioEffects.settings({mode8d:true,reverb:true});
    check.effectMigration=previous.depth8d>0 && previous.reverbMix>0 && previous.reverb && previous.mode8d;
    state.sdkActive=true;updateEqNote();
    check.dspBlocked=$("#fx8d").disabled && $("#reverbMix").disabled && $("#eqSliders input").disabled;
    state.sdkActive=false;updateEqNote();
    $("#fx8d").click();$("#fxReverb").click();
    await testSignal(check);
    check.fonts=(await Promise.all(['14px "Onest"','14px "Unbounded"','bold 72px "Libertinus Serif"','24px "Libertinus Serif"']
      .map(style=>document.fonts.load(style,"Моя волна Ёж")))).every(faces=>faces.length && faces.every(f=>f.status==="loaded"));
    check.heroType=getComputedStyle($(".mix-heading h1")).fontFamily.includes("Libertinus Serif") &&
      getComputedStyle(document.body).fontFamily.includes("Onest");
    check.recognize=Collection.detect("https://music.yandex.ru/users/test/playlists/2")==="yandex" &&
      Collection.detect("https://vk.com/music/playlist/1_2")==="vk" &&
      Collection.pasted("1\nНазвание\nГруппа\n03:21\nАвтор — Трек").map(t=>t.artist).join(",")==="Группа,Автор";
    check.richPaste=Collection.richPaste('<div class="audio_row"><span class="audio_row__performers">Автор</span><span class="audio_row__title_inner">Лес</span></div>')==="Автор — Лес";
    $("#quickImportPlatform").value="vk";$("#importFallback").open=true;
    $("#quickImportLines").value="Песня\nГруппа\n3:20";$("#quickImportBtn").click();
    check.pasteImport=state.playlists[0].tracks[0]?.artist==="Группа";
    state.playlists.shift();state.currentPlaylistId=null;persistUser();renderUserLists();
    const tray=$("#trayEnabled");
    check.trayDefault=tray.checked && !tray.disabled;
    tray.click();
    for(let i=0;i<30 && tray.disabled;i++)await new Promise(r=>setTimeout(r,25));
    check.trayOff=!tray.checked && LS.get("nw_ui",{}).tray===false;
    for(let pass=0;pass<2;pass++){
      $("#quickImportUrl").value="https://soundcloud.com/test/sets/sample";
      await $("#quickImportBtn").onclick();
      check["setImport"+pass]=state.playlists.filter(p=>p.soundcloudId).length===1 && state.playlists[0].tracks.length===37 &&
        $$("#playlistTracks .track-row").length===37 && LS.get("nw_playlists",[])[0].tracks.length===37;
    }
    switchView("home");
    for(let i=0;i<120 && !state.lists.wave[0]?.waveReason.startsWith("Похоже на «");i++)
      await new Promise(r=>setTimeout(r,80));
    const libraryIds=new Set(state.playlists[0].tracks.map(t=>t.id));
    const recommended=state.lists.wave.filter(t=>!libraryIds.has(t.id) && t.source==="soundcloud");
    check.waveExternal=recommended.length===18 && new Set(recommended.map(t=>t.artist)).size>=6;
    $("#waveOnline").click();
    check.waveOffline=state.lists.wave.every(t=>libraryIds.has(t.id));
    state.playlists.shift();state.currentPlaylistId=null;persistUser();renderUserLists();
    $("#waveOnline").click();
    const buffer = new ArrayBuffer(32044), view = new DataView(buffer);
    const coverData=new Uint8Array([0x89,0x50,0x4e,0x47,13,10,26,10]);
    const id3=new Uint8Array([73,68,51,3,0,0,0,0,0,31,65,80,73,67,0,0,0,21,0,0,
      0,105,109,97,103,101,47,112,110,103,0,3,0]);
    const flac=new Uint8Array([102,76,97,67,134,0,0,40,...Array(31).fill(0),8]);
    for(const [name,tag] of [["id3",id3],["flac",flac]]){
      filesByUrl.set(name,new Blob([tag,coverData]));
      await loadFileArt({preview:name});
      check[name+"Art"]=fileArt.get(name)?.startsWith("blob:")===true;
      URL.revokeObjectURL(fileArt.get(name));filesByUrl.delete(name);fileArt.delete(name);
    }
    const word = (offset, value) => [...value].forEach((ch,i)=>view.setUint8(offset+i,ch.charCodeAt(0)));
    word(0,"RIFF");word(8,"WAVEfmt ");word(36,"data");
    for(const [p,n] of [[4,32036],[16,16],[24,8000],[28,16000],[40,32000]]) view.setUint32(p,n,true);
    for(const [p,n] of [[20,1],[22,1],[32,2],[34,16]]) view.setUint16(p,n,true);
    addFiles(["Туман - Море","Маяк - Волны","Туман - Бриз"].map(name=>new File([buffer],name+".wav",{type:"audio/wav"})));
    toggleLike(state.localTracks[0]);
    switchView("library");
    $("#librarySource").value="local";$("#librarySource").dispatchEvent(new Event("change"));
    $("#librarySearch").value="missing-local-recording";
    $("#librarySearch").dispatchEvent(new Event("input"));
    check.libraryNoMatches=$("#libraryPlay").disabled && !!$("#libraryTracks [data-action=reset-library]");
    $("#libraryTracks [data-action=reset-library]")?.click();
    check.libraryReset=!$("#librarySearch").value && $("#librarySource").value==="all" &&
      document.activeElement===$("#librarySearch") && state.lists.unified.length===3;
    $("#librarySearch").dispatchEvent(new KeyboardEvent("keydown",{ctrlKey:true,key:"л",code:"KeyK",bubbles:true,cancelable:true}));
    check.keyboardFind=!!$("#view-search.active") && document.activeElement===$("#searchInput");
    switchView("library");$("#librarySource").value="local";$("#librarySource").dispatchEvent(new Event("change"));
    check.unifiedLocal=state.lists.unified.length===3 && state.lists.unified.every(t=>filesByUrl.has(t.preview));
    $("#librarySearch").value="туман мор";$("#librarySearch").dispatchEvent(new Event("input"));
    check.unifiedMatch=state.lists.unified.length===1 && $("#libraryTracks .tr-title")?.textContent==="Море";
    $("#librarySearch").value="";$("#librarySource").value="all";$("#libraryOrder").value="artist";
    $("#libraryOrder").dispatchEvent(new Event("change"));
    check.unifiedOrder=state.lists.unified.every((t,i,list)=>!i||list[i-1].artist.localeCompare(t.artist,"ru",{numeric:true,sensitivity:"base"})<=0);
    $("#libraryOrder").value="default";$("#libraryOrder").dispatchEvent(new Event("change"));
    switchView("home");
    $("#waveRefresh").click();
    check.wave = !!$("#waveGrid .track-card");
    audio.muted=true;
    const wait = ms=>new Promise(r=>setTimeout(r,ms));
    $("#wavePlayBtn").click();
    check.waveQueue=state.waveActive && state.queue.length===3;
    await wait(480);
    check.play = !audio.paused && audio.currentTime>0;
    $("#gameMode").click();
    await wait(180);
    check.gameAudio = !audio.paused && audio.currentTime>0;
    $("#playBtn").click();
    await wait(100);
    check.pause = audio.paused;
    const posBefore=audio.currentTime;
    $("#lyricsBtn").click();
    lyricSample("[00:00]Старт\n[00:00.40]<00:00.4>Два <00:00.6>слова\n[00:01.20]Конец");
    await wait(100);
    const line=()=>$(".lyricLine[aria-current]")?.textContent;
    check.lyricsOpen=line()==="Два слова" && $("#fsView").classList.contains("with-lyrics");
    check.lyricsTiming=$("#lyricFile").hidden && !$("#lyricTiming").hidden && $("#lyricOpen").offsetWidth>0 &&
      [$("#lyricEarlier"),$("#lyricLater"),$("#lyricReset")].every(button=>button.offsetWidth>0);
    const caption=$("#windowBar").getBoundingClientRect(), deck=$("#fsView").getBoundingClientRect();
    check.fullBackdrop=deck.top===0 && deck.height===innerHeight &&
      getComputedStyle($("#windowBar")).backgroundImage==="none" &&
      ["#fsCloseBtn","#fsLyricsBtn"].every(sel=>{
        const rect=$(sel).getBoundingClientRect();
        return rect.height>0 && rect.top>=caption.top && rect.bottom<=caption.bottom;
      });
    $$(".lyricLine")[2]?.click();
    await wait(120);
    check.lyricsSeek=line()==="Конец" && audio.paused && Math.abs(audio.currentTime-1.2)<.05;
    document.dispatchEvent(new KeyboardEvent("keydown",{code:"BracketRight",key:"]"}));
    check.lyricsOffset=line()==="Два слова";
    document.dispatchEvent(new KeyboardEvent("keydown",{code:"Backslash",key:"\\"}));
    check.lyricsReset=line()==="Конец";
    seekToRatio(.17/audio.duration);
    await wait(90);
    check.lyricsBack=line()==="Старт";
    await audio.play();
    for (let i=0;i<18 && line()!=="Два слова";i++) await wait(50);
    check.lyricsLive=line()==="Два слова";
    audio.pause();
    const beforePause=audio.currentTime;
    await wait(95);
    check.lyricsPause=beforePause===audio.currentTime && line()==="Два слова";
    $("#lyricScroll").dispatchEvent(new WheelEvent("wheel"));
    check.lyricsBrowse=!$("#lyricFollow").hidden;
    $("#lyricFollow").click();
    check.lyricsFollow=$("#lyricFollow").hidden;
    const originalTrack=state.current;
    state.current={...originalTrack,id:"lyrics-test-other"};
    updateNowPlaying();
    check.lyricsCleared=!$(".lyricLine");
    state.current=originalTrack;
    updateNowPlaying();
    await wait(100);
    check.lyricsReturn=line()==="Два слова";
    lyricSample("Просто текст <i>без разметки</i>");
    await wait(65);
    check.lyricsPlain=$("#lyricScroll").classList.contains("lyricPlain") && !$("#lyricScroll i") && $("#lyricTiming").hidden;
    $("#fsLyricsBtn").click();
    check.lyricsClosed=$("#lyricsPanel").hidden && !$("#fsView").classList.contains("hidden");
    closeFs();
    seekToRatio(posBefore/audio.duration);
    $("#gameMode").click();
    check.history=!!state.history.length && !!state.listens[Wave.identity(state.current)]?.count;
    check.waveCover=!$("#waveArtwork").classList.contains("hidden") && $("#visualizer").classList.contains("hidden");
    const hero=$(".hero").getBoundingClientRect(),art=$("#waveArtwork").getBoundingClientRect();
    check.fullBleed=art.width>=hero.width-2 && art.height>=hero.height-2 && Math.abs(art.left-hero.left)<3;
    check.directLinks=original(Collection.mapped({artist:"Тест",title:"Сад",path:"/album/27/track/450"},"yandex")).direct &&
      original(Collection.mapped({artist:"Тест",title:"Сад",path:"/audio-12_34"},"vk")).direct &&
      !original(Collection.mapped({artist:"Тест",title:"Сад",path:"https://invalid.example/"},"vk")).direct;
    const sample={artist:"Тест",title:"Трек",source:"apple",platform:"vk",duration:257};
    check.autoLabel=autoMatch(sample) && trackBadge(sample).includes("VK Музыка") && availableDuration(sample)===257;
    $("#autoFull").click();
    check.noPreviewLabel=!autoMatch(sample) && !trackBadge(sample).includes("href") && !LS.get("nw_ui",{}).autoFull;
    $("#autoFull").click();
    check.rejectSavedClip=!fullSource({...sample,chosenSource:true,preview:state.localTracks[0].preview});
    check.links=!!$("#npArtist .artist-link") && !!$("#waveGrid .artist-link");
    Collection.openArtist("Туман",false);$("#artistFollow").click();
    check.artist=state.lists.artist.length===2 && JSON.parse(localStorage.nw_artists).includes("Туман");
    $("#artistBack").click();openFs();
    if(!motionLimited()){
      // Music pulses the real art only once the shared layer has landed.
      for(let i=0;i<30 && $(".score-flight");i++)await wait(30);
      const data=new Uint8Array(1024);data.fill(255,2,7);
      Studio.beat(1000,data,44100,2048,true);
      check.bass=!!$("#fsArt").style.transform;
      const scale=+$("#fsArt").style.transform.match(/scale\(([\d.]+)/)?.[1];
      check.boundedBeat=scale>=1.005 && scale<=1.012 && !$("#fsArt").style.filter;
      Studio.beat(1260,data,44100,2048,true);
      const canvas=$("#fsStars"),ctx=canvas.getContext("2d");
      check.stars=ctx.getImageData(0,0,canvas.width,canvas.height).data.some(x=>x>0);
      Studio.clearBeat();check.reset=!$("#fsArt").style.transform;
    }
    closeFs();
    await regression(check);
    await regression23(check);
    await regression24(check);
    if(!window.__previewCheck){
      await transport421(check);
      await motionLab422(check);
    }
    if(window.__previewCheck){
      uiSettings.autoFull=false;
      for(const provider of ["deezer","apple"]){
        const platform="vk";
        $("#clearSearch").click();
        $("#searchInput").value="Bach";
        await doSearch("Bach",platform);
        const tracks=state.lists.searchView.filter(t=>t.source===provider);
        check[platform+"Search"]=tracks.length>0;
        const t=tracks[0];
        check[provider+"Catalog"]=!!t && !t.preview;
        if(!t)continue;
        await playFromList([t],0);
        check[provider+"NoClip"]=audio.paused && !audio.getAttribute("src") && !state.playing;
        check[platform+"Target"]=original(t)?.name===(platform==="vk"?"VK":"Яндекс");
      }
      await Collection.openArtist("Queen");
      const first=state.lists.artist.length;
      await Collection.more();
      const second=state.lists.artist.length;
      window.artistMetrics={first,second,spotify:window.cards24,audius:window.audius24,soundcloud:window.scReport};
      check.catalogOver24=first>24;
      check.artistPages=second>first && new Set(state.lists.artist.map(Wave.identity)).size===second;
    }
  } catch(e) {window.__errors.push(e.stack);}
  finally {window.smokeDone=true;}
};

const sceneColors={amber:"#ff995e",gold:"#ffde22",indigo:"#2255ee",rose:"#fd33af",silver:"#999999",
  leaf:"#2caf40",jade:"#13dfa9",violet:"#8119ee",cyan:"#22ddee",crimson:"#ff1010"};
function chooseAccent(value,selector="#lookDock input"){
  const input=$(selector);input.value=value;
  input.dispatchEvent(new Event("input",{bubbles:true}));input.dispatchEvent(new Event("change",{bubbles:true}));
}
// Self-contained 18 s WAV: never reads a real audio file, account or profile.
let seekFixture=[];
function makeSeekFixture(){
  const titles=["Лунный прилив","Северный ветер","Линия","Медленный свет","Синяя комната","После дождя",
    "Горизонт","Иней","Утро над рекой","След","Отражение","Эхо","Тёплый шорох","Маяк","У края"];
  const sampleRate=8000, duration=18, n=duration*sampleRate, data=new ArrayBuffer(44+n*2), dv=new DataView(data);
  const word=(i,t)=>[...t].forEach((ch,j)=>dv.setUint8(i+j,ch.charCodeAt(0)));
  word(0,"RIFF");word(8,"WAVEfmt ");word(36,"data");
  for(const [i,x] of [[4,36+n*2],[16,16],[24,sampleRate],[28,sampleRate*2],[40,n*2]])dv.setUint32(i,x,true);
  for(const [i,x] of [[20,1],[22,1],[32,2],[34,16]])dv.setUint16(i,x,true);
  const samples=new Int16Array(data,44);
  for(let i=0;i<n;i++)samples[i]=Math.round(0.2*32767*Math.sin(i*2*Math.PI*72/sampleRate));
  return titles.map((title,i)=>{
    const file=new File([data],title+".wav",{type:"audio/wav"});
    const preview=URL.createObjectURL(file);filesByUrl.set(preview,file);
    return {title,artist:"Тестовые записи",source:"local",id:"fixture421-"+i,local:true,preview,
      cover:"print-"+(i%10+1)+".jpg",duration};
  });
}
function scrubFixture(id,ratios){
  const bar=$(id),r=bar.querySelector(".transport-rail").getBoundingClientRect();
  const event=(type,ratio)=>bar.dispatchEvent(new PointerEvent(type,{
    bubbles:true,isPrimary:true,pointerType:"mouse",pointerId:421,button:0,clientX:r.left+r.width*ratio,clientY:r.top,
  }));
  event("pointerdown",ratios[0]);
  for(const ratio of ratios.slice(1))event("pointermove",ratio);
  event("pointerup",ratios.at(-1));
}
function inspectTransport(id){
  const bar=$(id), seeker=bar.querySelector(".transport-rail"), fill=seeker.querySelector("i");
  return {value:+bar.getAttribute("aria-valuenow"),pos:+bar.style.getPropertyValue("--seek-ratio"),
    fill:seeker.clientWidth && fill.getBoundingClientRect().width/seeker.getBoundingClientRect().width, paused:audio.paused, time:audio.currentTime};
}
async function transport421(check){
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  seekFixture=makeSeekFixture();
  const oldMode=uiSettings.game;
  closeFs();switchView("home");
  if(uiSettings.game)$("#gameMode").click();
  audio.muted=true;
  await playFromList(seekFixture,0,{paused:true,plain:true});
  scrubFixture("#waveBar",[.20,.42,.75]);
  const dock=inspectTransport("#waveBar");
  check.pausedSeekDock=dock.paused && dock.value===75 && Math.abs(dock.pos-.75)<.003 &&
    Math.abs(dock.fill-.75)<.02 && Math.abs(dock.time-13.5)<.055 && $("#curTime").textContent==="0:13";
  openFs();
  scrubFixture("#fsBar",[.52,.35]);
  const full=inspectTransport("#fsBar");
  check.pausedSeekFull=full.paused && full.value===35 && Math.abs(full.pos-.35)<.003 &&
    Math.abs(full.fill-.35)<.02 && Math.abs(full.time-6.3)<.055 && $("#fsCur").textContent==="0:06";
  $("#fsBar").dispatchEvent(new KeyboardEvent("keydown",{key:"Home",bubbles:true,cancelable:true}));
  $("#fsBar").dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true,cancelable:true}));
  check.pausedSeekKey=audio.paused && Math.abs(audio.currentTime-5)<.08 && $("#fsCur").textContent==="0:05";
  closeFs();
  await audio.play();await wait(250);
  check.pausedSeekResume=audio.currentTime>5.04 && audio.currentTime<5.9 && !audio.paused;
  audio.pause();
  const endIdx=state.currentIdx;
  seekToRatio(1);await wait(130);
  check.pausedSeekEnd=audio.paused && audio.currentTime>17.9 && state.currentIdx===endIdx;
  if(uiSettings.game!==oldMode)$("#gameMode").click();
}
async function motionLab422(check){
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const drawer=$("#queueDrawer"),menu=$("#trackMenu"),original=drawer.parentElement;
  await playFromList(seekFixture,2,{paused:true,plain:true,offset:8});
  $("#npCover").click();await wait(430);
  const expanded=$("#fsCover").getBoundingClientRect().width,shell=$(".fs-inner").getBoundingClientRect();
  check.motionLabExpanded=expanded>0 && !$("#fsView").classList.contains("hidden") &&
    !$("#fsAccent,#npAccent,.wave-press") && $("#fsCover").src===$("#npCover").src;
  $("#fsQueueBtn").click();await wait(415);
  const reduced=$("#fsCover").getBoundingClientRect().width,queueShell=$(".fs-inner").getBoundingClientRect();
  const list=$("#queueList"), slot=$("#fsQueueSlot");
  check.motionLabQueue=reduced>0 && reduced<expanded &&
    ["x","y","width","height"].every(k=>Math.abs(shell[k]-queueShell[k])<1.1) &&
    drawer.parentElement===slot && menu.parentElement===$("#fsView") &&
    $("#fsQueueBtn").getAttribute("aria-expanded")==="true" && !drawer.classList.contains("hidden") &&
    list.querySelectorAll(".track-row").length===seekFixture.length &&
    $("#fsCover").src===$("#npCover").src;
  check.motionLabPlayable=audio.paused && Math.abs(audio.currentTime-8)<.06;
  const initial=state.currentIdx, sequence=playSequence;
  scrubFixture("#fsBar",[.72,.4]);await wait(90);
  check.motionLabSeek=audio.paused && playSequence===sequence && state.currentIdx===initial &&
    Math.abs(audio.currentTime-7.2)<.06 && $("#fsBar").getAttribute("aria-valuenow")==="40";
  const playing=list.querySelector(".playing");
  playing?.querySelector(".queue-more")?.click();
  check.motionLabMenu=menu.matches(":popover-open") && !menu.closest("[inert]") &&
    !!menu.querySelector("button");
  menu.hidePopover();
  const first=list.querySelector(".track-row"), moved=state.queue[0];
  first?.focus({preventScroll:true});
  first?.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown",altKey:true,bubbles:true,cancelable:true}));
  check.motionLabReorder=state.queue[1]===moved && state.currentIdx===initial;
  document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));
  await wait(340);
  check.motionLabUnqueue=!$("#fsView").classList.contains("with-queue") && !$("#fsView").classList.contains("hidden") &&
    $("#fsQueueBtn").getAttribute("aria-expanded")==="false" && drawer.parentElement===original && slot.hidden;
  $("#fsQueueBtn").click();$("#fsLyricsBtn").click();
  check.motionLabLyrics=$("#fsView").classList.contains("with-lyrics") &&
    !$("#fsView").classList.contains("with-queue") && drawer.parentElement===original;
  $("#fsQueueBtn").click();
  check.motionLabMutualExclusion=$("#fsView").classList.contains("with-queue") && $("#lyricsPanel").hidden;
  closeFs();await wait(390);
  check.motionLabRestore=$("#fsView").classList.contains("hidden") && drawer.parentElement===original &&
    menu.parentElement===original && $("#queueDrawer").classList.contains("hidden") &&
    !$("#app").inert;
}
window.testVisual=name=>{
  if(name==="lyricsSmall")return;
  document.body.classList.remove("app-fullscreen");
  $("#toasts").innerHTML="";$("#eqPanel").classList.add("hidden");closeFs();
  if(name==="lyrics"){
    $("#queueDrawer").classList.add("hidden");
    state.current={...window.lyricFixture,title:"После дождя",artist:"Туман",duration:197,id:"demo-lyrics"};
    state.sdkActive=true;
    sdkProg={pos:73700,dur:197000,ts:Date.now(),paused:true};
    updateNowPlaying();
    $("#lyricsBtn").click();
    lyricSample("[00:50]Капли на старом стекле\n[00:55]Тихо считают минуты\n[01:00]Слышишь, по мокрой листве\n[01:05]Ветер меняет маршруты\n[01:11]В окнах горит рассвет\n[01:16]Город проснулся рано\n[01:21]И оставляет след\n[01:26]Солнце в карманах тумана\n[01:32]Капли на старом стекле");
    return;
  }
  if(name==="library"){switchView("library");return;}
  if(name==="albumDetail"){Collection.openAlbum(DEMO[0],DEMO);return;}
  if(["motionDock","motionFlight","motionExpanded","motionQueue","motionQueueLight"].includes(name)){
    if(!seekFixture.length)seekFixture=makeSeekFixture();
    if(uiSettings.game)$("#gameMode").click();
    $("#queueDrawer").classList.add("hidden");$("#lookDock").hidePopover();$("#shelf").hidePopover();
    const light=name==="motionQueueLight";
    chooseAccent(light?sceneColors.indigo:sceneColors.amber);
    $("#appearanceCard [data-color-mode="+(light?"light":"dark")+"]").click();
    if(name==="motionDock"){
      const oldHistory=state.history,oldLikes=state.liked;
      state.history=seekFixture.slice(0,7);state.lists.history=state.history;state.liked=seekFixture.slice(9);
      $("#clearSearch").click();switchView("search");
      audio.muted=true;
      void playFromList(seekFixture,2,{paused:true,plain:true,offset:9.75}).then(()=>{
        state.history=oldHistory;state.liked=oldLikes;drawWave(true);
      });
    }else{
      openFs();
      if(name==="motionFlight"){
        const artwork=$(".score-flight-cover");
        const frames=[...(artwork?.getAnimations({subtree:true})||[])];
        for(const animation of frames){animation.pause();animation.currentTime=125;}
        window.smokeResults.motionLabFrozenFrame=frames.length>=3 &&
          $$(".score-flight-pixels").length===1 && !$(".score-flight-accent") &&
          artwork.getBoundingClientRect().width>$("#npCover").getBoundingClientRect().width+18 &&
          artwork.getBoundingClientRect().width<$("#fsCover").getBoundingClientRect().width &&
          getComputedStyle($("#fsTitle")).filter==="none" && audio.paused;
      }
      if(name.startsWith("motionQueue"))showStageQueue(true,{motion:false});
    }
    return;
  }
  if(name==="searchResume" || name==="pausedSeek"){
    if(!seekFixture.length)seekFixture=makeSeekFixture();
    if(uiSettings.game)$("#gameMode").click();
    $("#queueDrawer").classList.add("hidden");$("#lookDock").hidePopover();$("#shelf").hidePopover();
    chooseAccent(name==="pausedSeek"?sceneColors.indigo:sceneColors.amber);
    const targetMode=name==="pausedSeek"?"light":"dark";
    $("#appearanceCard [data-color-mode="+targetMode+"]").click();
    const beforeHistory=state.history,beforeLikes=state.liked;
    state.history=seekFixture.slice(0,9);state.liked=seekFixture.slice(9);
    state.lists.history=state.history;
    $("#clearSearch").click();switchView("search");
    audio.muted=true;
    void playFromList(seekFixture,2,{paused:true,plain:true,offset:12.3}).then(()=>{
      state.history=beforeHistory;state.liked=beforeLikes;
      drawWave(true);
    });
    return;
  }
  if(name==="searchLocal"){
    $("#searchInput").value="Туман";
    doSearch("Туман","local");
    return;
  }
  if(name==="homeNoMix"){
    $("#clearSearch").click();
    state.waveActive=false;
    switchView("home");
    return;
  }
  if(name==="shelf"){$("#shelfButton").click();return;}
  if(name==="sleeves"){$("#shelf").hidePopover();$("#mixLayout").click();return;}
  if(name==="album"){
    $("#queueDrawer").classList.add("hidden");
    document.body.classList.remove("wallpaper");
    return;
  }
  if(name==="recent"){
    switchView("home");
    sampleRecentRows();
    $("#recentHeading").scrollIntoView({block:"start",behavior:"instant"});
    window.smokeResults.recentWide=!alignedPlayer() &&
      getComputedStyle($("#recentGrid")).gridTemplateColumns.split(" ").length===3;
    return;
  }
  if(name==="recentRows"){
    window.smokeResults.recentRows=$$("#recentGrid .track-row").length>0 &&
      $$("#recentGrid .track-row").every(el=>el.clientWidth>=260 && el.scrollWidth<=el.clientWidth+1);
    return;
  }
  if(name==="compact"){
    closeFs();
    switchView("home");
    return;
  }
  if(name==="spotify"){
    if($("#view-home").classList.contains("show-sleeves"))$("#mixLayout").click();
    switchView("spotify");return;
  }
  if(name==="imported" && window.artTracks){
    switchView("playlist");state.lists.playlist=window.artTracks;
    $("#playlistTitle").textContent=window.artTitle;
    $("#playlistNote").textContent="Spotify · "+window.artTracks.length+" треков";
    state.queue=window.artTracks;state.current=state.queue[0];state.currentIdx=0;
    renderRows($("#playlistTracks"),window.artTracks,"playlist");
    updateNowPlaying();
    $("#curTime").textContent="0:00";$("#durTime").textContent=fmt(state.current.duration);
    renderQueue();$("#queueDrawer").classList.remove("hidden");return;
  }
  if(name==="queue"){
    switchView("local");state.queue=Array.from({length:18},(_,i)=>state.localTracks[i%3]);
    state.currentIdx=2;state.current=state.queue[2];renderQueue();$("#queueDrawer").classList.remove("hidden");
    $("#queueList .queue-more").click();return;
  }
  if(name==="finder"){switchView("find");return;}
  if(name==="mix"){switchView("home");updateNowPlaying();return;}
  if(name==="fallback"){state.current={...state.localTracks[0],cover:""};state.waveActive=true;switchView("home");updateNowPlaying();return;}
  if(name==="waveSettings"){switchView("services");$("#waveSettings").scrollIntoView({block:"center"});return;}
  if(name==="audioOutput"){
    switchView("services");$("#outputSetup").open=true;
    $("#outputSetup").scrollIntoView({block:"center",behavior:"instant"});
    return;
  }
  if(name==="preview"){switchView("search");return;}
  if(name==="track"){openFs();document.body.classList.add("app-fullscreen");return;}
  if(name==="artist"){Collection.openArtist("Туман",false);return;}
  if(name==="accent"){
    switchView("home");if(!$("#lookDock").matches(":popover-open"))$("#lookShortcut").click();return;
  }
  if(Object.hasOwn(sceneColors,name)){
    if($("#lookDock").matches(":popover-open"))$("#lookDock").hidePopover();
    switchView("home");chooseAccent(sceneColors[name]);return;
  }
  if(name==="appearance"){
    switchView("services");$("#appearanceCard").scrollIntoView({block:"start"});return;
  }
  if(name==="equalizer"){switchView("home");$("#eqBtn").click();$("#fx8d").click();$("#fxReverb").click();}
};

async function testSignal(check){
  // The graph is the exact factory used in playAt; rendered offline, never to the speakers.
  async function render(mix,depth){
    const rate=32000,ctx=new OfflineAudioContext(2,rate*2,rate);
    const input=ctx.createBufferSource(), clip=ctx.createBuffer(1,Math.floor(rate*1.12),rate);
    const samples=clip.getChannelData(0);
    for(let i=0;i<samples.length;i++){
      const time=i/rate;
      samples[i]=.22*Math.sin(2*Math.PI*349*time)+.1*Math.sin(2*Math.PI*523*time);
    }
    samples[samples.length-1]=.9;
    input.buffer=clip;
    const fx=AudioEffects.attach(ctx,input,ctx.destination);
    fx.set({reverb:mix>0,reverbMix:mix,mode8d:depth>0,depth8d:depth});
    input.start(0);
    const out=await ctx.startRendering();
    const rms=(ch,from,to)=>{
      const data=out.getChannelData(ch);
      let energy=0;
      for(let i=Math.round(from*rate);i<Math.round(to*rate);i++)energy+=data[i]*data[i];
      return Math.sqrt(energy/((to-from)*rate));
    };
    return {tail:rms(0,1.23,1.58),side:Math.abs(rms(0,.82,1.08)-rms(1,.82,1.08))};
  }
  const metrics={};
  for(const [name,mix,depth] of [["off",0,0],["room25",25,0],["room90",90,0],["pan25",0,25],["pan90",0,90]]){
    const m=await render(mix,depth);metrics[name]={tail:+m.tail.toFixed(7),side:+m.side.toFixed(7)};
  }
  const {off,room25,room90,pan25,pan90}=metrics;
  window.signalMetrics=metrics;
  check.reverbSignal=off.tail<.00001 && room25.tail>.0005 && room90.tail>room25.tail*1.5;
  check.rotationSignal=off.side<.0001 && pan25.side>.005 && pan90.side>pan25.side*1.8;
}

function rangeInput(selector,value){
  const input=$(selector);input.value=value;input.dispatchEvent(new Event("input",{bubbles:true}));
}
async function pcmPlayback(depth){
  const rate=8000, frames=2400,align=depth/8, bytes=frames*align;
  const data=new Uint8Array(bytes+(bytes&1));
  if(depth===8)data.fill(128);
  const clip=new Blob([LocalMedia.riffHeader({depth,rate,align,channels:1,byteRate:rate*align},bytes),data]);
  const run=await LocalMedia.continuous([{file:clip,track:1},{file:clip,track:2}],{crossfade:.1});
  if(!run)return false;
  const player=new Audio(),url=URL.createObjectURL(run.blob);
  player.muted=true;player.preload="auto";
  let timer=0;
  try{
    player.src=url;
    return await Promise.race([player.play().then(()=>Math.abs(player.duration-.5)<.004 && !player.paused).catch(()=>false),
      new Promise(resolve=>{timer=setTimeout(()=>resolve(false),1400);})]);
  }finally{clearTimeout(timer);player.pause();player.removeAttribute("src");player.load();URL.revokeObjectURL(url);}
}
async function regression(check){
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const until=async predicate=>{
    for(let i=0;i<30 && !predicate();i++)await wait(60);
    return !!predicate();
  };
  chooseAccent("#151517","#appearanceCard input");
  check.darkPick=Studio.accent()==="#151517" && document.body.style.getPropertyValue("--accent-ink")==="#fff";
  chooseAccent("#eeeeee","#appearanceCard input");
  check.lightPick=Studio.accent()==="#eeeeee" && document.body.style.getPropertyValue("--accent-ink")==="#000";
  chooseAccent(sceneColors.amber);
  const nav=$$(".nav-item");
  check.navigation=nav.length===8 && new Set(nav.map(b=>b.dataset.view)).size===8 && nav.every(button=>{
    button.click();return $("#view-"+button.dataset.view).classList.contains("active") &&
      $("#windowLabel").textContent && button.classList.contains("active");
  });
  check.titlebar=$$("#windowBar .window-actions [data-window]").length===4 && $$("#miniActions [data-window]").length===3 && !!$("#windowLabel").textContent;
  document.dispatchEvent(new KeyboardEvent("keydown",{key:"F11"}));
  const isFull=()=>document.body.classList.contains("app-fullscreen");
  check.f11=await until(isFull);
  document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}));
  check.escape=await until(()=>!isFull());
  check.appearancePreserved=uiSettings.font==="onest" && uiSettings.colorMode==="dark" &&
    !$("#appearanceCard select,[data-choice=theme],[data-choice=font]");
  $("#searchInput").value="missing-local-recording";await doSearch($("#searchInput").value,"local");
  $("#searchResults [data-action=revise-search]")?.click();
  check.searchRevise=document.activeElement===$("#searchInput") && $("#searchInput").selectionStart===0 &&
    $("#searchInput").selectionEnd===$("#searchInput").value.length && !!$("#searchInput").value;
  $("#searchInput").value="Туман";await doSearch("Туман");
  check.searchCombined=state.searchSourceFilter==="all" && !$("#searchMeta").textContent.includes("выберите");
  check.searchLocal=state.lists.searchView.length===2 && $$("#searchResults .track-row").length===2;
  $("#wavesPersonal").click();
  check.wavePrivacy=uiSettings.personalization===false && $("#waveOnline").disabled && $("#waveSummary").textContent.includes("без учёта");
  $("#wavesPersonal").click();
  const savedLists=state.playlists.slice();
  const m3u=$("#m3uFile"), drop=new DataTransfer();
  drop.items.add(new File(["#EXTM3U\nТуман - Бриз.wav\nМаяк - Волны.wav\nТуман - Бриз.wav\nНе найден.wav"],"Проверка.m3u"));
  m3u.files=drop.files;
  await m3u.onchange({target:m3u});
  check.m3uLocal=state.playlists[0].tracks.map(t=>t.title).join()==="Бриз,Волны" &&
    $("#m3uStatus").textContent.includes("1 не найдено · 1 повторов");
  const selectPLS=()=>{
    const pls=new DataTransfer();
    pls.items.add(new File(["[playlist]\nFile2=Туман - Бриз.wav\nFile1=Маяк - Волны.wav"],"Выбор.pls"));
    m3u.files=pls.files;
  };
  selectPLS();
  const loading=m3u.onchange({target:m3u});$("#stopLocalImport").click();await loading;
  check.localImportCancel=state.playlists[0].name==="Проверка" && $("#m3uStatus").textContent.includes("отменён");
  selectPLS();
  await m3u.onchange({target:m3u});
  check.plsLocal=state.playlists[0].name==="Выбор" && state.playlists[0].tracks.map(t=>t.title).join()==="Волны,Бриз";
  state.playlists=savedLists;state.currentPlaylistId=null;persistUser();renderUserLists();
  for(const src of ["spotify","soundcloud","yandex","vk","all"]){
    await doSearch("Offline",src);
    const note=$("#searchMeta").textContent;
    check["searchOffline_"+src]=!!note && !state.lists.searchView.length && !$("#searchResults .loading") &&
      (src!=="spotify" || note.includes("подключите")) && (src!=="soundcloud" || note.includes("недоступен"));
  }
  state.queue=[{source:"spotify",id:"missing",title:"Без доступа",artist:"Тест",uri:"spotify:track:missing"}];
  await playAt(0);
  check.noSpotifyPlayback=!state.playing && !audio.getAttribute("src") && !$("#modalRoot").childElementCount;
  const clip={source:"apple",id:"old",artist:"X",title:"Y",preview:state.localTracks[1].preview,chosenSource:true};
  const broken={...state.localTracks[0],preview:"blob:expired"};
  const auto=uiSettings.autoFull;
  uiSettings.autoFull=false;
  await playFromList([clip,broken,state.localTracks[0],state.localTracks[2]],0);
  check.skipTwo=state.currentIdx===2 && state.playing && audio.src===state.localTracks[0].preview;
  uiSettings.discord=true;
  const runningStatus=presencePayload();
  audio.pause();await wait(80);
  const pause=presencePayload();
  check.discordPause=runningStatus?.end>runningStatus?.start && pause?.paused && pause.title===state.current.title && !("start" in pause);
  $("#discordHideLocal").click();
  check.discordHidesLocal=presencePayload()===null;
  $("#discordHideLocal").click();
  $("#discordDetail").value="app";$("#discordDetail").dispatchEvent(new Event("change"));
  const appStatus=presencePayload();
  check.discordAppOnly=appStatus?.title==="JIRSQUAD PLAYER" && !appStatus.cover && !("start" in appStatus) && !appStatus.trackLink;
  $("#discordDetail").value="track";$("#discordDetail").dispatchEvent(new Event("change"));
  const current=state.current;
  state.current={...current,source:"spotify",local:false,uri:"spotify:track:0cltVAiU864iUrzTPJfbaM"};
  try{
    check.spotifyPresencePrivate=presencePayload()?.title==="JIRSQUAD PLAYER";
    $("#lyricsBtn").click();
    check.spotifyLyricsPrivate=$("#lyricScroll").textContent.includes("онлайн-поиск текста выключен");
    closeFs();
  }finally{state.current=current;}
  audio.currentTime=1.1;
  await until(()=>!audio.seeking);
  check.discordPausedSeek=presencePayload()?.position==="0:01";
  await audio.play();await wait(40);
  const resumed=presencePayload();
  check.discordResume=!resumed?.paused && Math.abs(Date.now()/1000-resumed.start-audio.currentTime)<1;
  uiSettings.discord=false;
  check.discordDisabled=presencePayload()===null;
  const beforeError=playSequence;
  audio.src="data:audio/wav;base64,YnJva2Vu";
  check.runtimeSkip=await until(()=>state.currentIdx===3 && state.playing && !audio.paused);
  skipFailed(beforeError);
  check.staleFailure=state.playing && state.currentIdx===3;
  audio.pause();
  state.repeat=1;await playFromList([clip,broken],0);
  check.exhausted=!state.playing && !audio.getAttribute("src") && state.currentIdx===1;
  state.repeat=0;uiSettings.autoFull=auto;
  switchView("services");
  $("#quickImportUrl").value="invalid";$("#quickImportPlatform").value="auto";$("#quickImportBtn").click();
  check.importError=$("#importStatus").textContent.includes("Проверьте");$("#quickImportUrl").value="";
  switchView("local");
  const likedBefore=state.liked.length;
  $('#localList [data-action="like"]').click();
  check.unlike=state.liked.length===likedBefore-1;
  $('#localList [data-action="like"]').click();
  check.relike=state.liked.length===likedBefore && isLiked(state.localTracks[0]);
  audio.muted=true;
  playFromList(state.localTracks,0);
  check.localStart=await until(()=>!audio.paused && audio.currentTime>0 && audio.duration===2);
  await playFromList(state.localTracks,0,{offset:.75,paused:true});
  check.restoreTime=audio.paused && Math.abs(audio.currentTime-.75)<.05;
  check.storedLocal=!LS.get("nw_history",[]).some(t=>t.local && t.preview);
  $("#outputSetup").open=true;
  await wait(90);
  check.outputUI=!!$("#outputDevice option") && !!$("#outputStatus").textContent;
  $("#outputSetup").open=false;
  $("#gaplessWav").click();
  await playFromList(state.localTracks,0);
  const joined=audio.src;
  check.gaplessWav=!!joinedAudio && audio.duration===6 && getProgress().dur===2;
  let interruptions=0;
  const counted=()=>interruptions++;
  audio.addEventListener("pause",counted);
  audio.currentTime=1.77;
  check.gaplessBoundary=await until(()=>state.currentIdx===1) && audio.src===joined &&
    !audio.paused && interruptions===0 && getProgress().cur<1;
  audio.removeEventListener("pause",counted);
  $("#gaplessWav").click();
  $("#crossfadeWav").click();rangeInput("#crossfadeLength",2.5);
  await playFromList(state.localTracks,0);
  const mixed=audio.src;
  check.crossfadeWav=joinedAudio?.mode==="fade" && audio.duration===4 &&
    joinedAudio.overlapSeconds.join(",")==="1,1" && joinedAudio.segments[1].cue===1.5 &&
    +$("#crossfadeLength").value===2.5 && !$("#gaplessWav").checked;
  let pauses=0;
  const paused=()=>pauses++;
  audio.addEventListener("pause",paused);
  audio.currentTime=1.28;
  check.crossfadeMidpoint=await until(()=>state.currentIdx===1) && audio.src===mixed &&
    !audio.paused && pauses===0 && getProgress().cur>=.5 && getProgress().cur<1.6;
  audio.removeEventListener("pause",paused);
  // The head of the new title can be reached even before the shared cue.
  seekToRatio(.06);
  check.crossfadeSeek=await until(()=>state.currentIdx===1 && !joinedAudio && audio.src===state.current.preview &&
    !audio.paused && audio.currentTime>.07 && audio.currentTime<.9);
  $("#crossfadeWav").click();
  for(const depth of [8,16,24,32]){
    check["pcmWebView"+depth]=await pcmPlayback(depth);
  }
  await playFromList(state.localTracks,0);
  seekToRatio(.32);check.seek=Math.abs(audio.currentTime-.64)<.1;
  $("#nextBtn").click();check.next=await until(()=>!audio.paused && state.currentIdx===1 && state.current.title==="Волны");
  $("#prevBtn").click();check.previous=await until(()=>!audio.paused && state.currentIdx===0 && state.current.title==="Бриз");
  $("#playBtn").click();await wait(60);
  check.localPause=audio.paused && !state.playing;
  $("#playBtn").click();check.resume=await until(()=>!audio.paused && state.playing);
  audio.pause();
  $("#shuffleBtn").click();check.shuffle=state.shuffle;$("#shuffleBtn").click();
  $("#repeatBtn").click();$("#repeatBtn").click();
  check.repeat=state.repeat===2 && $("#fsRepeatBtn").classList.contains("one");$("#repeatBtn").click();
  $('#localList [data-action="queue-add"]').click();$("#queueBtn").click();
  check.queueAdd=state.queue.length===4 && !$("#queueDrawer").classList.contains("hidden");
  check.queueFits=$("#queueList").scrollWidth<=$("#queueList").clientWidth && $("#queueList .tr-main").offsetWidth>110 &&
    $(".queue-head").getBoundingClientRect().top>=$("#windowBar").getBoundingClientRect().bottom;
  check.queueCurrent=$$("#queueList .playing").length===1;
  const beforeDrag=state.queue.slice(),indexBefore=state.currentIdx;
  const drag=(from,to)=>{
    const dataTransfer=new DataTransfer();
    for(const [name,index] of [["dragstart",from],["dragover",to],["drop",to]]){
      $$("#queueList .track-row")[index].dispatchEvent(new DragEvent(name,{dataTransfer,bubbles:true,cancelable:true}));
    }
  };
  drag(0,2);
  check.dragOrder=state.queue[2]===beforeDrag[0] && state.queue[state.currentIdx]===state.current && !$("#dropOverlay.show");
  drag(2,0);
  check.dragRestore=state.queue.every((t,i)=>t===beforeDrag[i]) && state.currentIdx===indexBefore;
  const page=document.createElement("div");
  renderRows(page,Array.from({length:211},(_,i)=>DEMO[i%10]),"demo");
  check.pageLimit=page.querySelectorAll(".track-row").length===100;
  page.querySelector(".more-rows").click();
  check.pageAppend=page.querySelectorAll(".track-row").length===200 && page.querySelector(".track-row:last-of-type").dataset.idx==="199";
  const oldIndex=state.currentIdx,oldQueue=state.queue.slice();
  const direction=oldIndex===0?1:-1;
  const alt=step=>$("#queueList .playing").dispatchEvent(new KeyboardEvent("keydown",{key:step>0?"ArrowDown":"ArrowUp",altKey:true,bubbles:true}));
  alt(direction);
  check.keyboardOrder=state.currentIdx===oldIndex+direction && state.queue[state.currentIdx]===state.current;
  alt(-direction);
  check.restoreOrder=state.queue.every((t,i)=>t===oldQueue[i]) && state.currentIdx===oldIndex;
  $("#queueList .queue-more").click();
  check.trackMenu=$("#trackMenu").matches(":popover-open") && !!$("#trackMenu [data-action=add]");
  $("#trackMenu").hidePopover();
  check.picker=$("#appearanceCard input").type==="color" && !$("#trackMenu [href]");
  $("#clearQueueBtn").click();
  check.queueClear=state.queue.length===1 && state.queue[0]===state.current;
  $("#eqBtn").click();
  check.panelSwitch=$("#queueDrawer").classList.contains("hidden") && !$("#eqPanel").classList.contains("hidden") &&
    $("#queueBtn").getAttribute("aria-expanded")==="false" && $("#eqBtn").getAttribute("aria-expanded")==="true";
  $("#queueBtn").click();
  check.queueSwitch=$("#eqPanel").classList.contains("hidden") && !$("#queueDrawer").classList.contains("hidden");
  $("#queueClose").click();
  check.panelFocus=document.activeElement===$("#queueBtn") && $("#queueBtn").getAttribute("aria-expanded")==="false";
  $("#eqBtn").click();$("#lookShortcut").click();
  check.inspectorReplacesEq=$("#lookDock").matches(":popover-open") && $("#eqBtn").getAttribute("aria-expanded")==="false";
  $("#queueBtn").click();
  check.queueReplacesInspector=!$("#lookDock").matches(":popover-open") && $("#queueBtn").getAttribute("aria-expanded")==="true";
  $("#shelfButton").click();
  check.playlistsReplaceQueue=$("#shelf").matches(":popover-open") && $("#queueBtn").getAttribute("aria-expanded")==="false";
  $("#shelf").hidePopover();
  $("#shelfButton").click();$("#newPlaylistBtn").click();
  check.playlistDialog=$("#modalRoot").matches(":modal") && document.activeElement===$("#plNameInput");
  $('#modalRoot [data-action="close-modal"]').click();
  check.playlistReturn=!$("#modalRoot").open && document.activeElement===$("#shelfButton");
  const create=name=>{
    $("#newPlaylistBtn").click();$("#plNameInput").value=name;
    $('[data-action="create-playlist-confirm"]').click();
  };
  create("Подборка 22");
  $('#localList [data-action="add"]').click();
  $('[data-action="add-to-playlist"]').click();$('[data-action="add-to-playlist"]').click();
  $('[data-action="close-modal"]').click();
  check.playlistAdd=state.playlists[0].tracks.length===1 && !state.pendingAddTrack;
  $('#playlistList [data-action="open-playlist"]').click();
  check.playlistView=$("#playlistTitle").textContent==="Подборка 22" && !!$("#playlistTracks .track-row");
  $("#playPlaylistBtn").click();
  check.playlistPlay=await until(()=>!audio.paused && state.queue.length===1 && state.current.title==="Бриз");
  audio.pause();$("#playlistBack").click();create("Удалить");
  check.emptyPlaylist=!state.playlists[0].tracks.length;
  $('#playlistList [data-action="open-playlist"]').click();
  check.emptyPlaylistControls=$("#playPlaylistBtn").disabled && !!$("#playlistTracks [data-action=browse]");
  $("#deletePlaylistBtn").click();
  $('[data-action="delete-playlist-confirm"]').click();
  check.playlistDelete=state.playlists[0].name==="Подборка 22" && isLiked(state.localTracks[0]);
  const data={format:"jirsquad-library-1",liked:[],history:[],playlists:[{id:"sample",name:"Архив",tracks:[]}]};
  const fixture={target:{files:[new File([JSON.stringify(data)],"library.json")],value:""}};
  await importLibrary(fixture);await importLibrary(fixture);
  check.importLibrary=state.playlists.filter(p=>p.name==="Архив").length===1;
  $("#eqBtn").click();
  $('#eqPresets [data-eq-preset="basshead"]').click();
  check.eqPreset=eqGains[0]===10 && !$("#eqPanel").classList.contains("hidden");
  rangeInput("#eqSliders input",3);
  check.eqManual=eqPresetId==="custom" && eqGains[0]===3;
  rangeInput("#eqPreamp",2);
  $("#eqPresetName").value="Контрольный пресет";$("#eqPresetSave").click();
  const preset=eqPresetId;
  $('#eqPresets [data-eq-preset="flat"]').click();
  document.querySelector('[data-eq-preset="'+preset+'"]').click();
  check.namedEq=eqPreamp===2 && eqGains[0]===3 && LS.get("nw_eq_custom",[])[0].id===preset &&
    // Edited Basshead: +3, +6 and +2, preamp +2, plus 1 dB reserve.
    $("#eqHeadroom").textContent.includes("14.0");
  rangeInput("#eqPreamp",0);
  rangeInput("#reverbMix",0);rangeInput("#depth8d",0);
  check.zeroFx=!fxState.reverb && !fxState.mode8d;
  $("#fx8d").click();$("#fxReverb").click();
  check.toggleAfterZero=fxState.reverb && fxState.reverbMix>0 && fxState.mode8d && fxState.depth8d>0;
  $("#fx8d").click();$("#fxReverb").click();
  rangeInput("#reverbMix",72);rangeInput("#depth8d",61);
  check.enableBySlider=fxState.reverb && fxState.mode8d;
  $("#fx8d").click();$("#fxReverb").click();$("#eqBtn").click();
  switchView("home");
  const salt=state.waveSalt;
  $("#waveRefresh").click();check.refresh=state.waveSalt===salt+1 && !!state.lists.wave.length;
  // A square artwork fixture exercises the actual <img> path as well as the no-cover case.
  const cv=document.createElement("canvas");cv.width=cv.height=600;
  const ctx=cv.getContext("2d"),gradient=ctx.createLinearGradient(0,600,600,80);
  gradient.addColorStop(0,"#050919");gradient.addColorStop(.52,"#235964");gradient.addColorStop(1,"#e9885b");
  ctx.fillStyle=gradient;ctx.fillRect(0,0,600,600);
  ctx.fillStyle="#ffdda1";ctx.beginPath();ctx.arc(436,280,48,0,Math.PI*2);ctx.fill();
  for(let i=0;i<6;i++) {
    ctx.fillStyle="hsl(202,42%,"+(31-4*i)+"%)";ctx.beginPath();ctx.moveTo(0,600);
    for(let x=0;x<=600;x+=3)ctx.lineTo(x,320+15*i+Math.cos(.01*x-i)*24+Math.sin(.022*x+i/3)*8);
    ctx.lineTo(600,600);ctx.fill();
  }
  check.wallRemoved=!document.body.classList.contains("wallpaper") && !$("#wallAdjust,#wallDim,#wallValue,#wallPicker");
  check.noPaletteEditor=!$("#themeChoices,#customAccent,#customPanel,#applyColors");
  check.defaultScheme=document.body.dataset.scheme==="dark" && document.body.dataset.theme==="graphite";
  state.current={...state.localTracks[0],cover:cv.toDataURL("image/png")};state.waveActive=true;
  window.lyricFixture=state.current;
  updateNowPlaying();await wait(100);
  const img=$("#waveArtwork img"),rect=$(".hero").getBoundingClientRect();
  const before=Studio.accent();
  await wait(140);
  check.ambientFromCover=document.body.dataset.coverTone==="sampled" &&
    ["--air-main","--air-edge"].every(k=>!!document.body.style.getPropertyValue(k));
  check.fixedAlbumAccent=Studio.accent()===before && Studio.accent()===sceneColors.amber;
  check.realCover=!!img && img.naturalWidth===600 && getComputedStyle(img).objectFit==="cover" &&
    img.getBoundingClientRect().width>=rect.width-2 && img.getBoundingClientRect().height>=rect.height-2;
  const cover=$("#waveArtwork"),spectrum=new Uint8Array(1024);
  spectrum.fill(220,2,7);
  Studio.beat(1200,spectrum,44100,2048,true);
  check.miniPulse=motionLimited() || $("#npCover").style.transform.includes("scale");
  const scale=+cover.style.transform.match(/scale\(([\d.]+)/)?.[1];
  check.headerPulse=motionLimited() ? !cover.style.transform :
    scale>=1.005 && scale<=1.012 && !cover.style.filter;
  $("#gameMode").click();Studio.beat(1235,spectrum,44100,2048,true);
  check.noPulseGame=!cover.style.transform && !cover.style.filter;
  $("#gameMode").click();Studio.clearBeat();
  spectrum.fill(0);spectrum.fill(255,60,90);
  Studio.beat(1290,spectrum,44100,2048,true);
  check.noHighPulse=!cover.style.transform;Studio.clearBeat();
}
window.prepareRestart=()=>{
  $("#appearanceCard [data-color-mode=light]").click();
  chooseAccent(sceneColors.indigo,"#appearanceCard input");
  rangeInput("#volumeBar",35);rangeInput("#reverbMix",72);rangeInput("#depth8d",61);
  if(!$("#gameMode").checked)$("#gameMode").click();
  if(!$("#crossfadeWav").checked)$("#crossfadeWav").click();
  const saved=LS.get("nw_ui",{});
  LS.set("nw_ui",{...saved,font:"monocraft",theme:"pearl",wallSource:"file",navigation:"right",
    miniMeter:"ring",autoFull:false,waveOnline:false});
};
window.testRestart=()=>({
  appearanceRecall:document.body.dataset.navigation==="floating" && document.body.dataset.corners==="small" &&
    document.body.dataset.miniMeter==="line" && document.body.dataset.scene==="indigo",
  wallpaper:!document.body.classList.contains("wallpaper") && uiSettings.wallSource==="solid",
  tray:!$("#trayEnabled").checked && LS.get("nw_ui",{}).tray===false,
  accent:Studio.accent()===sceneColors.indigo && $$("[data-accent-picker]").every(el=>el.value===sceneColors.indigo),
  theme:document.body.dataset.theme==="paper" && document.body.dataset.scheme==="light" && uiSettings.colorMode==="light",
  preservedCompatibility:LS.get("nw_ui",{}).theme==="pearl" && LS.get("nw_ui",{}).font==="monocraft",
  font:document.body.dataset.font==="onest",
  consent:!uiSettings.autoFull && !uiSettings.waveOnline,
  progress:uiSettings.progress==="line",
  game:$("#gameMode").checked && document.body.classList.contains("game-mode"),
  discord:!$("#discordEnabled").checked,
  spotify:!remote.connected && !$("#spotifyConnectBtn").disabled,
  spotifyLinks:LS.get("nw_sp_links",[]).length===1 && !!$("#spSaved [data-bookmark]"),
  volume:+$("#volumeBar").value===35,
  effects:$("#fxReverb").checked && $("#fx8d").checked && +$("#reverbMix").value===72 && +$("#depth8d").value===61,
  gains:+$("#eqSliders input").value===3 && eqPresetId==="custom",
  namedEq:eqNamed.some(p=>p.name==="Контрольный пресет" && p.gains[0]===3 && p.preamp===2),
  crossfade:$("#crossfadeWav").checked && !$("#gaplessWav").checked && +$("#crossfadeLength").value===2.5,
  liked:state.liked.some(t=>t.title==="Бриз"),
  history:state.history.some(t=>t.title==="Бриз"),
  artist:state.likedArtists.includes("Туман"),
  waveBoundary:Wave.validSession(waveSession) && !Wave.signals(state,waveSession).history.some(t=>t.title==="Бриз") &&
    !Wave.signals(state,waveSession).likedArtists.includes("Туман") &&
    Wave.signals(state,waveSession).likedArtists.includes("Маяк") &&
    Wave.signals(state,waveSession).liked.map(t=>t.title).join()==="Море" &&
    Wave.signals(state,waveSession).playlists.length===1,
  playlists:state.playlists.some(p=>p.name==="Подборка 22" && p.tracks.length===1) && state.playlists.some(p=>p.name==="Архив")
});

async function regression23(check){
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const until=async predicate=>{
    for(let i=0;i<35 && !predicate();i++)await wait(40);
    return !!predicate();
  };
  const display=state.current;
  const buttons=[$("#playBtn"),$("#fsPlayBtn")],pairs=buttons.map(b=>[...b.children]);
  const dimensions=()=>[$("#prevBtn"),$("#playBtn"),$("#nextBtn")].map(b=>[b.offsetLeft,b.offsetTop,b.clientWidth,b.clientHeight].join(",")).join("|");
  const layout=dimensions();
  playFromList(state.localTracks,0);
  check.transportStart=await until(()=>state.playing && !audio.paused);
  for(const id of ["nextBtn","prevBtn","nextBtn","nextBtn","prevBtn"]){
    $("#"+id).click();await wait(22);
  }
  check.fastSwitch=await until(()=>state.currentIdx===1 && state.current.title==="Волны" && state.playing && !audio.paused);
  for(let i=0;i<4;i++){ $("#playBtn").click();await wait(28); }
  check.fastToggle=await until(()=>state.playing && !audio.paused && buttons.every(b=>b.classList.contains("playing-now")));
  $("#playBtn").click();await wait(240);
  check.playGlyph=audio.paused && buttons.every(b=>!b.classList.contains("playing-now") && b.getAttribute("aria-label")==="Играть");
  check.stableTransport=layout===dimensions() && buttons.every((b,i)=>pairs[i].length===2 &&
    pairs[i].every((node,n)=>node===b.children[n]));
  $("#gameMode").click();
  check.noTransportMotion=getComputedStyle($("#playBtn svg")).transitionDuration==="0s";
  $("#gameMode").click();
  state.current=state.localTracks[0];state.waveActive=true;updateNowPlaying();
  const visuals=()=>[$("#waveArtwork img"),$("#npCover"),$("#fsCover")];
  const icon=i=>!!i && i.getAttribute("src")===APP_ART && i.classList.contains("app-art") && i.complete && !!i.naturalWidth;
  check.emptyArt=await until(()=>visuals().every(icon));
  check.rowArt=[$("#localList .tr-cover"),$("#waveGrid .tc-cover")].every(i=>i?.getAttribute("src")===APP_ART);
  const bad={...state.current,cover:"data:image/png;base64,YnJva2Vu"};
  const fixture=document.createElement("div");
  fixture.innerHTML=coverImg(bad,"tr-cover",true)+coverImg(bad,"tc-cover",true);
  document.body.append(fixture);
  state.current=bad;updateNowPlaying();
  check.failedArt=await until(()=>[...visuals(),...fixture.children].every(icon));
  fixture.remove();state.current=display;updateNowPlaying();
  check.recoverArt=await until(()=>visuals().every(i=>!!i && i.naturalWidth===600 && !i.classList.contains("app-art")));

  const snapshot=()=>JSON.stringify([state.history,state.liked,state.likedArtists,state.playlists]);
  const cancel=snapshot(),counts=JSON.stringify(state.listens);
  switchView("services");$("#resetWaveBtn").click();
  $('#modalRoot [data-action="close-modal"]').click();
  check.waveCancel=!waveSession && snapshot()===cancel && JSON.stringify(state.listens)===counts;
  const queue=state.queue;
  $("#resetWaveBtn").click();$("#confirmWaveReset").click();
  check.resetPreservesLibrary=snapshot()===cancel && state.queue.length===1 && state.queue[0]===display;
  const blank=Wave.signals(state,waveSession);
  check.resetCleared=!state.waveActive && queue!==state.queue &&
    !blank.history.length && !blank.liked.length && !blank.likedArtists.length && !blank.playlists.length &&
    !Object.keys(state.listens).length && !localStorage.getItem("nw_listens") &&
    $("#waveSummary").textContent.includes("чистого листа");
  check.resetCold=state.lists.wave.length>0 && state.lists.wave.every(t=>t.waveReason==="Новое для вас");
  playFromList(state.localTracks,1);
  check.playAfterReset=await until(()=>state.playing && state.current.title==="Волны");
  const manualQueue=state.queue,playing=state.current;
  $("#resetWaveBtn").click();$("#confirmWaveReset").click();
  check.manualQueueUnchanged=state.queue===manualQueue && state.queue.length===3 && state.current===playing && !audio.paused;
  audio.pause();
  playFromList(state.localTracks,1);
  check.newPlay=await until(()=>Object.hasOwn(state.listens,Wave.identity(state.localTracks[1])));
  audio.pause();
  toggleLike(state.localTracks[2]);
  Collection.openArtist("Маяк",false);$("#artistFollow").click();
  switchView("local");
  $$('#localList [data-action="add"]')[1].click();
  const index=state.playlists.findIndex(p=>p.name==="Архив");
  $('#modalRoot [data-action="add-to-playlist"][data-idx="'+index+'"]').click();closeModal();
  const fresh=Wave.signals(state,waveSession);
  check.newSignals=fresh.history.length===1 && fresh.history[0].title==="Волны" &&
    fresh.liked.map(t=>t.title).join()==="Море" && fresh.likedArtists.join()==="Маяк" &&
    fresh.playlists.length===1 && fresh.playlists[0].tracks.map(t=>t.title).join()==="Волны";
  await spotifyFixtures(check);
  state.current=display;state.waveActive=true;switchView("home");updateNowPlaying();await wait(150);
}

async function spotifyFixtures(check){
  const send=spotifyRequest, sdk=window.Spotify;
  try{
    remote.account=true;
    for(const [status,reason,name,part] of [[401,"","loginExpired","Войти заново"],[403,"allowlist","notListed","User Management"],
        [429,"","rateLimit","Лимит"],[0,"","network","сеть"]]){
      spotifyRequest=async()=>({status,reason});
      await checkSpotify();
      check[name]=!remote.connected && $("#spotifyHelp").textContent.includes(part) &&
        !$("#spotifyRetryBtn").classList.contains("hidden") && $("#spotifyLibraryBtn").classList.contains("hidden");
    }
    const calls=[];
    spotifyRequest=async args=>{
      calls.push(args);
      if(args.path==="/v1/me/player/devices")return {status:200,data:{devices:[
        {id:"unit-device",name:"Тест"},{id:"ignored",name:"Недоступно",is_restricted:true}]}};
      if(args.path==="/v1/me/playlists?limit=50")return {status:200,data:{items:[],next:null}};
      return {status:args.method==="PUT"?204:200};
    };
    check.spotifyVerified=await checkSpotify() && remote.connected && calls[0].path==="/v1/me" &&
      !$("#spotifyLibraryBtn").classList.contains("hidden");
    await syncSpotifyPlaylists();
    check.spotifySync=calls.some(c=>c.path==="/v1/me/playlists?limit=50");
    await refreshSpotifyDevices();
    check.spotifyDevices=$("#spotifyDevice").options.length===2;
    $("#spotifyDevice").value="unit-device";$("#spotifyDevice").dispatchEvent(new Event("change"));
    const ok=await playViaSpotifySdk("spotify:track:0123456789ABCDEFGHIJKL",playSequence);
    clearInterval(remote.refreshTimer);
    if(ok){await state.spotifyPlayer.seek(500);await state.spotifyPlayer.pause();}
    check.spotifyConnect=ok && calls.some(c=>c.path==="/v1/me/player/play?device_id=unit-device" && c.method==="PUT") &&
      calls.some(c=>c.path.endsWith("&position_ms=500")) && calls.some(c=>c.path.includes("/pause?device_id=unit-device"));
    forgetSpotifyDevice();
    window.Spotify={Player:class {
      addListener(name,fn){this[name]=fn;}
      disconnect(){}
      async connect(){this.initialization_error();return false;}
    }};
    check.spotifyNoDrm=!await loadSpotifySdk() && remote.playbackHelp.includes("Spotify Connect");
    check.spotifyPremium=spotifyProblem(403,"premium","/v1/me/player/play").includes("Premium");
  }finally{
    spotifyRequest=send;window.Spotify=sdk;
    forgetSpotifyDevice();remote.account=false;remote.connected=false;
    remote.issue=remote.playbackHelp=remote.libraryStatus="";renderServices();rebuildWave();
  }
}

async function regression24(check){
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const until=async (fn,n=40)=>{for(let i=0;i<n&&!fn();i++)await wait(80);return !!fn();};
  const link="https://open.spotify.com/track/0Lr4kGOYn9l83EjuK6cZFQ";
  const listId="37i9dQZF1DXcBWIGoYBM5M", listLink="https://open.spotify.com/playlist/"+listId;
  const snapshot={playlists:state.playlists.slice(),playlist:state.currentPlaylistId,wave:structuredClone(waveSession),
    history:state.history.slice(),listens:structuredClone(state.listens),current:state.current,queue:state.queue,
    idx:state.currentIdx,waveActive:state.waveActive};
  const send=spotifyRequest;
  try{
    await doSearch(link+"?si=discard#example");
    check.spLinks=!!$("#view-spotify.active") && $("#spUrl").value===link && !lastSearchQuery &&
      !$("#spCard a") && !!$("#spCard .brand-badge[title=Spotify]");
    check.spCanonical=SpotifyHub.direct("spotify:playlist:"+listId).url===listLink &&
      !SpotifyHub.direct("https://open.spotify.com.example.com/playlist/"+listId) && !SpotifyHub.direct(listLink+"/wrong");
    $("#spBookmark").click();$("#spBookmark").click();
    check.spDedup=$$("#spSaved [data-bookmark]").length===1 && LS.get("nw_sp_links",[])[0].url===link;
    $("#spSaved [data-forget]").click();check.spRemove=!$("#spSaved [data-bookmark]");
    $("#spBookmark").click();
    check.noPreviewWidget=!$("#spWidget") && !$("#spFrame iframe");
    $("#spFinder").click();
    check.independent=!!$("#view-find.active") && !$("#spFrame iframe") && !$("#findInput").value && !$("#findLinks a");
    const file=RecordFinder.ownLists(JSON.stringify({playlists:[{name:"Тест",items:[
      {track:{trackName:"Бриз",artistName:"Туман",trackUri:"spotify:track:secret"}},{episode:{name:"Нет"}},
      {track:{trackName:"Волны",artistName:"Маяк"}}]}]}),"Playlist1.json");
    check.personalFile=file[0].text==="Туман — Бриз\nМаяк — Волны" &&
      RecordFinder.ownLists('{"tracks":[{"artist":"Маяк","track":"Волны"}]}',"YourLibrary.json")[0].text==="Маяк — Волны";
    $("#findInput").value=link;await RecordFinder.search();
    check.rejectTransfer=!$("#findLinks a") && !$("#findResults").childElementCount;
    $("#findInput").value=file[0].text;await RecordFinder.search();
    check.findExact=!!$(".find-choice") && $("#findPlay").disabled && $("#findSave").disabled &&
      RecordFinder.compare("Туман — Бриз",state.localTracks[0])===100 &&
      RecordFinder.compare("Туман — Бриз",{artist:"Туман",title:"Бриз (Remix)"})<90;
    $(".find-choice").click();await RecordFinder.visit(1);$(".find-choice").click();
    check.findChosen=$("#findPlay").textContent.includes("2 из 2") &&
      !$("#findLinks a") && $$("#findLinks .brand-badge").length===2 && !$("#findLinks .brand-badge[title=Spotify]");
    audio.muted=true;$("#findPlay").click();
    check.findQueue=await until(()=>state.playing && state.queue.length===2 && state.current.title==="Бриз" && state.current.chosenSource);
    $("#nextBtn").click();check.findNext=await until(()=>state.playing && state.current.title==="Волны");
    $("#prevBtn").click();check.findPrev=await until(()=>state.playing && state.current.title==="Бриз");
    audio.pause();$("#findName").value="Тест выбора";$("#findSave").click();
    check.findSave=!!$("#view-playlist.active") && state.playlists[0].tracks.map(t=>t.title).join()==="Бриз,Волны" &&
      state.playlists[0].tracks.every(t=>t.chosenSource && t.source==="local");
    $("#findInput").value="Нет такого совпадения 06511";await RecordFinder.search();
    check.findEmpty=$("#findPlay").disabled && $("#findStatus").textContent.includes("Совпадений нет");
    $("#findInput").value=file[0].text;await RecordFinder.search();
    const guest={...Collection.mapped({artist:"Туман",title:"Бриз",uri:"spotify:track:0Lr4kGOYn9l83EjuK6cZFQ"},"spotify"),publicLink:true};
    await playFromList([guest],0);
    check.publicLocal=await until(()=>state.playing && playingSource?.local && state.current.uri===guest.uri && !remote.connected);
    audio.pause();
    let version=1, cause="", pages=0;
    const track={id:"0Lr4kGOYn9l83EjuK6cZFQ",type:"track",name:"Тест Spotify",artists:[{name:"Автор"}]};
    remote.account=remote.connected=true;updateSpotifyUI();
    spotifyRequest=async ({path})=>{
      if(path==="/v1/me/playlists?limit=50")return {status:200,data:{items:[{id:listId,name:"Альбом 24"}]}};
      if(path==="/v1/me/tracks?limit=50")return {status:200,data:{items:[{track}],next:"https://api.spotify.com/v1/me/tracks?limit=50&offset=1"}};
      if(path.endsWith("offset=1"))return {status:200,data:{items:[{track:{...track,name:"Ещё один"}}]}};
      if(path==="/v1/playlists/"+listId)return {status:200,data:{id:listId,name:"Альбом 24",snapshot_id:String(version)}};
      if(path==="/v1/playlists/"+listId+"/items?limit=50"){
        pages++;
        if(cause==="limit")return {status:429};
        return {status:200,data:{items:cause==="empty"?[]:cause==="partial"?[{item:track},{item:null}]:
          [{item:{...track,name:"Версия "+version}}]}};
      }
      throw Error("Unexpected test route "+path);
    };
    await SpotifyHub.browse();
    check.spChoose=$$("#spChoices [data-collection]").length===2 && !state.playlists.some(p=>p.spotifyId===listId);
    await SpotifyHub.prepare({id:"liked",name:"Любимые треки"});
    check.spLikedPreview=$$("#spChoices .hub-item").length===2 && !$("#spAuto").checked && !state.playlists.some(p=>p.spotifyId==="liked");
    $("#spSave").click();
    check.spLiked=state.playlists[0].spotifyId==="liked" && !state.playlists[0].spotifyAuto && state.playlists[0].tracks.length===2;
    await SpotifyHub.browse();await SpotifyHub.prepare({id:listId});
    check.spPreview=!state.playlists.some(p=>p.spotifyId===listId) && $("#spChoices").textContent.includes("Версия 1");
    $("#spAuto").click();$("#spSave").click();
    const id=state.playlists[0].id;
    await SpotifyHub.autoRefresh();check.spUnchanged=pages===1 && state.playlists[0].spotifyAuto;
    version++;await SpotifyHub.autoRefresh();
    check.spUpdated=pages===2 && state.playlists[0].id===id && state.playlists[0].tracks[0].title==="Версия 2" &&
      state.playlists.filter(p=>p.spotifyId===listId).length===1;
    version++;
    for(cause of ["empty","partial","limit"]){
      await SpotifyHub.autoRefresh();
      check["spPreserve_"+cause]=state.playlists[0].tracks[0].title==="Версия 2" && state.playlists[0].spotifySnapshot==="2";
    }
    SpotifyHub.detach();check.spNoAutoAfterLogout=!state.playlists.some(p=>p.spotifyAuto);
    remote.account=remote.connected=false;updateSpotifyUI();spotifyRequest=send;
    if(window.__previewCheck){
      audio.muted=true;
      const autoMatchEnabled=uiSettings.autoFull;
      try{
        uiSettings.autoFull=false;
        await doSearch("https://music.yandex.ru/album/419460/track/71263");
        $(".provider-panel button")?.click();
        check.yandexFullMatch=await until(()=>state.current?.source==="yandex" &&
          playingSource?.source==="youtube" && state.playing && audio.currentTime>.25 && audio.duration>250,400);
        audio.pause();
      }finally{uiSettings.autoFull=autoMatchEnabled;}
      const first=await SpotifyHub.inspect(link),second=await SpotifyHub.inspect(listLink);
      check.spPublicCard=first?.title && !first.title.includes(" · ") && second?.title && !second.title.startsWith("Плейлист Spotify ·");
      window.cards24=[first.title,second.title];
      await SpotifyHub.publicMusic(true);
      check.guestPlaylist=state.playlists.some(p=>p.publicUrl===listLink && p.tracks.length>1);
      const imported=state.playlists.find(p=>p.publicUrl===listLink);
      check.spotifyAlbumArt=await until(()=>imported && albumArt.has(artId(imported.tracks[0])) &&
        $("#playlistTracks .tr-cover")?.naturalWidth>100,120);
      check.visibleCovers=await until(()=>[...$("#playlistTracks").querySelectorAll(".tr-cover")].slice(0,5)
        .filter(img=>img.src.includes("/api/art?") && img.naturalWidth>100).length>=4,160);
      window.artTracks=imported.tracks;window.artTitle=imported.name;
      await SpotifyHub.inspect(link);
      const activeAccent=Studio.accent();
      audio.muted=true;
      await SpotifyHub.publicMusic();
      check.guestFull=await until(()=>state.playing && !remote.connected && audio.duration>100 && fullSource(playingSource||state.current),200);
      if(check.guestFull){
        check.remotePalette=Studio.accent()===activeAccent;
        audio.currentTime=85;
        check.guestSeek=await until(()=>!audio.seeking && audio.currentTime>85.1 && !audio.paused,200);
        window.cards24.push({source:playingSource?.source,duration:audio.duration,position:audio.currentTime});
        audio.pause();
      }
      // Independent catalogue metadata, never a Spotify URI. The Spotify privacy guard
      // is tested separately and intentionally blocks external lyric lookups.
      const sc={source:"preview",title:"Бимер",artist:"3g0th2002",duration:147,id:"sc-test"};
      await playFromList([sc],0);
      $("#lyricsBtn").click();
      check.lyricsOnline=await until(()=>$$("#lyricScroll .lyricLine").length>5,180);
      closeFs();
      check.soundcloudMatch=await until(()=>playingSource?.source==="soundcloud" && state.playing && audio.currentTime>.2,90);
      if(check.soundcloudMatch){
        seekToRatio(83/audio.duration);
        check.soundcloudSeek=await until(()=>!audio.seeking && audio.currentTime>83.2 && !audio.paused,200);
        window.scReport={duration:audio.duration,seek:audio.currentTime,source:playingSource.source};
        audio.pause();
      }
      RecordFinder.open();$("#findInput").value="deadmau5";
      await RecordFinder.search();
      const choices=$$("#findResults .find-choice").filter(b=>b.dataset.id.startsWith("au"));
      const button=choices.find(b=>b.dataset.id==="auQxamW")||choices[0];
      check.audiusChoices=choices.length>1 && !!button && $("#findPlay").disabled;
      if(button){
        button.click();$("#findPlay").click();
        check.audiusPlaying=await until(()=>state.current.source==="audius" && state.playing && audio.currentTime>.25,270);
        check.audiusDuration=audio.duration>90 && Math.abs(state.current.duration-audio.duration)<3 && fullSource(playingSource||state.current);
        if(check.audiusPlaying && audio.duration>50){
          seekToRatio(47/audio.duration);
          check.audiusAfter30=await until(()=>!audio.seeking && audio.currentTime>47.5 && !audio.paused && state.playing,220);
        }else check.audiusAfter30=false;
        window.audius24={id:state.current.id,title:state.current.title,seconds:audio.duration,seek:audio.currentTime,
          error:audio.error?.code||0,source:state.current.source,network:audio.networkState,ready:audio.readyState};
        audio.pause();
      }else window.audius24={reason:$("#findStatus").textContent};
      await doSearch("deadmau5","audius");
      check.audiusSearchTab=state.lists.searchView.length>0 &&
        state.lists.searchView.every(t=>t.source==="audius" && fullSource(t));
    }
  }finally{
    audio.pause();playingSource=null;clearTimeout(waveTimer);closeModal();
    spotifyRequest=send;remote.connected=remote.account=false;remote.syncing=false;remote.libraryStatus="";SpotifyHub.clear();
    state.playlists=snapshot.playlists;state.currentPlaylistId=snapshot.playlist;waveSession=snapshot.wave;
    state.history=snapshot.history;state.listens=snapshot.listens;state.current=snapshot.current;
    state.currentIdx=snapshot.idx;state.queue=snapshot.queue;state.waveActive=snapshot.waveActive;
    persistWaveSession();persistUser();LS.set("nw_listens",state.listens);renderQueue();renderUserLists();renderServices();
    updateNowPlaying();switchView("home");
  }
}
