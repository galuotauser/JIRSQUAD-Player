"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {Wave}=require("../wave.js");

const song=(source,artist,title,genre="")=>({source,artist,title,genre,duration:210,id:[source,artist,title].join(":")});
const seed=song("apple","Контур","Полюс","Ambient");
const sc=song("soundcloud","Архив","Контур — Полюс (Official Audio)");
const remix=song("soundcloud","Контур","Полюс (Moon Remix)");
const other=song("youtubeMusic","Контур","Лёд");
const spotify=song("spotify","Контур","Север");

test("общий поиск ранжирует источники независимо от скорости ответа и сохраняет ремиксы",()=>{
  const rows=[sc,remix,seed,other,spotify];
  for(const order of [rows,[other,spotify,seed,sc,remix]]){
    const result=Wave.search(order,"Контур");
    assert.deepEqual(result.map(t=>t.source),["spotify","apple","youtubeMusic","soundcloud"]);
    assert.equal(result.at(-1),remix);
  }
  assert.equal(Wave.search([seed,sc],"Полюс",t=>t===sc)[0],sc);
  assert.equal(Wave.search([other,remix],"Полюс Moon Remix")[0],remix);
  assert.equal(Wave.search([seed,{...seed,local:true,source:"local"}],"Полюс")[0].local,true);
});

test("радио исключает одноимённые треки, копии, превью и посторонние записи",()=>{
  const peer=song("soundcloud","Туман","Москва");
  const different=song("youtube","Закат","Линии","Ambient");
  const unrelated=song("apple","Закат","Полюс любви","Rock");
  const sameTitle=song("youtube","Море","ПОЛЮС (Official Music Video)");
  const direct={related:true,tracks:[peer,seed,sc,sameTitle,{...peer,title:"Полюс - Live"},
    {...peer,title:"Teaser"},song("apple","Туман","Москва")]};
  const result=Wave.radio(seed,[direct],[[other,unrelated,different,spotify,sc]],t=>t!==spotify);
  assert.deepEqual(result.map(t=>t.title),["Москва","Лёд","Линии"]);
  assert.equal(result[0].source,"apple");
  assert.deepEqual(Wave.radio(seed,[],[[unrelated,sc]],()=>true),[]);
  assert.equal(Wave.radio(seed,[direct],[[other]],()=>true,new Set([Wave.recordingKey(peer)]))[0],other);
});

test("волна меняет источник дубля, сохраняя релевантность и исключая знакомые записи",()=>{
  const profile={history:[seed],liked:[],listens:{},playlists:[],likedArtists:[]};
  const similar=song("soundcloud","Контур","Лёд");
  const groups=[{seed,tracks:[sc,similar,remix],related:true},{seed,tracks:[other,spotify]}];
  for(const order of [groups,[...groups].reverse()]){
    const found=Wave.discover(order,profile,[],null,new Set(),new Set(),0);
    assert.deepEqual(found.map(t=>t.source).sort(),["soundcloud","spotify","youtubeMusic"]);
    assert.ok(found.every(t=>t.title!=="Полюс"));
    assert.equal(found.find(t=>t.title==="Лёд").source,"youtubeMusic");
  }
  assert.equal(Wave.choose({pools:[[sc,seed]]})[0].source,"apple");
  assert.equal(Wave.seeds({...profile,history:[spotify]},0,new Set())[0],spotify);
});

test("большая выдача одного сервиса не вытесняет остальные, единственный источник заполняет волну",()=>{
  const history=Array.from({length:4},(_,i)=>song("apple","Группа "+i,"Запись","Jazz"));
  const groups=history.flatMap((seed,i)=>["soundcloud","apple","spotify","youtube"].map(source=>{
    const related=source==="soundcloud";
    return {seed,related,tracks:Array.from({length:related?40:10},(_,k)=>
      song(source,related?"Артист "+i+" "+k:seed.artist,source+" "+k,related?"Jazz":""))};
  }));
  const pick=g=>Wave.discover(g,{history,liked:[],playlists:[],listens:{}},[],null,new Set(),new Set(),3);
  const result=pick(groups);
  assert.equal(result.length,18);
  assert.equal(new Set(result.map(t=>t.source)).size,4);
  assert.equal(pick(groups.filter(g=>g.related)).length,18);
});
