"use strict";
// Search an existing collection several times as a user would while typing.
// Run from the project root with the pre-change module as the first argument.
const assert=require("node:assert/strict");
const path=require("node:path");
const before=require(path.resolve(process.argv[2]||"build/before-cinema34/music-index.js"));
const after=require("../music-index.js");
const tracks=Array.from({length:10000},(_,i)=>({id:i,source:"local",
  artist:"Исполнитель "+(i%92),title:"Песня "+i,album:"Альбом "+(i%20)}));
const terms=["исп","исп 12","исп 12 альбом","исп 12 альбом 4","песня 11","песня 118","песня 1180","песня 1180 альбом"];
function measure(api){
  const start=performance.now();
  const matches=terms.map(q=>api.select(tracks,"all",q).map(t=>t.id));
  return {ms:performance.now()-start,matches};
}
const samples={before:[],after:[]};
for(let i=0;i<8;i++){
  const first=i%2?"before":"after",second=i%2?"after":"before",api={before,after};
  const a=measure(api[first]),b=measure(api[second]);
  assert.deepEqual(a.matches,b.matches);
  if(i){samples[first].push(a.ms);samples[second].push(b.ms);}
}
for(const [version,list] of Object.entries(samples)){
  const ms=list.slice().sort((a,b)=>a-b)[3];
  console.log(JSON.stringify({version,records:tracks.length,queries:terms.length,median_ms:+ms.toFixed(2),samples:list.map(t=>+t.toFixed(2))}));
}
