const {chromium}=require("playwright"),assert=require("node:assert/strict"),path=require("node:path"),{pathToFileURL}=require("node:url"),fs=require("fs");
(async()=>{
const browser=await chromium.launch({executablePath:process.env.MACLOURIER_BROWSER,args:["--mute-audio"]});
try{
 const p=await browser.newPage({viewport:{width:1366,height:768}});
 p.on('pageerror',console.error);
 await p.route(/^https?:/,r=>r.abort());
 await p.route("**/hls.min.js",r=>r.fulfill({path:"build/webview2-1.0.3856.49/hls.min.js"}));
 await p.route("**/integrations.js",r=>r.fulfill({contentType:'text/javascript',body:fs.readFileSync('integrations.js','utf8').replace('const desktop =','let desktop =')}));
 await p.goto(pathToFileURL(path.resolve("index.html")).href);
 await p.waitForSelector("#launch",{state:"detached"});
 const out=await p.evaluate(async()=>{
  const wait=ms=>new Promise(r=>setTimeout(r,ms)), calls=[],plays=[];
  desktop=async(op,args)=>{
   const q=args.query;
   calls.push(op);
   if(op==='riff.resolve'){await wait(3000);return {id:'primary'}}
   if(op==='audio.search'){await wait(35);return [{id:'au'+q,source:'audius',title:q==='Artist Song'?'Song':q,artist:'Artist',duration:123}]}
   if(op==='sc.search'){await wait(140);return {ok:true,tracks:[{id:33,title:'sc'+q,artist:'Test',duration_ms:120000}]}}
   if(op==='catalog'){await wait(650);return {data:[{id:23,title:'dz'+q,artist:{name:'A'}}],results:[{trackId:24,trackName:'ap'+q,artistName:'B'}]}}
   return null;
  };
  const old=doSearch('older');await wait(100);
  const recent=doSearch('recent');await wait(120);
  const early=state.lists.searchView.map(t=>t.title);
  await Promise.all([old,recent]);
  const final=state.lists.searchView.map(t=>t.title),count=calls.length;
  await doSearch('recent');const repeated=calls.length-count;
  const t={source:'deezer',id:'dz86',title:'Song',artist:'Artist',duration:123};
  startRecording=async item=>{plays.push(item.id);return true};
  const start=performance.now();await resolveFull(t,playSequence,null,null);
  const resolved=Math.round(performance.now()-start);
  await wait(1350);
  state.liked=Array.from({length:5000},(_,i)=>({...t,id:'dz'+i}));
  renderUserLists();switchView('liked');
  const first=$$('#likedList .track-row').length;
  $('#likedList .more-rows').click();
  return {early,final,repeated,plays,resolved,first,more:$$('#likedList .track-row').length};
 });
 console.log(out);assert.ok(out.early.includes('recent') && out.final.length===4 && out.final.every(t=>t.includes('recent')));
 assert.equal(out.repeated,0);assert.deepEqual(out.plays,['auArtist Song']);assert.ok(out.resolved<2700);assert.equal(out.first,100);assert.equal(out.more,200);
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
