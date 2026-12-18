const {test}=require("node:test");
const assert=require("node:assert/strict");
const {scanPlaylist,matchPlaylist,queue}=require("../local-media.js");
test("M3U retains order, never fetches URLs and skips ambiguous duplicate names",()=>{
  const files=[
    {track:{id:"a"},name:"song.WAV",path:"Album A/song.WAV"},
    {track:{id:"b"},name:"song.wav",path:"Album B/song.wav"},
    {track:{id:"c"},name:"last.flac",path:"Album C/last.flac"},
  ];
  const m=matchPlaylist('#EXTM3U\r\n#EXTINF:2,Test\r\nAlbum B\\song.wav\r\nhttps://source.example/x.wav\nlast.flac\nC:\\Music\\last.flac\nsong.wav',files);
  assert.deepEqual(m.tracks.map(t=>t.id),["b","c"]);
  assert.deepEqual([m.missing,m.duplicates,m.remote],[1,1,1]);
  assert.deepEqual(scanPlaylist("\uFEFF#EXTM3U\nA.wav\n\nB.wav"),["A.wav","B.wav"]);
});
test("metadata loader never opens more than two probes and recovers after errors",async()=>{
  let running=0,peak=0;
  const pool=queue(async n=>{
    peak=Math.max(peak,++running);
    await new Promise(r=>setTimeout(r,3));
    running--;
    if(n===4)throw new Error("unreadable");
    return n*2;
  });
  const result=await Promise.allSettled(Array.from({length:20},(_,i)=>pool.add(i)));
  assert.equal(peak,2);assert.equal(result.filter(x=>x.status==="fulfilled").length,19);
  assert.equal(result[19].value,38);assert.equal(pool.stats().waiting,0);
});

test("matching local PCM streams join at exact sample boundaries, with no gaps or duplicate samples",async()=>{
  const {riffHeader,continuous,pcm16}=require("../local-media.js");
  const file=(values,rate=8000)=>{
    const data=new ArrayBuffer(values.length*2),view=new DataView(data);
    values.forEach((v,i)=>view.setInt16(i*2,v,true));
    return new Blob([riffHeader({channels:1,rate,byteRate:rate*2,align:2},data.byteLength),data]);
  };
  const joined=await continuous([{track:"a",file:file([100,200,300])},{track:"b",file:file([-400,-500])},{track:"c",file:file([600,700])},
    {track:"d",file:file([800],16000)}]);
  assert.deepEqual(joined.segments.map(x=>x.track),["a","b","c"]);
  assert.equal(joined.segments[0].end,3/8000);
  assert.equal(joined.segments[1].start,3/8000);
  const info=await pcm16(joined.blob),data=new DataView(await joined.blob.arrayBuffer());
  assert.equal(info.seconds,7/8000);
  assert.deepEqual(Array.from({length:7},(_,i)=>data.getInt16(info.at+i*2,true)),[100,200,300,-400,-500,600,700]);
  assert.equal(await continuous([{file:file([4])},{file:file([5],16000)}]),null);
  assert.equal(await continuous([{file:new Blob(["not a WAVE"])},{file:file([5])}]),null);
});

const {waveHeader,riffHeader,sameWave,continuous}=require("../local-media.js");
const make=(depth,frameCount,channels=1,rate=8000,codec=1,value=0)=>{
  const align=depth/8*channels,bytes=frameCount*align;
  const samples=new Uint8Array(bytes+(bytes%2)),v=new DataView(samples.buffer);
  for(let i=0;i<bytes;i+=depth/8){
    if(depth===8)v.setUint8(i,value+128);
    else if(depth===16)v.setInt16(i,value,true);
    else if(depth===24){v.setUint8(i,value);v.setUint8(i+1,value>>8);v.setUint8(i+2,value>>16);}
    else v.setInt32(i,value,true);
  }
  return new Blob([riffHeader({align,rate,byteRate:rate*align,channels,depth,codec},bytes),samples]);
};
test("format matrix: 8/16/24/32-bit PCM WAV accepted, mixed depth/rate/channels and other encodings excluded",async()=>{
  for(const depth of [8,16,24,32]){
    const a=await waveHeader(make(depth,151));
    assert.equal(a.depth,depth);
    assert.equal(a.frames,151);
    const joined=await continuous([{track:1,file:make(depth,151)},{track:2,file:make(depth,172)}]);
    const d=await waveHeader(joined.blob);
    assert.equal(d.frames,323);
    assert.equal(d.depth,depth);
  }
  const a=await waveHeader(make(16,12));
  for(const other of [make(16,12,2),make(16,12,1,16000),make(24,12)]){
    assert.equal(sameWave(a,await waveHeader(other)),false);
    assert.equal(await continuous([{file:make(16,12)},{file:other}]),null);
  }
  assert.equal(await waveHeader(make(32,12,1,8000,3)),null); // IEEE float
  assert.equal(await waveHeader(make(16,12,1,8000,65534)),null); // WAVE extensible
  for(const text of ["fLaC", "ID3", "OggS", "RIFF"]){
    assert.equal(await waveHeader(new Blob([text,new Uint8Array(64)])),null);
  }
});
test("crossfade overlaps sample frames and switches the track at the overlap midpoint",async()=>{
  const seconds=1, rate=8000;
  const joined=await continuous([
    {track:"left",file:make(16,rate*3,1,rate,1,20000)},
    {track:"right",file:make(16,rate*3,1,rate,1,-20000)}
  ],{crossfade:seconds});
  assert.deepEqual(joined.overlapSeconds,[1]);
  assert.deepEqual(joined.segments,[{track:"left",start:0,end:3,cue:0},{track:"right",start:2,end:5,cue:2.5}]);
  const {at,seconds:playTime}=await waveHeader(joined.blob);
  assert.equal(playTime,5);
  const bytes=new DataView(await joined.blob.arrayBuffer());
  const sample=i=>bytes.getInt16(at+2*i,true);
  assert.equal(sample(rate*2-1),20000);
  assert.equal(sample(rate*2),20000);
  assert(Math.abs(sample(rate*2.5))<10);
  assert.equal(sample(rate*3-1),-20000);
  assert.equal(sample(rate*3),-20000);
});
test("short clips shorten overlap and coherent peaks do not clip at any supported depth",async()=>{
  for(const [depth,peak] of [[8,127],[16,32767],[24,8388607],[32,2147483647]]){
    const first=make(depth,200,2,8000,1,peak), next=make(depth,160,2,8000,1,peak);
    const joined=await continuous([{file:first},{file:next}],{crossfade:3});
    assert.deepEqual(joined.overlapSeconds,[.01]); // Half the shorter clip, not three seconds
    const format=await waveHeader(joined.blob);
    assert.equal(format.frames,280);
    const data=new Uint8Array(await joined.blob.arrayBuffer()).slice(format.at,format.at+format.size);
    const expected=new Uint8Array(await first.arrayBuffer()).slice(44,44+format.align);
    for(let i=0;i<data.length;i++)assert.equal(data[i],expected[i%expected.length]);
  }
});
test("crossfade preparation honours cancellation",async()=>{
  const abort=new AbortController();abort.abort();
  const file=make(16,200);
  assert.equal(await continuous([{file},{file}],{crossfade:2,signal:abort.signal}),null);
});
test("PLS orders files by numeric index and skips remote requests",async()=>{
  const {matchAsync}=require("../local-media.js");
  const files=["one","two"].map(id=>({name:id+".wav",track:{id}}));
  const result=await matchAsync("[playlist]\nTitle1=Label\nFile2=two.wav\nFile3=https://example.com/song\nFile1=one.wav\nNumberOfEntries=3",files,new AbortController().signal,()=>{});
  assert.deepEqual(result.tracks.map(t=>t.id),["one","two"]);
  assert.equal(result.remote,1);
});
test("cancelling local import at a progress boundary discards partial matches",async()=>{
  const {matchAsync}=require("../local-media.js"),job=new AbortController();
  const seen=[];
  const result=await matchAsync("one.wav\n".repeat(900),[{name:"one.wav",track:{id:"a"}}],job.signal,({done})=>{
    seen.push(done);if(done===300)job.abort();
  });
  assert.equal(result,null);
  assert.deepEqual(seen,[0,300]);
});
