/* Local-only workflows. Playlist paths are identifiers, never file or network requests. */
"use strict";
const LocalMedia=(()=>{
  function scanPlaylist(text){
    const paths=[];
    for(const row of String(text).replace(/^\uFEFF/,"").split(/\r?\n/)){
      const line=row.trim();
      if(line && !line.startsWith("#"))paths.push(line);
    }
    if(/^\[playlist\]$/i.test(paths[0]||"")){
      const ordered=new Map();
      for(const row of paths){
        const m=row.match(/^file(\d{1,6})\s*=\s*(.+)$/i);
        if(m && +m[1]>0 && !ordered.has(+m[1]))ordered.set(+m[1],m[2].trim());
      }
      return [...ordered].sort((a,b)=>a[0]-b[0]).map(pair=>pair[1]);
    }
    return paths;
  }
  const normalized=s=>String(s||"").replace(/\\/g,"/").normalize("NFC").toLowerCase();
  const leaf=s=>s.split("/").pop();
  function* matching(text,files){
    const names=new Map(), relative=new Map(), inside=new Map(), tracks=[], seen=new Set();
    function index(map,key,value){
      if(!key)return;
      map.set(key,map.has(key)?null:value);
    }
    for(const {track,name,path} of files){
      index(names,normalized(name),track);
      const full=normalized(path);
      index(relative,full,track);
      const child=full.slice(full.indexOf("/")+1);
      if(child.includes("/"))index(inside,child,track);
    }
    let missing=0,duplicates=0,remote=0;
    const paths=scanPlaylist(text);
    let done=0;
    for(const raw of paths){
      if(done%300===0)yield {done,total:paths.length};
      done++;
      const line=normalized(raw.replace(/^"|"$/g,""));
      // Imported playlists never execute or resolve a URL, including smb paths.
      if(/^(?:[a-z][a-z\d+.-]+:|\/\/)/i.test(line)){remote++;continue;}
      const path=line.replace(/^(?:\.\/)+/,"");
      let track=relative.get(path);
      if(track===undefined && /^(?:[a-z]:)?\//.test(path)){
        let suffix=path;
        for(let i=0;i<32 && suffix.includes("/") && track===undefined;i++){
          suffix=suffix.slice(suffix.indexOf("/")+1);
          if(suffix.includes("/"))track=relative.get(suffix);
        }
      }
      if(track===undefined)track=inside.get(path);
      if(track===undefined)track=names.get(leaf(path));
      if(!track){missing++;continue;}
      if(seen.has(track.id)){duplicates++;continue;}
      seen.add(track.id);tracks.push(track);
    }
    return {tracks,missing,duplicates,remote};
  }
  function matchPlaylist(text,files){
    const steps=matching(text,files);
    let result=steps.next();
    while(!result.done)result=steps.next();
    return result.value;
  }
  async function matchAsync(text,files,signal,onProgress){
    const steps=matching(text,files);
    for(;;){
      if(signal.aborted)return null;
      const result=steps.next();
      if(result.done)return result.value;
      onProgress(result.value);
      await new Promise(resolve=>setTimeout(resolve,0));
    }
  }
  function queue(worker,width=2){
    let active=0, peak=0, pending=[], index=0;
    function pump(){
      while(active<width && index<pending.length){
        const {work,resolve,reject}=pending[index++];
        active++;peak=Math.max(active,peak);
        Promise.resolve().then(()=>worker(work)).then(resolve,reject).finally(()=>{active--;pump();});
      }
      if(index===pending.length){pending=[];index=0;}
    }
    return {add(work){return new Promise((resolve,reject)=>{pending.push({work,resolve,reject});pump();});},
      stats(){return {active,peak,waiting:pending.length-index};}};
  }
  // Probe the RIFF format rather than trusting a file extension or MIME type.
  // Never run this path for a service stream. Compressed, RIFX and extensible
  // WAV data are intentionally left to normal playback.
  async function waveHeader(blob){
    if(!blob || blob.size<44)return null;
    const view=new DataView(await blob.slice(0,Math.min(blob.size,65536)).arrayBuffer());
    const ascii=i=>String.fromCharCode(view.getUint8(i),view.getUint8(i+1),view.getUint8(i+2),view.getUint8(i+3));
    if(ascii(0)!=="RIFF" || ascii(8)!=="WAVE")return null;
    const limit=view.getUint32(4,true)+8;
    if(limit>blob.size || limit<44)return null;
    let format=null,offset=12;
    while(offset+8<=view.byteLength && offset+8<=limit){
      const key=ascii(offset),size=view.getUint32(offset+4,true),at=offset+8;
      if(at+size>limit)return null;
      if(key==="fmt " && size>=16 && at+16<=view.byteLength){
        if(format)return null;
        const codec=view.getUint16(at,true),channels=view.getUint16(at+2,true),rate=view.getUint32(at+4,true);
        const byteRate=view.getUint32(at+8,true),align=view.getUint16(at+12,true),depth=view.getUint16(at+14,true);
        if(codec!==1 || ![8,16,24,32].includes(depth) || channels<1 || channels>2 || rate<8000 || rate>96000 ||
           align!==channels*(depth/8) || byteRate!==rate*align)return null;
        format={codec,channels,rate,align,byteRate,depth};
      }else if(key==="data"){
        if(!format || !size || size%format.align!==0)return null;
        return {...format,at,size,frames:size/format.align,seconds:size/format.byteRate};
      }
      offset=at+size+(size&1);
    }
    return null;
  }
  async function pcm16(blob){
    const value=await waveHeader(blob);
    return value?.depth===16?value:null;
  }
  function sameWave(a,b){
    return !!(a&&b&&a.codec===b.codec&&a.rate===b.rate&&a.channels===b.channels&&a.depth===b.depth);
  }
  function riffHeader(format,size){
    const header=new ArrayBuffer(44),view=new DataView(header);
    const word=(at,s)=>{for(let i=0;i<4;i++)view.setUint8(at+i,s.charCodeAt(i));};
    word(0,"RIFF");view.setUint32(4,size+36+(size&1),true);word(8,"WAVE");word(12,"fmt ");
    view.setUint32(16,16,true);view.setUint16(20,format.codec||1,true);view.setUint16(22,format.channels,true);
    view.setUint32(24,format.rate,true);view.setUint32(28,format.byteRate,true);
    view.setUint16(32,format.align,true);view.setUint16(34,format.depth||16,true);word(36,"data");view.setUint32(40,size,true);
    return header;
  }
  async function blendBoundary(a,b,frames,signal){
    if(signal?.aborted)return null;
    const {align,depth,channels}=a.format,sampleBytes=depth/8,nbytes=frames*align;
    const [left,right]=await Promise.all([
      a.file.slice(a.format.at+a.format.size-nbytes,a.format.at+a.format.size).arrayBuffer(),
      b.file.slice(b.format.at,b.format.at+nbytes).arrayBuffer()
    ]);
    if(signal?.aborted || left.byteLength!==nbytes || right.byteLength!==nbytes)return null;
    const L=new DataView(left),R=new DataView(right),out=new ArrayBuffer(nbytes),W=new DataView(out);
    function sample(v,o){
      if(depth===8)return v.getUint8(o)-128;
      if(depth===16)return v.getInt16(o,true);
      if(depth===24)return (v.getInt8(o+2)<<16)|(v.getUint8(o+1)<<8)|v.getUint8(o);
      return v.getInt32(o,true);
    }
    function write(o,x){
      if(depth===8){W.setUint8(o,x+128);return;}
      if(depth===16){W.setInt16(o,x,true);return;}
      if(depth===24){W.setUint8(o,x);W.setUint8(o+1,x>>8);W.setUint8(o+2,x>>16);return;}
      W.setInt32(o,x,true);
    }
    // Raised cosine, complementary gains. Coherent peaks cannot sum above full scale.
    const delta=Math.PI/Math.max(1,frames-1), stepCos=Math.cos(delta),stepSin=Math.sin(delta);
    let co=1,si=0;
    for(let i=0;i<frames;i++){
      const weight=i===frames-1?1:Math.max(0,Math.min(1,(1-co)*.5));
      for(let channel=0;channel<channels;channel++){
        const at=i*align+channel*sampleBytes;
        write(at,Math.round((1-weight)*sample(L,at)+weight*sample(R,at)));
      }
      const nextCo=co*stepCos-si*stepSin;
      si=si*stepCos+co*stepSin;co=nextCo;
    }
    return new Blob([out]);
  }
  async function continuous(entries,options={}){
    const bytes=options.bytes||512*1024*1024, deadline=options.deadline??Infinity,signal=options.signal;
    const crossfade=Number.isFinite(options.crossfade)?Math.max(0,Math.min(10,options.crossfade)):0;
    const mixBudget=24*1024*1024;
    let total=0,mixed=0,reference=null;
    const segments=[],parts=[],prepared=[],overlaps=[];
    for(const entry of entries.slice(0,64)){
      if(signal?.aborted)return null;
      if(performance.now()>deadline)break;
      const format=await waveHeader(entry.file);
      if(!format || (reference&&!sameWave(reference,format)) || total+format.size>bytes)break;
      reference??=format;
      const before=prepared.at(-1), step=before&&crossfade ? Math.min(
        Math.round(crossfade*reference.rate), Math.floor(before.format.frames/2), Math.floor(format.frames/2)
      ):0;
      if(before&&crossfade&&(step<2 || mixed+step*reference.align>mixBudget))break;
      total+=format.size;
      if(before){mixed+=step*reference.align;overlaps.push(step);}
      prepared.push({...entry,format});
    }
    if(prepared.length<2 || signal?.aborted)return null;
    let written=0,lastOverlap=0;
    for(let i=0;i<prepared.length;i++){
      if(signal?.aborted || performance.now()>deadline)return null;
      const item=prepared[i], f=item.format,nextOverlap=overlaps[i]||0;
      const startFrame=written-lastOverlap;
      segments.push({track:item.track,start:startFrame/f.rate,end:(startFrame+f.frames)/f.rate,
        cue:(startFrame+lastOverlap/2)/f.rate});
      parts.push(item.file.slice(f.at+lastOverlap*f.align,f.at+(f.frames-nextOverlap)*f.align));
      written+=f.frames-lastOverlap-nextOverlap;
      if(nextOverlap){
        const mix=await blendBoundary(item,prepared[i+1],nextOverlap,signal);
        if(!mix)return null;
        parts.push(mix);written+=nextOverlap;
      }
      lastOverlap=nextOverlap;
    }
    if(signal?.aborted)return null;
    const size=written*reference.align;
    if(size&1)parts.push(new Uint8Array(1));
    return {blob:new Blob([riffHeader(reference,size),...parts],{type:"audio/wav"}),segments,
      crossfade,overlapSeconds:overlaps.map(n=>n/reference.rate)};
  }
  return {scanPlaylist,matchPlaylist,matchAsync,queue,waveHeader,pcm16,riffHeader,sameWave,continuous};
})();
if(typeof module==="object")module.exports=LocalMedia;
