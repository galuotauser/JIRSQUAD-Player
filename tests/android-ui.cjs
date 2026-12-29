const {chromium}=require("playwright"),path=require('path'),fs=require('fs');
(async()=>{
const assert=require('node:assert/strict'), errors=[];const browser=await chromium.launch({executablePath:process.env.JIRSQUAD_BROWSER,args:['--mute-audio']});
try {
const p=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
const cdp=await p.context().newCDPSession(p);
const transparency=value=>cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-transparency',value}]});
await transparency('no-preference');
p.on('pageerror',e=>errors.push(e.message));
await p.route('**/*',r=>{
 const u=new URL(r.request().url());
 if(u.hostname!=='appassets.androidplatform.net')return r.abort();
 if(u.pathname.startsWith('/covers/'))return r.fulfill({path:path.resolve('print-'+(Number(u.pathname.at(-1))+1)+'.jpg')});
 const file=path.resolve(process.env.JIRSQUAD_ANDROID_BUILD||'android/build','shared-ui',u.pathname.slice(8));
 return fs.existsSync(file)&&fs.statSync(file).isFile()?r.fulfill({path:file}):r.abort();
});
await p.addInitScript(()=>window.Jirsquad={post(raw){
 (window.commands??=[]).push(JSON.parse(raw));
 const {op,id,opName,generation,args}=JSON.parse(raw);
 if(op==='request')setTimeout(()=>MobileAudio.reply(id,opName==='catalog'?
   (['ytmusic','youtube'].includes(args.kind)?[{id:'123456789ab',title:args.query,artist:'Sample Artist'}]:
    args.kind==='soundcloud'?[{title:'Sample',artist:'Artist',external:{soundcloud:'https://soundcloud.com/test/track'}}]:
    args.kind==='apple'?{results:[{trackName:'Sample track 4',artistName:'Sample Artist',trackViewUrl:'https://music.apple.com/test'},{trackName:'Missing',artistName:'Unknown'}]}:
    {data:[{title:'Sample track 5',artist:{name:'Sample Artist'},link:'https://www.deezer.com/track/1'}]}):[]),10);
 if(op==='library')setTimeout(()=>MobileAudio.tracks(Array.from({length:6},(_,i)=>({id:'local-'+i,title:'Sample track '+i,artist:'Sample Artist',duration:120,source:'local',local:true,preview:'local-'+i,cover:'/covers/local-'+i})),false),200);
 if(op==='prepare')setTimeout(()=>MobileAudio.update(generation,'loadedmetadata',0,120000),5);
 if(op==='play')setTimeout(()=>MobileAudio.update(generation,'playing',1000,120000),10);
}});
await p.goto('https://appassets.androidplatform.net/assets/index.html');
fs.mkdirSync('build',{recursive:true});await p.waitForTimeout(1800);
async function shot(name){
 await p.waitForTimeout(450);
 assert.equal(await p.evaluate(()=>document.querySelector('#main').scrollWidth<=document.querySelector('#main').clientWidth+1),true,name);
 console.log(name,await p.evaluate(()=>[document.querySelector('#main').scrollWidth,document.querySelector('#main').clientWidth,document.body.className]));
 const gap=await p.evaluate(()=>{
   if(!state.current)return document.querySelector('#playerBar').offsetHeight===0?Infinity:0;
   const bottom=id=>document.querySelector(id).getBoundingClientRect().bottom;
   return document.querySelector('#waveBar .transport-rail').getBoundingClientRect().top-Math.max(...['#npCover','#playBtn','#nextBtn','.np-info'].map(bottom));
 });
 assert.ok(gap>=8,name+' progress gap '+gap);
 await p.screenshot({path:'build/'+name+'.png'});
}
await shot('phone');
await p.locator('#sidebar [data-view=local]').tap();
await p.locator('#localList .track-row').first().tap();
await p.waitForFunction(()=>state.playing,{},{timeout:4000});
const prepared=await p.evaluate(()=>commands.findLast(c=>c.op==='prepare'));
assert.equal(prepared.items.length,6);
assert.equal(prepared.index,0);
await p.evaluate(g=>{
 MobileAudio.transition(g,1,1,0,120000);
 MobileAudio.transition(g,2,2,1300,120000);
 MobileAudio.transition(g-1,4,4,0,120000);
},prepared.generation);
assert.deepEqual(await p.evaluate(()=>[state.currentIdx,state.current.title,MobileAudio.currentTime,commands.filter(c=>c.op==='prepare').length]),[2,'Sample track 2',1.3,1]);
await p.evaluate(g=>{
 MobileAudio.transition(g,0,0,0,120000);
 state.repeat=2;MobileAudio.syncQueue();state.repeat=0;MobileAudio.syncQueue();
},prepared.generation);
assert.deepEqual(await p.evaluate(()=>commands.filter(c=>c.op==='queue').map(c=>c.repeat)),[2,0]);
await p.locator('#npCover').tap();
await p.waitForFunction(()=>!document.querySelector('#fsView').classList.contains('hidden'));
async function swipe(dx){
 const box=await p.locator('#fsCover').boundingBox();
 const x=box.x+box.width/2,y=box.y+box.height/2;
 for(let i=0;i<=6;i++)await cdp.send('Input.dispatchTouchEvent',{type:i===0?'touchStart':i===6?'touchEnd':'touchMove',touchPoints:i===6?[]:[{x:x+dx*i/5,y}]});
 await p.waitForTimeout(360);
 assert.equal(await p.locator('.fs-inner').evaluate(el=>el.scrollLeft),0);
 const end=await p.locator('#fsCover').boundingBox();
 assert.ok(Math.abs(end.x+end.width/2-p.viewportSize().width/2)<3);
}
await p.waitForTimeout(600);
await swipe(-105);
await p.waitForFunction(()=>state.currentIdx===1);
await swipe(105);
assert.equal(await p.evaluate(()=>state.currentIdx),0);
await swipe(-25);
assert.equal(await p.evaluate(()=>state.currentIdx),0);
await p.locator('#fsCloseBtn').tap();
await p.evaluate(()=>doSearch('Sample track 3'));
assert.equal(await p.locator('#searchResults .track-row').count(),1);
for(const kind of ['ytmusic','youtube','apple','deezer','soundcloud']){
 await p.locator('#mobileSources [data-kind='+kind+']').tap();
 await p.locator('#mobileCatalog .mobile-track').first().waitFor({timeout:3000});
 assert.equal(await p.locator('#searchResults').isVisible(),false);
 assert.equal(await p.locator('#mobileCatalog a').count(),0);
 if(kind==='apple'||kind==='deezer'){
   await p.locator('#mobileCatalog .mobile-track').first().tap();
   await p.waitForFunction(title=>state.current.title===title,kind==='apple'?'Sample track 4':'Sample track 5',{timeout:3000});
 }
 if(kind==='apple'){
   await p.locator('#mobileCatalog .mobile-track').nth(1).tap();
   await p.getByText('Запись не найдена · повторить').waitFor({timeout:3000});
   assert.equal(await p.evaluate(()=>state.current.title),'Sample track 4');
   assert.equal(p.url(),'https://appassets.androidplatform.net/assets/index.html');
 }
 if(kind==='ytmusic')await shot('ytmusic');
 if(['ytmusic','youtube','soundcloud'].includes(kind)){
   await p.locator('#mobileCatalog .mobile-track').first().tap();
   const msg=await p.evaluate(()=>commands.at(-1));
   assert.equal(msg.op,'embed');
   assert.equal(msg.track,kind==='soundcloud'?'https://soundcloud.com/test/track':'123456789ab');
   if(kind==='ytmusic'){
     await p.evaluate(id=>MobileAudio.embedFailed(id),msg.id);
     await p.waitForFunction(()=>state.current.title==='Sample track 3',{},{timeout:3000});
   }
 }
}
await p.locator('#mobileSources [data-kind=player]').tap();

for(const page of ['local','services','search','library','liked','history']){await p.evaluate(x=>switchView(x),page);await shot(page)}
await p.evaluate(()=>{switchView('local');playFromList(state.localTracks,0)});
await p.waitForTimeout(300);
await p.evaluate(()=>openFs());await shot('full');
await p.evaluate(()=>showStageQueue(true));await shot('queue');
await p.evaluate(()=>{showStageQueue(false);document.querySelector('#fsLyricsBtn').click()});await shot('lyrics');
await p.evaluate(()=>{closeFs();switchView('home')});
for(const width of [320,360,430,768]){await p.setViewportSize({width,height:width===320?640:850});await shot('phone'+width)}
await p.setViewportSize({width:390,height:770});
await p.waitForFunction(()=>document.body.dataset.coverTone==='sampled'&&document.querySelector('#trackBackdrop img')?.naturalWidth>0,null,{timeout:3000});
await p.evaluate(()=>{document.querySelector('#main').scrollTop=110});
await shot('glass-dark');
for(const selector of ['#windowBar','#sidebar','#playerBar']){
 const filter=await p.locator(selector).evaluate(el=>getComputedStyle(el).backdropFilter);
 assert.match(filter,/blur\(/,selector);
}
await p.locator('#shelfButton').tap();
await shot('glass-menu');
await p.evaluate(()=>{
 document.querySelector('#shelf').hidePopover();
 document.querySelector('#appearanceCard [data-color-mode=light]').click();
});
await shot('glass-light');
assert.equal(await p.evaluate(()=>document.body.dataset.scheme),'light');
await transparency('reduce');
assert.equal(await p.locator('#sidebar').evaluate(el=>getComputedStyle(el).backdropFilter),'none');
await transparency('no-preference');
await p.evaluate(()=>document.querySelector('#coverBackground').click());
assert.equal(await p.locator('#trackBackdrop').isVisible(),false);
const template=fs.readFileSync('android/src/main/assets/embed.html','utf8');
for(const track of ['123456789ab','https://soundcloud.com/test/track']){
 const widget=await browser.newPage();
 widget.on('pageerror',e=>errors.push(e.message));
 await widget.route('**/*',r=>{
   const url=r.request().url();
   if(url.endsWith('/iframe_api'))return r.fulfill({contentType:'application/javascript',body:
     'window.YT={Player:function(el,o){window.fail=o.events.onError;o.events.onReady()}};onYouTubeIframeAPIReady()'});
   if(url.endsWith('/api.js'))return r.fulfill({contentType:'application/javascript',body:
     'window.SC={Widget:()=>({bind(k,f){if(k==="ready")f();if(k==="error")window.fail=f}})};SC.Widget.Events={READY:"ready",ERROR:"error",PLAY:"play"}'});
   return r.fulfill({contentType:'text/html',body:url.includes('io.jirsquad.player')?template.replace('__TRACK__',JSON.stringify(track)):''});
 });
 await widget.goto('https://io.jirsquad.player/');
 await widget.waitForFunction(()=>typeof window.fail==='function',null,{timeout:3000});
 await widget.evaluate(()=>window.fail());
 assert.equal(await widget.title(),'unavailable');
 await widget.close();
}
assert.deepEqual(errors,[]);
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
