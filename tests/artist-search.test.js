"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {Wave}=require("../wave.js");

const song=(source,artist,title)=>({source,artist,title,id:source+title});
const tracks=[
  song("apple","Контур","Полюс"),
  song("spotify","КОНТУР, Луна","Письмо"),
  song("youtubeMusic","Контур - Topic","Полюс"),
  song("soundcloud","Архив","Контур — Полюс (Official Audio)"),
  song("apple","Контур","Полюс (Live)"),
  song("soundcloud","Контур","Полюс (Night Remix)")
];
test("профиль объединяет площадки и сохраняет отдельные версии",()=>{
  for(const rows of [tracks,[...tracks].reverse()]){
    const disc=Wave.discography(rows,()=>true);
    assert.equal(disc.length,4);
    assert.equal(disc.find(t=>t.title==="Полюс").source,"apple");
    assert.ok(disc.some(t=>t.title.endsWith("(Live)")));
    assert.ok(disc.some(t=>t.title.endsWith("(Night Remix)")));
  }
});
test("одна карточка для всех площадок, фото и точное имя из каталога",()=>{
  const artists=Wave.searchArtists("контур",tracks,[
    {name:"Контур дня",source:"deezer",photo:"one"},
    {name:"Контур",source:"spotify",photo:"two"},
    {name:"Совсем другой",source:"deezer"}
  ]);
  assert.deepEqual(artists.map(a=>a.name),["Контур","Контур дня"]);
  assert.equal(artists[0].photo,"two");
  assert.deepEqual(Wave.searchArtists("луна",tracks,[]).map(a=>a.name),["Луна"]);
  assert.deepEqual(Wave.searchArtists("контур",[],[{name:"Контур",source:"deezer"}]).map(a=>a.name),["Контур"]);
});
test("поиск по названию показывает исполнителя песни и точное совпадение первым",()=>{
  const near=song("spotify","Контур","Полюс света");
  const result=Wave.search([near,...tracks],"Полюс");
  assert.equal(result[0].title,"Полюс");
  assert.ok(result.every(t=>t.title.startsWith("Полюс")));
  assert.ok(Wave.search(tracks,"Полюсс").length);
  assert.deepEqual(Wave.searchArtists("Полюс",result,[]).map(a=>a.name),["Контур"]);
  assert.deepEqual(Wave.searchArtists("Пропавший",tracks,[]),[]);
});
