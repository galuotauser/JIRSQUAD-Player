const {test} = require("node:test");
const assert = require("node:assert/strict");
const {parse,indexAt} = require("../lyrics.js");
const {englishLines,position,estimate}=require("../lyrics.js");

test("English verses only, preserving original line indices",()=>{
  assert.deepEqual(englishLines(["[Verse 1]","Where the sky breathes","Млечный путь","We are above the clouds","","夜が来る"]),[1,3]);
  for(const sample of ["Привет, мир","So ist das Leben","La vida es bella","Bonjour tout le monde"])
    assert.deepEqual(englishLines([sample]),[]);
});
test("smooth tracking is continuous across slow and fast lines",()=>{
  const rows=[0,3,3.4,4,8].map(time=>({time}));
  let prev=0;
  for(let ms=0;ms<9000;ms+=4){
    const now=ms/1000,next=position(rows,indexAt(rows,now),now);
    assert.ok(next>=prev && next-prev<.03,now+" "+next);prev=next;
  }
  assert.equal(prev,4);
  const words=estimate("Hold me close",1,4);
  assert.equal(words.map(w=>w.text).join(""),"Hold me close");
  assert.equal(words[0].end,words[1].at);
  assert.ok(words.at(-1).end<=4);
});

test("LRC supports replays, offsets, gaps, seeking both ways",()=>{
  const rows=parse("[ar:Artist]\r\n[00:04.25][00:14.25]Hook\n[00:08]\n[00:01.5]Start\n[offset:+250]");
  assert.deepEqual(rows.map(l=>l.time),[1.25,4,7.75,14]);
  assert.deepEqual([0,5,8,14,2].map(n=>indexAt(rows,n)),[-1,1,2,3,0]);
  assert.equal(rows[2].text,"");
});
test("Enhanced LRC syllables repeat relative to each line",()=>{
  const rows=parse("[offset:-500]\n[01:10][01:20]<01:10.000>По<01:10.600>лёт<01:11>");
  assert.equal(rows[0].text,"Полёт");
  assert.deepEqual(rows[1].parts,[{text:"По",at:80.5,end:81.1},{text:"лёт",at:81.1,end:81.5}]);
});
test("Duplicate timestamp, malformed timestamps and plain text",()=>{
  assert.deepEqual(parse("Text\n[00:99]Unknown\n[00:00]\n[by:test]"),[]);
  const rows=parse("[00:00]\n[00:00]Ветер\n[00:00]Ветер\n[00:00]Wind");
  assert.equal(rows.length,1);
  assert.equal(rows[0].text,"Ветер / Wind");
});
