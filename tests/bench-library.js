/* Reproduce: node tests/bench-library.js. Synthetic metadata, real addFiles code.
   This measures concurrent probes and whole library renders, not CPU/RAM. */
const {readFileSync}=require("node:fs");
const vm=require("node:vm");
const LocalMedia=require("../local-media.js");
const baseline=process.argv[2]||"build/jirsquad-cinematic-before-20261215/app.js";
async function probe(path){
  const source=readFileSync(path,"utf8");
  const block=source.slice(source.indexOf("const filesByUrl="),source.indexOf('$("#fileInput").addEventListener'));
  if(!block.includes("function addFiles("))throw Error("addFiles not found in "+path);
  let live=0,peak=0,opened=0,complete=0,renders=0;
  let nextUrl=1;
  class Audio{
    set src(value){
      if(!value)return;
      live++;opened++;peak=Math.max(peak,live);
      setTimeout(()=>{live--;complete++;this.duration=2;this.onloadedmetadata?.();},2);
    }
    removeAttribute(){}
    load(){}
  }
  const fixture=Array.from({length:64},(_,i)=>({name:"Sample "+i+".wav",size:32044,lastModified:12,type:"audio/wav"}));
  const vmGlobals={
    Audio,LocalMedia,setTimeout,clearTimeout,performance,URL:{createObjectURL:()=>"blob:src-"+nextUrl++,revokeObjectURL:()=>{}},
    state:{history:[],liked:[],playlists:[],localTracks:[],lists:{}},key:t=>t.source+":"+t.id,serviceLinks:()=>({}),
    persistUser:()=>{},renderUserLists:()=>renders++,rebuildWave:()=>{},switchView:()=>{},toast:()=>{},$$:()=>[],fixture
  };
  vm.runInNewContext(block+"\naddFiles(fixture)",vmGlobals);
  const start=performance.now();
  while(complete<fixture.length && performance.now()-start<5000)await new Promise(r=>setTimeout(r,10));
  if(complete!==fixture.length)throw Error("Fixture incomplete: "+complete);
  await new Promise(r=>setTimeout(r,140)); // allow the renderer's duration batch to flush
  return {files:fixture.length,opened,peakConcurrent:peak,wholeLibraryRenders:renders};
}
(async()=>{
  console.log(JSON.stringify({before:await probe(baseline),after:await probe("app.js")},null,2));
})().catch(err=>{console.error(err.message);process.exitCode=1;});
