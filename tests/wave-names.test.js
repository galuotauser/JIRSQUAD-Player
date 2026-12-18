const {test} = require("node:test");
const assert = require("node:assert/strict");
const {discover} = require("../wave.js").Wave;

test("Одинаковые названия разных исполнителей не являются дублями",()=>{
  const seed={artist:"Маяк",title:"Бриз",id:"a",duration:200};
  const tracks=[{...seed,artist:"Река",id:"b"},{...seed,artist:"Закат",id:"c"},
    {...seed,title:"Маяк — Бриз (Official Audio)",id:"d"}];
  const signals={history:[seed],liked:[],playlists:[],listens:{}};
  const items=discover([{seed,tracks,related:true}],signals,[],null,new Set(),new Set(),0);
  assert.deepEqual(items.map(t=>t.id).sort(),["b","c"]);
});
