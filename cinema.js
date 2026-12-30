/* A single artwork sampler. Read at most 576 pixels on a track change.
   Only image URLs/colors are cached; never keep pixel buffers or decoded bitmaps. */
"use strict";
const CinemaPalette=(()=>{
  const hex=rgb=>"#"+rgb.map(v=>Math.max(0,Math.min(255,Math.round(v))).toString(16).padStart(2,"0")).join("");
  function strongest(pixels){
    const bins=new Map();
    for(let i=0;i+3<pixels.length;i+=4){
      if(pixels[i+3]<160)continue;
      const r=pixels[i],g=pixels[i+1],b=pixels[i+2];
      const high=Math.max(r,g,b), low=Math.min(r,g,b);
      if(high<26 || low>235)continue;
      const key=(r>>5)*64+(g>>5)*8+(b>>5);
      let slot=bins.get(key);
      if(!slot)bins.set(key,slot=[0,0,0,0,0]);
      slot[0]+=.22+(high-low)/180;slot[1]++;slot[2]+=r;slot[3]+=g;slot[4]+=b;
    }
    let top=null;
    for(const slot of bins.values())if(!top||slot[0]>top[0])top=slot;
    return top?top.slice(2).map(v=>Math.round(v/top[1])):null;
  }
  function tones(rgb){
    if(!rgb)return null;
    const min=Math.min(...rgb), span=Math.max(...rgb)-min;
    const tone=(base,depth)=>hex(rgb.map(v=>base+depth*(v-min)/Math.max(span,56)));
    return {
      atmosphere:tone(91,113),
      theme:["По обложке",tone(12,9),tone(17,12),tone(23,16),tone(32,22),tone(55,23),
        tone(186,61),tone(161,70),tone(241,12),tone(172,23)]
    };
  }
  // A second chromatic cluster lights the opposing side of the stage.
  // Samples use the same 24×24 readback; no second image or network request.
  function sample(pixels){
    const primary=strongest(pixels);
    if(!primary)return null;
    const candidates=[];
    for(let i=0;i+3<pixels.length;i+=4){
      const [r,g,b]=[pixels[i],pixels[i+1],pixels[i+2]];
      if((r-primary[0])**2+(g-primary[1])**2+(b-primary[2])**2>10000){
        candidates.push(r,g,b,pixels[i+3]);
      }
    }
    const result=tones(primary);
    const other=strongest(candidates);
    result.edge=other?tones(other).atmosphere:hex(primary.map(v=>92+v*.32));
    return result;
  }
  function boundedCache(limit=32){
    const map=new Map();
    return {
      get(k){if(!map.has(k))return undefined;const v=map.get(k);map.delete(k);map.set(k,v);return v;},
      set(k,v){
        map.delete(k);map.set(k,v);
        if(map.size>limit)map.delete(map.keys().next().value);
      }
    };
  }
  return {strongest,tones,sample,boundedCache};
})();
if(typeof module==="object")module.exports=CinemaPalette;

const Cinema=(()=>{
  const cache=CinemaPalette.boundedCache();
  let src="",ticket=0,canvas=null;
  function paint(value){
    const body=document.body;
    body.dataset.atmosphere=uiSettings.atmosphere!==false?"on":"off";
    body.dataset.coverTone=value?"sampled":"base";
    for(const [key,color] of [["--air-main",value?.atmosphere],["--air-edge",value?.edge]]){
      if(color)body.style.setProperty(key,color);
      else body.style.removeProperty(key);
    }
  }
  function queueCover(track){
    const next=!track || uiSettings.atmosphere===false?"":coverSource(track);
    if(next===src)return;
    const revision=++ticket;
    src=next;
    if(!src || src===APP_ART){paint(null);return;}
    const stored=cache.get(src);
    if(stored!==undefined){paint(stored);return;}
    const requested=src, current=$("#npCover");
    const picture=current?.getAttribute("src")===requested?current:new Image();
    if(picture!==current){
      if(/^https:\/\//.test(requested))picture.crossOrigin="anonymous";
      picture.src=requested;
    }
    picture.decode().then(()=>{
      if(revision!==ticket)return;
      // Switching quickly never queues an expensive readback for an obsolete track.
      canvas??=document.createElement("canvas");
      canvas.width=canvas.height=24;
      const ctx=canvas.getContext("2d",{willReadFrequently:true});
      if(!ctx)return null;
      ctx.drawImage(picture,0,0,24,24);
      return CinemaPalette.sample(ctx.getImageData(0,0,24,24).data);
    }).catch(()=>null).then(value=>{
      if(revision!==ticket)return;
      cache.set(requested,value??null);paint(value);
    });
  }
  function continueFrom(){
    const row=$("#continueTrack");
    const track=state.current || state.history.find(t=>fullSource(t)||autoMatch(t)||
      (t.uri && spotifyToken() && (!t.publicLink || !uiSettings.autoFull)));
    row.hidden=!track;
    if(!track)return;
    const offset=state.current?(!window.MobileAudio&&Listening.resume()?.offset):LocalPlayback.offset(LS.get("nw_resume",null),track);
    row.title=track.title+" · "+track.artist;
    $("#continueLabel").textContent=state.current&&state.playing?"Сейчас играет":offset?"Продолжить с "+fmt(offset):"Продолжить";
    $("#continueTitle").textContent=track.title;
    setCover($("#continueCover"),track);
    row.onclick=()=>state.current?(state.playing?openFs():togglePlay()):playFromList([track],0,offset?{offset}:null);
  }
  function preferences(){
    Object.assign(document.body.dataset,{density:"standard",size:"regular",motion:"on",atmosphere:"on"});
  }
  function init(){
    for(const a of $$(".settings-nav a"))a.onclick=e=>{
      e.preventDefault();
      const target=$(a.hash);
      if(target.tagName==="DETAILS")target.open=true;
      target.scrollIntoView({block:"start",behavior:motionLimited()?"instant":"smooth"});
    };
    const layout=$("#mixLayout");
    function setLayout(cards){
      $("#view-home").classList.toggle("show-sleeves",cards);
      const label=cards?"Показать списком":"Показать обложки";
      layout.title=label;layout.setAttribute("aria-label",label);layout.setAttribute("aria-pressed",cards);
    }
    setLayout(!!uiSettings.waveCards);
    layout.onclick=()=>{
      setLayout(!$("#view-home").classList.contains("show-sleeves"));
    };
    $("#shelf").addEventListener("toggle",e=>{
      if(e.newState==="open")$("#shelf .active")?.scrollIntoView({block:"nearest"});
    });
    for(const button of $$("[data-home-view]"))button.onclick=()=>switchView(button.dataset.homeView);
  }
  return {init,queueCover,preferences,continueFrom};
})();
