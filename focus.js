"use strict";
// The 4.2 color mode is independent of dormant legacy themes and layouts.
const Focus=(()=>{
  const DEFAULT="#ff995e";
  const fixed=Object.freeze({
    theme:"amoled",font:"onest",amoled:true,followSystem:false,atmosphere:true,
    density:"standard",size:"regular",motion:"on",progress:"line",navigation:"floating",
    weight:"normal",leading:"normal",spacing:"normal",elementSize:"normal",wallSource:"solid",
    wallFit:"cover",wallBlur:"none",transparency:"opaque",navStyle:"standard",emphasis:"line",
    finder:"inline",corners:typeof window!=="undefined" && window.MobileAudio?"small":"round",captions:"icons",homeOrder:"mix",recentRows:"normal",
    heroStyle:"horizon",deck:"dynamic",playerStyle:"classic",artShape:"cover",showBadges:true,
    miniStyle:"full",miniAnchor:"auto",miniBackdrop:"theme",miniMeter:"line",miniArt:"cover",miniShell:"flat",
    winZoom:"100",maxZoom:"auto",waveCards:true
  });
  const clean=value=>typeof value==="string" && /^#[\da-f]{6}$/i.test(value)?value.toLowerCase():DEFAULT;
  function settings(saved){
    const prefs={...saved,...fixed,uiAccent:clean(saved?.uiAccent)};
    if(typeof window!=="undefined" && window.MobileAudio)prefs.game=false;
    // Missing preference means dark. Don't write a key before the user chooses.
    if(Object.hasOwn(prefs,"colorMode"))prefs.colorMode=mode(prefs.colorMode);
    return prefs;
  }
  function persistable(settings,old){
    const data={...old};
    for(const [key,value] of Object.entries(settings)){
      if(!Object.hasOwn(fixed,key))data[key]=value;
    }
    data.uiAccent=clean(settings.uiAccent);
    return data;
  }
  // HSL hue selects a distinct art direction, not a row of near-identical shades.
  function scene(hex){
    const [r,g,b]=clean(hex).slice(1).match(/../g).map(pair=>parseInt(pair,16));
    const max=Math.max(r,g,b),delta=max-Math.min(r,g,b);
    if(!delta||delta/max<.09)return "silver";
    const h=(360+60*(max===r?(g-b)/delta:max===g?2+(b-r)/delta:4+(r-g)/delta))%360;
    return h<14||h>=344?"crimson":h<43?"amber":h<77?"gold":h<146?"leaf":h<174?"jade":
      h<201?"cyan":h<252?"indigo":h<298?"violet":"rose";
  }
  const sources={
    spotify:["spotify","Spotify"],soundcloud:["soundcloud","SoundCloud"],vk:["vk","VK Музыка"],
    youtubeMusic:["youtubemusic","YouTube Music"],youtubemusic:["youtubemusic","YouTube Music"],
    youtube:["youtube","YouTube"],apple:["applemusic","Apple Music"],audius:["audius","Audius"],
    yandex:["yandexmusic","Яндекс Музыка"],deezer:["deezer","Deezer"]
  };
  function badge(key){
    const data=Object.hasOwn(sources,key)?sources[key]:null;
    const label=data?.[1]||(key==="local"?"На устройстве":key==="demo"?"SoundHelix":"Аудиозапись");
    const art={deezer:"deezer.png",yandexmusic:"yandexmusic.svg",audius:"audius.svg"}[data?.[0]];
    const symbol=art?'<img class="brand-mark-art" src="brands/'+art+'" alt="" width="17" height="17">':data?'<span class="brand-mark" style="--symbol:url(&quot;brands/'+data[0]+'.svg&quot;)"></span>':
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 18V6L21 3V15"/><ellipse cx="6" cy="18" rx="3" ry="2.5"/><ellipse cx="18" cy="15" rx="3" ry="2.5"/></svg>';
    return '<span class="source-badge brand-badge" title="'+label+'" role="img" aria-label="'+label+'">'+symbol+'</span>';
  }
  const luminosity=rgb=>{
    const [r,g,b]=rgb.map(channel=>{
      const c=channel/255;
      return c<=.04045?c/12.92:((c+.055)/1.055)**2.4;
    });
    return .2126*r+.7152*g+.0722*b;
  };
  const channels=color=>clean(color).slice(1).match(/../g).map(h=>parseInt(h,16));
  const mode=value=>value==="light"?"light":"dark";
  const bases={
    dark:["Графит","#101114","#121316","#1c1e22","#282b30","#393b40","#fff","#fff","#f6f5f2","#b0b2bb"],
    light:["Бумага","#f3f2ef","#f0efec","#fcfbf8","#e5e4e0","#cdccc7","#111","#111","#18191c","#53565e"]
  };
  // Keep the exact swatch on buttons. For smaller foreground marks derive
  // a tint/shade with AA contrast on the darkest/lightest raised surface too.
  function surfaces(hex,scheme){
    const tones=[...bases[mode(scheme)]],rgb=channels(hex);
    // Tint the neutral surfaces without letting bright swatches wash out text.
    const light=mode(scheme)==="light";
    const anchor=light?Math.max(...rgb):Math.min(...rgb);
    const weights=light?[.105,.13,.065,.15,.19]:[.095,.12,.135,.16,.21];
    weights.forEach((weight,i)=>{
      const base=channels(tones[i+1]);
      tones[i+1]="#"+base.map((c,j)=>Math.round(c+(rgb[j]-anchor)*weight).toString(16).padStart(2,"0")).join("");
    });
    return tones;
  }
  function controlColor(hex,scheme="dark",tones=surfaces(hex,scheme)){
    const light=mode(scheme)==="light",rgb=channels(hex);
    const bg=luminosity(channels(tones[4]))+.05;
    for(let i=0;i<=40;i++){
      const tone=rgb.map(c=>Math.round(c+((light?0:255)-c)*i/40));
      const ratio=(luminosity(tone)+.05)/bg;
      if((light?1/ratio:ratio)>=4.5)return "#"+tone.map(c=>c.toString(16).padStart(2,"0")).join("");
    }
    return light?"#000000":"#ffffff";
  }
  function palette(accent,scheme){
    const tones=surfaces(accent,scheme);
    tones[6]=clean(accent);tones[7]=controlColor(accent,scheme,tones);
    return tones;
  }
  const photos={amber:"amber",crimson:"amber",gold:"gold",leaf:"jade",jade:"jade",
    cyan:"blue",indigo:"blue",violet:"violet",rose:"rose",silver:"silver"};
  let requested="";
  async function showPhoto(scene){
    const layer=document.querySelector(".wave-photos"),name=photos[scene];
    if(!layer || requested===name)return;
    requested=name;
    const image=new Image();
    image.alt="";image.src="waves/"+name+".png";
    try{await image.decode()}catch{if(name===requested)requested="";return}
    if(name!==requested || layer.lastElementChild?.dataset.photo===name)return;
    image.dataset.photo=name;
    const previous=layer.lastElementChild;
    layer.replaceChildren(...(previous?[previous]:[]),image);
    if(!previous || motionLimited()){previous?.remove();return}
    const fade=image.animate([{opacity:0},{opacity:1}],{duration:380,easing:"ease-out"});
    fade.onfinish=()=>previous.remove();
  }
  function apply(value,safeColor){
    const color=clean(value),body=document.body,scheme=mode(body.dataset.scheme);
    const art=scene(color);
    if(body.dataset.scene!==art)body.dataset.scene=art;
    showPhoto(art);
    body.style.setProperty("--picked-accent",color);
    const safe=safeColor || controlColor(color,scheme);
    body.style.setProperty("--control-accent",safe);
    body.style.setProperty("--accent-label",safe);
    body.style.setProperty("--scene-label",scheme==="dark"?safe:controlColor(color));
    body.style.setProperty("--accent-ink",luminosity(channels(color))>.18?"#000":"#fff");
    for(const button of document.querySelectorAll("[data-color-mode]")){
      const selected=String(button.dataset.colorMode===scheme);
      if(button.getAttribute("aria-pressed")!==selected)button.setAttribute("aria-pressed",selected);
    }
    for(const input of document.querySelectorAll("[data-accent-picker]")){
      if(input.value!==color)input.value=color;
      const out=input.parentElement.querySelector("output");
      if(out && out.value!==color.toUpperCase())out.value=color.toUpperCase();
    }
  }
  function init(){
    let frame=0,dirty=false;
    document.getElementById("lookDock").addEventListener("toggle",e=>{
      if(e.newState!=="open")commit();
    });
    function preview(){
      frame=0;
      Studio.appearance(true);
    }
    function commit(){
      if(!dirty)return;
      cancelAnimationFrame(frame);frame=0;dirty=false;
      Studio.appearance();
      document.body.classList.remove("picking-accent");
      persistUi();
    }
    window.addEventListener("pagehide",commit);
    for(const button of document.querySelectorAll("[data-color-mode]")){
      button.onclick=()=>{
        const next=mode(button.dataset.colorMode);
        if(next===uiSettings.colorMode)return;
        uiSettings.colorMode=next;
        if(dirty)return commit();
        Studio.appearance();persistUi();
      };
    }
    for(const input of document.querySelectorAll("[data-accent-picker]")){
      input.addEventListener("input",()=>{
        uiSettings.uiAccent=clean(input.value);
        if(!dirty)document.body.classList.add("picking-accent");
        dirty=true;
        if(!frame)frame=requestAnimationFrame(preview);
      });
      input.addEventListener("change",commit);
      input.addEventListener("blur",commit);
    }
    apply(uiSettings.uiAccent);
  }
  return {settings,persistable,mode,palette,controlColor,scene,photos,badge,apply,init,fixed};
})();
if(typeof module!=="undefined")module.exports=Focus;

