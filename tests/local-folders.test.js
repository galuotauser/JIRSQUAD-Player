const {test}=require("node:test");
const assert=require("node:assert/strict");
const {matchPlaylist}=require("../local-media.js");

const files=["A","B"].map(id=>({track:{id},name:"song.wav",path:"Music/"+id+"/song.wav"}));

test("M3U resolves paths relative to an opened folder and Windows drive paths",()=>{
  const result=matchPlaylist(".\\B\\song.wav\r\nD:\\Archive\\Music\\A\\song.wav\n./Music/B/song.wav",files);
  assert.deepEqual(result.tracks.map(t=>t.id),["B","A"]);
  assert.equal(result.duplicates,1);
});

test("PLS keeps ambiguous folders unresolved and ignores network shares",()=>{
  const result=matchPlaylist("[playlist]\nFile1=A/song.wav\nFile2=\\\\server\\Music\\A\\song.wav",
    [...files,{track:{id:"C"},name:"song.wav",path:"Backup/A/song.wav"}]);
  assert.deepEqual(result.tracks,[]);
  assert.equal(result.remote,1);
  assert.equal(result.missing,1);
});
