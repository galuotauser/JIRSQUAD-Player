// Run from the project root. Optional Playwright harness with isolated browser storage.
const {chromium}=require("playwright"), fs=require("node:fs"), path=require("node:path");
const {pathToFileURL}=require("node:url");
const assert=require("node:assert/strict");
const label=process.argv[2]||"after";
const root=path.resolve(process.argv[3]||".");
const out=path.resolve("build/edition4",label);
fs.mkdirSync(out,{recursive:true});
async function run(){
 const browser=await chromium.launch({executablePath:process.env.MACLOURIER_BROWSER,args:["--mute-audio"]});
 const errors=[];
 try{
 const p=await browser.newPage({viewport:{width:1440,height:900}});
 p.setDefaultTimeout(7500);
 p.on("pageerror",e=>{errors.push(e.message);console.error(e.stack)});
 await p.route(/^https?:/,r=>r.abort());
 await p.route("**/hls.min.js",r=>r.fulfill({path:"build/webview2-1.0.3856.49/hls.min.js"}));
 await p.addInitScript(()=>{Math.random=()=>.41});
 await p.goto(pathToFileURL(path.join(root,"index.html")).href);
 await p.waitForSelector("#waveGrid .track-card");
 await p.waitForSelector("#launch",{state:"hidden"});
 const snap=async n=>{
  await p.evaluate(async()=>{
    await document.fonts.ready;
    await Promise.all([...document.images].filter(el=>el.clientWidth && el.currentSrc && el.getBoundingClientRect().top<innerHeight).map(el=>el.decode().catch(()=>{})));
    document.querySelector("#toasts").replaceChildren();
  });
  await p.screenshot({path:path.join(out,n+".png"),animations:"disabled"});
  const bad=await p.evaluate(()=>[...document.querySelectorAll(".view.active,#app,#main,#windowBar,#playerBar,#sidebar,.view.active :is(.hub-heading,.mix-heading,.library-filter,.settings-nav),#lookDock")].filter(e=>e.clientWidth>0 && e.scrollWidth>e.clientWidth+3 && getComputedStyle(e).overflowX!=="auto").map(e=>[e.id||e.className,e.scrollWidth-e.clientWidth]));
  if(bad.length)errors.push([n,bad]);
 };
 await snap("home");
 const view=v=>p.evaluate(v=>switchView(v),v);
 for(const v of ["search","library","liked","local","artists","history","services","spotify","find"]){await view(v);await snap(v)}
 await p.evaluate(()=>{
   state.history=DEMO.slice();state.liked=DEMO.slice(0,6);state.likedArtists=["SoundHelix"];
   state.playlists=[{name:"Вечерняя подборка",tracks:DEMO.slice()}];state.currentPlaylistId=0;
   renderUserLists();switchView("home");
 });
 await snap("personal");
 await p.click("#lookShortcut");await snap("looks");await p.keyboard.press("Escape");
 await p.click("#eqBtn");await snap("eq");await p.keyboard.press("Escape");
 await p.click("#queueBtn");await snap("queue");await p.keyboard.press("Escape");
 await view("playlist");await snap("playlist");
 await p.evaluate(()=>Collection.openArtist("SoundHelix",false));await snap("artist");
 await p.evaluate(()=>Collection.openAlbum(DEMO[0],DEMO));await snap("album");
 await view("library");await snap("tracks");
 if(label!=="original"){
   await p.click('#libraryModes [data-kind=albums]');
   assert.equal(await p.locator("#libraryGroups button").count(),1);
   await snap("albums");
   await p.click("#libraryGroups button");
   assert.equal(await p.locator("#albumList .track-row").count(),10);
   await p.click("#albumBack");
   await p.click('#libraryModes [data-kind=artists]');
   await p.click("#libraryGroups button");
   assert.equal(await p.locator("#artistName").innerText(),"SoundHelix");
   await view("home");
   await p.setViewportSize({width:1184,height:792});
   await p.evaluate(()=>{state.playlists.push(...[1,2,3].map(i=>({name:"Архив "+i,tracks:DEMO.slice()})));renderUserLists()});
   await snap("sidebar");
   assert.ok(await p.evaluate(()=>{
     const box=document.querySelector('[data-view=services]').getBoundingClientRect();
     return box.bottom<=document.getElementById("playerBar").getBoundingClientRect().top &&
       document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)?.closest("[data-view]")?.dataset.view==="services";
   }));
   await p.setViewportSize({width:1440,height:900});
   await p.locator("#buzz").scrollIntoViewIfNeeded();
   await p.waitForFunction(()=>document.querySelector("#buzzState").textContent.includes("Нет связи"));
   await snap("offline");
   assert.equal(await p.locator("#buzzTracks a").count(),0);
   await p.click("#buzzRefresh");
   await p.click("#homeLikes .text-link");
   assert.equal(await p.locator("#likedList .track-row").count(),6);
   await view("search");
   const like=p.locator("#searchStart [data-action=like]").first();
   await like.click();
   assert.ok(!await like.evaluate(el=>el.classList.contains("liked")));
 }
 await p.evaluate(()=>{state.current=DEMO[0];updateNowPlaying();openFs()});await snap("fs");
 await p.evaluate(()=>closeFs());
 if(label!=="original"){
   await p.evaluate(()=>{state.current=null;state.history=[];state.liked=[];renderUserLists();switchView("local");});
   const wav=Buffer.alloc(44+16000*18);
   wav.write("RIFF");wav.writeUInt32LE(wav.length-8,4);wav.write("WAVEfmt ",8);wav.writeUInt32LE(16,16);
   wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);
   wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);
   wav.write("data",36);wav.writeUInt32LE(wav.length-44,40);
   await p.setInputFiles("#fileInput",["Первая запись","Вторая запись с очень длинным названием для проверки компоновки","Третья запись"].map(name=>({name:name+".wav",mimeType:"audio/wav",buffer:wav})));
   await p.waitForSelector("#localList .track-row");
   await p.locator("#localList .track-row").first().click();
   await p.waitForFunction(()=>!audio.paused && audio.currentTime>0);
   await p.evaluate(()=>{window.playback={audio,src:audio.currentSrc,queue:state.queue,pos:audio.currentTime}});
   await p.click("#lookShortcut");
   await p.click('[data-tab=layout]');
   for(const nav of ["right","top","bottom","left","floating"])await p.click('[data-at=navigation][data-val='+nav+']');
   await p.click('[data-tab=player]');
   for(const style of ["strip","island","classic"])await p.click('[data-at=playerStyle][data-val='+style+']');
   await p.click('[data-at=deck][data-val=dynamic]');
   await p.keyboard.press("Escape");await p.click("#deckToggle");
   assert.equal(await p.locator("#deckTracks button").count(),2);
   assert.ok(await p.evaluate(()=>audio===playback.audio && audio.currentSrc===playback.src &&
     !audio.paused && audio.currentTime>playback.pos && state.queue===playback.queue));
   await snap("dynamic");
   await p.click("#deckQueue");await p.waitForSelector("#queueDrawer");
   assert.ok(await p.isHidden("#deckPreview"));
   await p.keyboard.press("Escape");
   await p.click("#playBtn");
   await p.waitForFunction(()=>audio.paused);
 }
 for(const [width,height,theme,navigation,font,heroStyle,playerStyle,deck] of [
  [640,500,"amoled","left","onest","quiet","strip","classic"],
  [980,680,"pearl","top","rubik","horizon","island","classic"],
  [1280,720,"dynamic","right","manrope","vinyl","classic","classic"],
  [1440,900,"jade","floating","onest","signal","classic","dynamic"]]){
  await p.setViewportSize({width,height});
  await p.evaluate(s=>{Object.assign(uiSettings,s);applyUi();switchView("home")},{theme,navigation,font,heroStyle,playerStyle,deck,motion:"off"});
  await snap("home"+width);
  await view("services");await snap("settings"+width);
 }
 console.log(label,errors);
 assert.deepEqual(errors,[]);
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
