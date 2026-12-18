"use strict";
// Shared by the real player and the OfflineAudioContext signal checks.
const AudioEffects=(()=>{
  function settings(value={}) {
    const level=(key,fallback)=>Number.isFinite(value?.[key]) ? Math.min(100,Math.max(0,Math.round(value[key]))) : fallback;
    return {reverb:value?.reverb===true,mode8d:value?.mode8d===true,
      reverbMix:level("reverbMix",48),depth8d:level("depth8d",78)};
  }
  function impulse(ctx){
    const rate=ctx.sampleRate, size=Math.ceil(rate*2.35);
    const ir=ctx.createBuffer(2,size,rate);
    for(let side=0;side<2;side++){
      const channel=ir.getChannelData(side);
      let seed=48031+side*782, energy=0;
      // Build a diffuse tail after a short pre-delay. Explicit unit energy
      // avoids browser-dependent IR auto-normalisation overpowering the mix.
      for(let i=Math.round(rate*.031);i<size;i++){
        seed=(Math.imul(seed,1664525)+1013904223)>>>0;
        const t=i/rate-.031;
        const v=(seed/2147483648-1)*Math.exp(-2.95*t)*Math.min(1,t/.045);
        energy+=v*v;channel[i]=v;
      }
      const gain=.84/Math.sqrt(energy||1);
      for(let i=0;i<size;i++)channel[i]*=gain;
      for(const [ms,level] of [[22,.29],[41,-.25],[69,.22],[96,.18],[127,-.12]]){
        channel[Math.round(rate*(ms+side*3.1)/1000)]+=level;
      }
    }
    return ir;
  }
  function headroom(requested,bands,enabled=true){
    const preamp=typeof requested==="number"&&Number.isFinite(requested)?Math.max(-18,Math.min(6,requested)):0;
    const boost=bands.reduce((sum,n)=>sum+(Number.isFinite(n)?Math.max(0,Math.min(12,n)):0),0);
    // Upper-bound the sum of peak boosts instead of driving the output into clipping.
    const attenuation=enabled && preamp+boost>0 ? preamp+boost+1 : 0;
    return {gain:10**((preamp-attenuation)/20),attenuation};
  }
  function attach(ctx,input,destination){
    const dry=ctx.createGain(),bus=ctx.createGain();
    input.connect(dry);dry.connect(bus);bus.connect(destination);
    let roomPath=null,spinPath=null,initial=true;
    function roomEffect(){
      const send=ctx.createGain(), wet=ctx.createGain(), room=ctx.createConvolver();
      const high=ctx.createBiquadFilter(),low=ctx.createBiquadFilter();
      send.gain.value=0;wet.gain.value=0;
      high.type="highpass";high.frequency.value=105;high.Q.value=.5;
      low.type="lowpass";low.frequency.value=6800;low.Q.value=.6;
      room.normalize=false;room.buffer=impulse(ctx);
      input.connect(send);send.connect(high);high.connect(room);room.connect(low);low.connect(wet);wet.connect(bus);
      return {send,wet};
    }
    function spinEffect(){
      const panner=ctx.createStereoPanner(),osc=ctx.createOscillator(),depth=ctx.createGain();
      depth.gain.value=0;
      osc.frequency.value=.12;osc.type="sine";
      osc.connect(depth);depth.connect(panner.pan);osc.start();
      bus.disconnect(destination);bus.connect(panner);panner.connect(destination);
      return {depth};
    }
    function set(value){
      const params=settings(value),mix=params.reverb?params.reverbMix/100:0;
      const rotation=params.mode8d?params.depth8d/100:0;
      const now=ctx.currentTime;
      const move=(param,to)=>{
        if(initial){param.value=to;return;}
        param.cancelScheduledValues(now);param.setTargetAtTime(to,now,.022);
      };
      if(mix && !roomPath)roomPath=roomEffect();
      if(rotation && !spinPath)spinPath=spinEffect();
      move(dry.gain,1-.6*mix);
      if(roomPath){
        move(roomPath.send.gain,mix>0?1:0);
        move(roomPath.wet.gain,.94*Math.sin(mix*Math.PI/2));
      }
      if(spinPath)move(spinPath.depth.gain,rotation);
      initial=false;
    }
    return {set};
  }
  return {settings,attach,headroom};
})();

if(typeof module==="object")module.exports=AudioEffects;
