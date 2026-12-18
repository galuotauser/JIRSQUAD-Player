const {test} = require("node:test");
const assert = require("node:assert/strict");
const {choose, identity} = require("../wave.js").Wave;
const liked = {title:"Всё", artist:"Туман feat. Маяк", genre:"Ambient"};
const next = {title:"Поля", artist:"Маяк"};
const other = {title:"Город", artist:"Чай"};

test("учитывает приглашённого артиста и не повторяет текущую запись", () => {
  const tracks = choose({liked:[liked], history:[liked], current:liked, pools:[[other,next]]});
  assert.equal(tracks[0].title, next.title);
  assert.match(tracks[0].waveReason, /Маяк/);
  assert.equal(tracks.length, 2);
  assert.ok(!next.waveReason);
});
test("приоритет доступного файла и один экземпляр каждой песни", () => {
  const tracks = choose({pools:[[liked, {...liked,local:true,title:"ВСЕ!"}, {...other,invalid:true}]],
                         playable:t => !t.invalid});
  assert.equal(tracks.length, 1);
  assert.equal(tracks[0].local,true);
  assert.equal(identity(liked),identity(tracks[0]));
});
test("вес жанра, доступность и свежесть прослушиваний", () => {
  const similar = {...other,source:"soundcloud",album:"ambient"};
  const tracks = choose({history:[liked],pools:[[similar,{...next,artist:"Река"}]]});
  assert.equal(tracks[0].waveReason,"Похоже по жанру");
  assert.equal(tracks.at(-1).title,liked.title);
});
test("холодный старт, размер и обновление", () => {
  assert.deepEqual(choose({}),[]);
  const pools = [Array.from({length:35},(_,i)=>({title:"Песня "+i,artist:"Автор "+i}))];
  const first = choose({pools,size:7});
  assert.equal(first.length,7);
  assert.deepEqual(first,choose({pools,size:7}));
  assert.notDeepEqual(first,choose({pools,size:7,salt:1}));
});

const Wave=require("../wave.js").Wave;
const before={id:"old",source:"apple",artist:"Туман",title:"Вчера"};
const after={id:"fresh",source:"apple",artist:"Маяк",title:"Сегодня"};
const saved={history:[before],liked:[before],likedArtists:["Туман"],playlists:[{id:5,tracks:[before]}],listens:{}};
test("сброс не меняет медиатеку и не учится на старых сигналах",()=>{
  const text=JSON.stringify(saved), session=Wave.freshSession();
  const inputs=Wave.signals(saved,session);
  assert.deepEqual(inputs,{history:[],liked:[],likedArtists:[],playlists:[],listens:{}});
  assert.equal(JSON.stringify(saved),text);
  assert.equal(Wave.signals(saved,null).liked.length,1);
});
test("новые лайки, подписки и альбомы после сброса переживают перезапуск",()=>{
  const session=Wave.freshSession();
  const list={id:7,tracks:[after]};
  Wave.mark(session,"artists","маяк");Wave.mark(session,"likes","apple:fresh");
  Wave.listChanges(session,list);
  const state={...saved,history:[after,before],liked:[after,before],likedArtists:["Туман","Маяк"],
    playlists:[...saved.playlists,list],listens:{[identity(after)]:{count:2}}};
  const inputs=Wave.signals(state,JSON.parse(JSON.stringify(session)));
  assert.deepEqual(inputs.history,[after]);assert.deepEqual(inputs.liked,[after]);
  assert.deepEqual(inputs.likedArtists,["Маяк"]);assert.deepEqual(inputs.playlists,[list]);
  Wave.mark(session,"artists","маяк",false);Wave.mark(session,"likes","apple:fresh",false);
  assert.deepEqual(Wave.signals(state,session).likedArtists,[]);
  assert.deepEqual(Wave.signals(state,session).liked,[]);
});
test("повторная синхронизация старого плейлиста добавляет лишь новые треки",()=>{
  const session=Wave.freshSession();
  const list={...saved.playlists[0],tracks:[before,after]};
  Wave.listChanges(session,list,saved.playlists[0]);
  Wave.listChanges(session,list,list);
  assert.deepEqual(Wave.signals({...saved,playlists:[list]},session).playlists,[{tracks:[after]}]);
});

const profile={history:[{id:"old",artist:"Маяк",title:"Бриз"}],liked:[liked],likedArtists:[],
  playlists:[{tracks:[{id:"saved",artist:"Дюна",title:"Край"}]}],listens:{}};
const catalog=Array.from({length:50},(_,i)=>({source:"soundcloud",id:"sc"+i,artist:"Группа "+i%10,title:"Запись "+i,duration:180}));
function recommend(tracks,previous=new Set(),salt=0){
  return Wave.discover([{seed:profile.history[0],tracks,related:true}],profile,[],null,new Set([identity(catalog[0])]),previous,salt);
}
test("Волна выбирает новые песни, исключает библиотеку, повторы, пропуски и превью",()=>{
  const tracks=recommend([...catalog,...profile.playlists[0].tracks,...profile.history,
    {...catalog[2],id:"copy",title:"Маяк — Бриз",artist:"Маяк"},{...catalog[1],title:"Preview",duration:30}]);
  assert.equal(tracks.length,18);
  assert.ok(tracks.every(t=>t.id.startsWith("sc") && t.id!=="sc0" && t.waveReason.includes("Бриз")));
  assert.equal(new Set(tracks.map(identity)).size,18);
  assert.ok(new Set(tracks.map(t=>t.artist)).size>=6);
  assert.ok(tracks.every((t,i)=>!i || t.artist!==tracks[i-1].artist));
  const seen=new Set(tracks.map(identity));
  assert.ok(recommend(catalog,seen,1).every(t=>!seen.has(identity(t))));
});
test("Разные источники вкуса и сброс",()=>{
  assert.equal(Wave.seeds(profile,1,new Set()).length,3);
  assert.equal(Wave.seeds(Wave.signals(profile,Wave.freshSession()),1,new Set()).length,0);
  assert.deepEqual(recommend([]),[]);
});
