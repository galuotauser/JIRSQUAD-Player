const {test}=require("node:test");
const assert=require("node:assert/strict");
const {entries,sources,select,groups}=require("../music-index.js");
const {norm}=require("../wave.js").Wave;
test("album browser keeps providers and artists separate and prefers an available cover",()=>{
  const song={artist:"Лето",source:"apple",album:"Ночь"};
  const tracks=[song,{...song,cover:"disc.jpg"},{...song,artist:"Весна"},{...song,source:"deezer"},
    {...song,source:"soundcloud"},{artist:"Локальный файл",album:"Мои файлы"}];
  assert.deepEqual(groups(tracks,"albums",norm).map(x=>[x.index,x.count]),[[1,2],[2,1],[3,1]]);
  assert.deepEqual(groups(tracks,"artists",norm).map(x=>x.count),[4,1]);
  assert.equal(groups(["Música","Musica"].map(artist=>({...song,artist})),"albums",norm).length,2);
});
test("the library deduplicates provider IDs, retains genuine versions and prefers the open local object",()=>{
  const ready={id:"42",source:"local",title:"Остановка",preview:"blob:ready"};
  const old={...ready,preview:"blob:expired"},sc={id:"42",source:"soundcloud",title:"Остановка"};
  const added=entries({local:[ready],liked:[old,sc],playlists:[{tracks:[sc]}],history:[old,sc]});
  assert.deepEqual(added,[ready,sc]);
  assert.equal(added[0],ready);
  assert.deepEqual([...sources(added)],[["local",1],["soundcloud",1]]);
});
test("one library artist across Spotify and other services, separate album catalogues",()=>{
  const rows=["spotify","apple","youtubeMusic","soundcloud"].map((source,i)=>({
    source,artist:i?"Контур":"КОНТУР",album:"Зима",title:"Трек "+i
  }));
  assert.deepEqual(groups(rows,"artists",norm).map(a=>a.count),[4]);
  assert.equal(groups(rows,"albums",norm).length,3);
});
test("filters source and splits search terms over title, artist and album",()=>{
  const t={id:1,source:"local",title:"Música",artist:"Ёлка",album:"Ночь"};
  const s={...t,id:2,source:"audius",album:"День"};
  assert.deepEqual(select([t,s],"all","musica елка ночь"),[t]);
  assert.deepEqual(select([t,s],"audius","музыка"),[]);
  assert.deepEqual(select([t,s],"audius","musica"),[s]);
  assert.deepEqual(select([t,s],"all",""),[t,s]);
});
test("library sort is stable, numeric and keeps the original playback order intact",()=>{
  const tracks=[{title:"Часть 10",artist:"А"},{title:"Часть 2",artist:"А"}];
  assert.deepEqual(select(tracks,"all","","title"),[tracks[1],tracks[0]]);
  assert.deepEqual(select(tracks,"all","","artist"),tracks);
  assert.equal(tracks[0].title,"Часть 10");
  assert.equal(select(tracks,"all","часть 10").length,1);
  tracks[0].title="Финал";
  assert.equal(select(tracks,"all","часть 10").length,0);
});
test("queue moves keep the active occurrence even for repeated entries",()=>{
  const {move}=require("../music-index.js");
  for(let i=0;i<5;i++)for(let j=0;j<5;j++)for(let current=0;current<5;current++){
    const expected=[0,1,2,3,4],list=["x","y","x","y","x"];
    expected.splice(j,0,expected.splice(i,1)[0]);
    const now=move(list,current,i,j);
    assert.equal(expected[now],current);
    assert.deepEqual(list,expected.map(n=>n%2?"y":"x"));
  }
});
test("persistent metadata has no object URLs and importing an image cannot contact another host",()=>{
  const {serialize,importedCover}=require("../music-index.js");
  const t={id:"test",preview:"blob:private",cover:"blob:cover",title:"test"};
  const item=JSON.parse(serialize([{tracks:[t]}]))[0].tracks[0];
  assert.deepEqual(item,{...t,preview:"",cover:""});
  assert.equal(t.preview,"blob:private");
  for(const raw of ["https://example.net/?target=dzcdn.net","http://i.scdn.co/1","https://i.scdn.co.example.com/x","https://u@i.scdn.co/1"])
    assert.equal(importedCover(raw),"");
  assert.equal(importedCover("https://i.scdn.co/1"),"https://i.scdn.co/1");
});
