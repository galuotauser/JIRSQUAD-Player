"use strict";
// Keep the user's choice intact. Derive accessible display colours from the two saved swatches.
const CustomPalette=(()=>{
  const valid=(value,fallback)=>typeof value==="string" && /^#[0-9a-f]{6}$/i.test(value)?value.toLowerCase():fallback;
  const rgb=color=>color.slice(1).match(/../g).map(c=>parseInt(c,16));
  const mix=(a,b,t)=>{
    const end=rgb(b);
    return "#"+rgb(a).map((v,i)=>Math.round(v+(end[i]-v)*t).toString(16).padStart(2,"0")).join("");
  };
  function luminance(color){
    const [r,g,b]=rgb(color).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
    return .2126*r+.7152*g+.0722*b;
  }
  function contrast(a,b){
    const x=luminance(a)+.05,y=luminance(b)+.05;
    return Math.max(x,y)/Math.min(x,y);
  }
  const light=color=>luminance(color)>.179;
  function derive(settings={}){
    const base=valid(settings?.customBase,"#101012"),accent=valid(settings?.customAccent,"#ff8652");
    const day=light(base),ink=day?"#000000":"#ffffff",paper=day?"#ffffff":"#000000";
    // Bring mid-tones into range so text also works on raised surfaces.
    const bg=luminance(base)>.065 && luminance(base)<.58?mix(base,paper,.48):base;
    const surface=t=>mix(bg,ink,t);
    const layers=[bg,surface(.022),surface(.046),surface(.085)];
    const readable=start=>{
      for(let i=0;i<100;i+=2){
        const color=mix(start,ink,i/100);
        if(layers.every(layer=>contrast(color,layer)>=4.5))return color;
      }
      return ink;
    };
    return ["Своя",...layers,surface(.205),readable(accent),readable(mix(accent,ink,.25)),ink,readable(surface(.6))];
  }
  return {derive,contrast,light,valid};
})();
if(typeof module==="object")module.exports=CustomPalette;
