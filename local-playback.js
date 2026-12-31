"use strict";
// One bookmark for the latest user-opened file. Never persist URLs, paths or sound data here.
const LocalPlayback=(()=>{
  function bookmark(track,cur,dur){
    if(!track?.local || !Number.isFinite(cur) || !Number.isFinite(dur) || cur<5 || cur>=dur-3)return null;
    return {id:track.id,offset:Math.floor(cur)};
  }
  function offset(mark,track){
    return track?.local && mark?.id===track.id && Number.isSafeInteger(mark?.offset) && mark.offset>=5 &&
      (!track.duration || mark.offset<track.duration-3)?mark.offset:0;
  }
  let last="";
  function save(force=false){
    if(state.sdkActive || !state.current?.local || !audio.currentSrc || audio.readyState<1 ||
      activeSequence!==playSequence || !state.history.some(t=>t.id===state.current.id))return;
    const {cur,dur}=getProgress(),mark=bookmark(state.current,cur,dur);
    const stamp=state.current.id+":"+Math.floor((mark?.offset||0)/5);
    if(!force && stamp===last)return;
    last=stamp;
    LS.set("nw_resume",mark);
  }
  // The graph owns audio output once a MediaElementAudioSourceNode is attached.
  // Never request microphone permission to obtain additional device names.
  let context=null,active="",serial=0;
  function init(){
    const select=$("#outputDevice"),status=$("#outputStatus"),scan=$("#outputScan");
    const devices=navigator.mediaDevices;
    const capable=typeof window.AudioContext?.prototype.setSinkId==="function" && !!devices?.enumerateDevices;
    if(!capable){
      select.disabled=scan.disabled=true;
      status.textContent="Выход задаётся в параметрах звука Windows.";
      return;
    }
    async function refresh(){
      const revision=++serial;
      try{
        const all=await devices.enumerateDevices();
        if(revision!==serial)return;
        const outputs=all.filter(d=>d.kind==="audiooutput" && d.deviceId && d.deviceId!=="default");
        const options=outputs.map((d,i)=>new Option(d.label||"Аудиовыход "+(i+1),d.deviceId));
        select.replaceChildren(new Option("По умолчанию в Windows",""),...options);
        if(active && !outputs.some(d=>d.deviceId===active))await route("");
        select.value=active;
        status.textContent=outputs.length?"Для звука в MACLOURIER. Устройства Spotify настраиваются отдельно.":
          "WebView2 предоставляет только системный выход. Сменить его можно в Windows.";
      }catch{status.textContent="Не удалось обновить список выходов. Проверьте параметры звука Windows.";}
    }
    scan.onclick=refresh;
    select.onchange=async()=>{
      select.disabled=scan.disabled=true;
      try{
        ensureEqGraph();
        await pending;
        await route(select.value);
        status.textContent="Выход переключён.";
      }catch{status.textContent="Это устройство недоступно. Проверьте параметры звука Windows.";}
      finally{select.value=active;select.disabled=scan.disabled=false;}
    };
    // WebView2 starts media services as soon as devicechange is observed.
    // Subscribe only while choosing an output or using a non-default route.
    const setup=$("#outputSetup");
    const observe=()=>{
      if(setup.open || active)devices.addEventListener("devicechange",refresh);
      else devices.removeEventListener("devicechange",refresh);
    };
    observeOutput=observe;
    setup.addEventListener("toggle",()=>{
      observe();
      if(setup.open)refresh();
    });
  }
  let observeOutput=()=>{};
  async function route(id){
    if(!context || typeof context.setSinkId!=="function")throw Error();
    await context.setSinkId(id);
    active=id;observeOutput();uiSettings.outputDevice=id;persistUi();
  }
  let pending=Promise.resolve();
  function attach(ctx){
    if(context===ctx)return pending;
    context=ctx;
    const device=uiSettings.outputDevice;
    if(typeof ctx?.setSinkId==="function" && typeof device==="string" && device){
      pending=route(device).catch(()=>{
        uiSettings.outputDevice="";persistUi();
        $("#outputStatus").textContent="Сохранённый выход недоступен. Используется системный.";
      });
    }
    return pending;
  }
  return {bookmark,offset,save,attach,init};
})();
if(typeof module==="object")module.exports=LocalPlayback;
