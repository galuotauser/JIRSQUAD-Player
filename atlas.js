"use strict";
// Archived profile codec: old themes remain readable, but cannot override the fixed edition.
const Atlas = (() => {
  const options = {
    navigation:{top:"Сверху",left:"Слева",right:"Справа",bottom:"Снизу",floating:"Парящее"},
    deck:{classic:"Обычный",dynamic:"Динамический"},
    weight:{normal:"По умолчанию",medium:"Средняя",bold:"Жирная"},
    leading:{normal:"Обычный",airy:"Свободный"},
    spacing:{normal:"Обычные",roomy:"Широкие"},
    elementSize:{normal:"Обычные",large:"Крупные"},
    wallSource:{file:"Свой файл",solid:"Без картинки",artwork:"Обложка"},
    wallFit:{cover:"Заполнить",contain:"Вместить",stretch:"Растянуть"},
    wallBlur:{none:"Нет",soft:"Слабое",strong:"Сильное"},
    transparency:{standard:"Обычная",opaque:"Нет",glass:"Стекло",blur:"Размытие"},
    navStyle:{standard:"Обычный",compact:"Узкий",full:"Подписи"},
    emphasis:{ink:"Заливка",line:"Линия",plain:"Цвет"},
    finder:{inline:"Сверху",dialog:"Окном"},
    corners:{soft:"Средние",square:"Прямые",small:"Малые",round:"Большие"},
    captions:{icons:"Значки",dots:"Точки"},
    homeOrder:{mix:"Сначала волна",recent:"Сначала недавние"},
    recentRows:{normal:"Обычная",dense:"Плотная"},
    heroStyle:{vinyl:"Винил",horizon:"Пейзаж",quiet:"Лаконично",signal:"Сигнал"},
    playerStyle:{classic:"Студия",strip:"Компактная",island:"Плавающая"},
    artShape:{cover:"По теме",circle:"Круг",square:"Квадрат"},
    miniStyle:{full:"Полный",side:"Сбоку",reverse:"Снизу"},
    miniAnchor:{auto:"Как окно",tl:"Слева ↑",tr:"Справа ↑",bl:"Слева ↓",br:"Справа ↓"},
    miniBackdrop:{theme:"Тема",art:"Обложка",tone:"Её цвет"},
    miniMeter:{line:"Линия",fill:"Заливка",ring:"Кольцо"},
    miniArt:{cover:"По теме",circle:"Круг",square:"Квадрат"},
    miniShell:{flat:"Панель",pill:"Капсула"},
    winZoom:{"75":"75%","90":"90%","100":"100%","110":"110%","125":"125%"},
    maxZoom:{"75":"75%","90":"90%","100":"100%","110":"110%","125":"125%",auto:"Авто"}
  };
  const enums={
    ...Object.fromEntries(Object.entries(options).map(([k,v])=>[k,Object.keys(v)])),
    theme:"dynamic ink jade violet blue rose sakura amber mint cobalt pearl amoled custom".split(" "),
    font:"manrope rubik unbounded monocraft press onest nunito comfortaa oswald literata exo system".split(" "),
    progress:["flow","line","steps"],density:["standard","compact"],size:["regular","large"],motion:["on","quiet","off"]
  };
  const defaults={...Object.fromEntries(Object.entries(enums).map(([k,v])=>[k,v[0]])),
    winZoom:"100",maxZoom:"auto",customBase:"#101012",customAccent:"#ff8652",
    customPanel:"",customText:"",customIcon:"",customBorder:"",customPlayer:"",customNav:"",wallDim:60,
    followSystem:false,showBadges:true,atmosphere:true,waveCards:true};
  const initial={theme:"ink",font:"onest",navigation:"left",navStyle:"full",heroStyle:"signal",wallSource:"solid"};
  const presets=[
    ["Матрица","Винил · верхнее меню",{}],
    ["Полюс","Светлый · остров",{theme:"pearl",font:"onest",playerStyle:"island",navigation:"bottom",corners:"round",emphasis:"line",artShape:"circle",miniMeter:"ring"}],
    ["Кассета","Графит · список",{theme:"amoled",font:"rubik",heroStyle:"quiet",navigation:"left",navStyle:"compact",corners:"square",progress:"steps",playerStyle:"strip",density:"compact",waveCards:false,miniStyle:"side"}],
    ["Закат","Пейзаж · подписи",{theme:"rose",font:"nunito",heroStyle:"horizon",navigation:"left",navStyle:"full",corners:"small",miniBackdrop:"tone",miniMeter:"fill"}],
    ["Сигнал","Тёмный · боковое меню",initial],
    ["Эфир","Цвет обложки · парящее меню",{theme:"dynamic",font:"onest",heroStyle:"quiet",navigation:"floating",playerStyle:"island",deck:"dynamic",corners:"round",miniBackdrop:"art",homeOrder:"recent"}]
  ];
  // Whitelist only UI fields, never credentials, playback, files or other stored settings.
  function snapshot(source={}){
    const out={...defaults};
    for(const [k,v] of Object.entries(out)){
      const value=source?.[k];
      if(k==="wallDim" ? Number.isInteger(value) && value>=20 && value<=90 :
        enums[k] ? enums[k].includes(value) : typeof v==="boolean" ? typeof value==="boolean" :
        typeof value==="string" && /^#[\da-fA-F]{6}$/.test(value))out[k]=value;
    }
    if(!source?.theme && source?.amoled===true)out.theme="amoled";
    if(source?.font==="mono")out.font="monocraft";
    return out;
  }
  function encodeLook(name,settings){
    return JSON.stringify({format:"maclourier-theme",version:1,name:name.trim().slice(0,32)||"Мой образ",look:snapshot(settings)},null,2);
  }
  function decodeLook(text){
    if(text.length>65536)throw Error("Файл темы слишком большой.");
    const data=JSON.parse(text);
    if(!["maclourier-theme","jirsquad-theme"].includes(data?.format) || data.version!==1 || typeof data.name!=="string" ||
      !data.name.trim() || data.name.length>32 || !Object.hasOwn(data.look??{},"theme"))throw Error("Несовместимый формат темы.");
    const look=snapshot(data.look);
    if(Object.keys(data.look).some(k=>!Object.hasOwn(look,k) || data.look[k]!==look[k]))
      throw Error("Тема содержит неподдерживаемые параметры.");
    return {name:data.name.trim(),look};
  }
  function cleanLooks(values){
    return Array.isArray(values)?values.filter(v=>typeof v?.name==="string" && v.name.trim() && v.look).slice(0,12)
      .map(v=>({name:v.name.trim().slice(0,32),look:snapshot(v.look)})):[];
  }
  function effectiveTheme(settings,light){
    return settings.followSystem?(light?"pearl":"dynamic"):settings.theme;
  }
  function showFinder(){
    const dialog=$("#atlasFinder");
    if(dialog.open)return;
    const field=$("#queryDialog");field.value=$("#searchInput").value;
    dialog.showModal();field.focus();field.select();
  }
  function bindSearch(){
    const dialog=$("#atlasFinder");
    $("#finderShortcut").onclick=showFinder;
    dialog.querySelector("form").onsubmit=e=>{
      e.preventDefault();dialog.close();switchView("search");
      const query=$("#queryDialog").value.trim();
      $("#searchInput").value=query;clearTimeout(searchTimer);doSearch(query);
    };
    dialog.querySelector("[data-cancel]").onclick=()=>dialog.close();
    $(".nav-item[data-view=search]").addEventListener("click",e=>{
      if(uiSettings.finder!=="dialog")return;
      e.stopImmediatePropagation();showFinder();
    },true);
    document.addEventListener("keydown",event=>{
      if(event.defaultPrevented || event.isComposing || !event.ctrlKey || event.altKey || event.shiftKey ||
        (event.code!=="KeyK" && event.key.toLowerCase()!=="k") || $("dialog[open]") ||
        document.body.classList.contains("mini-mode") || !$("#fsView").classList.contains("hidden"))return;
      event.preventDefault();event.stopPropagation();
      for(const open of $$(":popover-open"))open.hidePopover();
      setPlayerPanel();
      if(uiSettings.finder==="dialog")showFinder();
      else{switchView("search");$("#searchInput").select();}
    },true);
  }
  function updateArt(){
    const cover=$("#npCover"), wash=$("#miniArtWash");
    const uri=cover?.getAttribute("src")||"app-icon.svg";
    if(wash && wash.getAttribute("src")!==uri)wash.src=uri;
  }
  function progress(){} // Mini mode now uses only the native progress line.
  function sync(){
    for(const key of Object.keys(options))document.body.dataset[key]=Focus.fixed[key];
    document.body.dataset.showBadges="true";
    Focus.apply(uiSettings.uiAccent); updateArt();
  }
  function init(){
    const h=new Date().getHours();
    $("#waveTime").textContent=h<5?"на ночь":h<12?"на утро":h<18?"на день":"на вечер";
    for(const button of $$("#sidebar button[aria-label]"))button.title=button.getAttribute("aria-label");
    $("#npCover").addEventListener("load",updateArt);
    bindSearch(); Focus.init(); sync();
  }
  return {init,sync,progress,updateArt,snapshot,cleanLooks,effectiveTheme,encodeLook,decodeLook};
})();
if(typeof module!=="undefined")module.exports=Atlas;
