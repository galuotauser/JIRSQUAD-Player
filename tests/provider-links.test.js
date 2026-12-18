const {test}=require("node:test");
const assert=require("node:assert/strict");
const {queryHref,direct,looksLikeLink}=require("../provider-links.js");
test("opening a search creates only the official destination and an escaped query",()=>{
  const q="Туман & atrium/75";
  const yt=new URL(queryHref("youtubeMusic",q)),ya=new URL(queryHref("yandex",q));
  assert.equal(yt.origin,"https://music.youtube.com");
  assert.equal(yt.pathname,"/search");
  assert.equal(yt.searchParams.get("q"),q);
  assert.equal(ya.origin,"https://music.yandex.ru");
  assert.equal(ya.searchParams.get("text"),q);
  assert.equal(queryHref("constructor",q),"");
});
test("safe deep links drop tracking parameters and never open unrecognized origins or routes",()=>{
  const track=direct("https://music.youtube.com/watch?v=dQw4w9WgXcQ&si=sharing#outside");
  assert.deepEqual(track,{id:"youtubeMusic",href:"https://music.youtube.com/watch?v=dQw4w9WgXcQ",kind:"official"});
  const ya=direct("https://music.yandex.ru/users/test/playlists/13?utm_source=share");
  assert.equal(ya?.href,"https://music.yandex.ru/users/test/playlists/13");
  assert.equal(ya?.kind,"playlist");
  for(const u of ["http://music.youtube.com/watch?v=dQw4w9WgXcQ",
                  "https://music.youtube.com.example/watch?v=dQw4w9WgXcQ",
                  "https://example.test/music.youtube.com","https://u@music.youtube.com/watch?v=dQw4w9WgXcQ",
                  "https://music.youtube.com/watch?v=short","https://music.yandex.ru/redirect?to=elsewhere"]){
    assert.equal(direct(u),null,u);assert(looksLikeLink(u));
  }
  assert(!looksLikeLink("Hello album"));
});
