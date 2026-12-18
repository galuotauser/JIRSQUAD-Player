const {test} = require("node:test");
const assert = require("node:assert/strict");
const {choose,identity} = require("../wave.js").Wave;
const seed={title:"Лёд",artist:"Север"};
const neighbor={title:"Тепло",artist:"Юг"};
const newer={title:"Песня",artist:"Восток"};
const other={title:"Река",artist:"Запад"};
test("близость в плейлисте усиливается лайком соседнего трека",()=>{
  const tracks=choose({liked:[seed],current:seed,playlists:[{tracks:[seed,neighbor]},{tracks:[other]}],pools:[[newer]]});
  assert.equal(tracks[0].title,neighbor.title);
  assert.match(tracks[0].waveReason,/плейлистов/);
});
test("любимый исполнитель повышает приоритет незнакомой записи",()=>{
  const tracks=choose({likedArtists:["ЮГ"],pools:[[newer,other,neighbor]]});
  assert.equal(tracks[0].artist,neighbor.artist);
  assert.match(tracks[0].waveReason,/исполнитель/);
});
test("частые прослушивания обучают профиль, не дублируя трек",()=>{
  const fresh={title:"Неизвестно",artist:"Север"};
  const tracks=choose({current:seed,history:[other,seed],listens:{[identity(seed)]:{count:25}},
    pools:[[newer,fresh,{...fresh}]]});
  assert.equal(tracks[0].title,fresh.title);
  assert.equal(tracks.filter(t=>identity(t)===identity(fresh)).length,1);
});
