const {chromium}=require("playwright"),path=require('path'),fs=require('fs');
(async()=>{
const assert=require('node:assert/strict'), errors=[];const browser=await chromium.launch({executablePath:process.env.MACLOURIER_BROWSER,args:['--mute-audio']});
try {
const p=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
const cdp=await p.context().newCDPSession(p);
const transparency=value=>cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-transparency',value}]});
await transparency('no-preference');
p.setDefaultTimeout(4500);
p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
await p.route('**/*',r=>{
 const u=new URL(r.request().url());
 if(u.hostname==='i.ytimg.com')return r.fulfill({path:path.resolve(u.pathname.includes('123456789ab')?'print-4.jpg':'print-5.jpg')});
 if(u.hostname!=='appassets.androidplatform.net')return r.abort();
 if(u.pathname.startsWith('/covers/'))return r.fulfill({path:path.resolve('print-'+(Number(u.pathname.at(-1))+1)+'.jpg')});
 const file=path.resolve(process.env.MACLOURIER_ANDROID_BUILD||'android/build','shared-ui',u.pathname.slice(8));
 return fs.existsSync(file)&&fs.statSync(file).isFile()?r.fulfill({path:file}):r.abort();
});
await p.addInitScript(()=>window.Maclourier={topInset:()=>37,post(raw){
 (window.commands??=[]).push(JSON.parse(raw));
 const {op,id,opName,generation,args}=JSON.parse(raw);
 if(opName==='audio.search'&&args.query==='retry'&&!window.retried){
   window.retried=true;
   return setTimeout(()=>MobileAudio.reply(id,null,'Сервис отклонил запрос (HTTP 403)'),10);
 }
 if(op==='request')setTimeout(()=>MobileAudio.reply(id,opName==='audio.search'&&args.query==='Высота'?
   [{id:'au123',source:'audius',title:'Орбита',artist:'Север',duration:120,cover:'print-4.jpg',preview:'https://api.audius.co/v1/tracks/123/stream?app_name=MACLOURIER'}]:opName==='catalog'?
   (['ytmusic','youtube'].includes(args.kind)?[{id:'123456789ab',title:args.query,artist:'Север'}]:
    args.kind==='soundcloud'?[{title:'Сигнал',artist:'Север',cover:'print-2.jpg',external:{soundcloud:'https://soundcloud.com/test/track'}}]:
    args.kind==='apple'?{results:[{trackName:'Тишина',artworkUrl100:'print-5.jpg',artistName:'Север',trackViewUrl:'https://music.apple.com/test'},{trackName:'Лёд',artworkUrl100:'print-7.jpg',artistName:'Север'}]}:
    {data:[{title:'Маяк',album:{cover_big:'print-6.jpg'},artist:{name:'Север'},link:'https://www.deezer.com/track/1'}]}):[]),10);
 if(op==='library')setTimeout(()=>MobileAudio.tracks(Array.from({length:6},(_,i)=>({id:'local-'+i,title:['Импульс','Прилив','Петля','Высота','Тишина','Маяк'][i],artist:['Север','Маяк','Контур','Север','Север','Север'][i],duration:120,source:'local',local:true,preview:'local-'+i,cover:'/covers/local-'+i})),false),200);
 if(op==='prepare')setTimeout(()=>MobileAudio.update(generation,'loadedmetadata',0,120000),5);
 if(op==='pause')setTimeout(()=>MobileAudio.update(generation,'pause',1000,120000),5);
 if(op==='play')setTimeout(()=>MobileAudio.update(generation,'playing',1000,120000),10);
}});
await p.addInitScript(()=>localStorage.setItem('nw_ui',JSON.stringify({game:true})));
await p.goto('https://appassets.androidplatform.net/assets/index.html');
fs.mkdirSync('build',{recursive:true});await p.waitForTimeout(1800);
async function shot(name){
 await p.waitForTimeout(450);
 assert.equal(await p.evaluate(()=>document.querySelector('#main').scrollWidth<=document.querySelector('#main').clientWidth+1),true,name);
 console.log(name,await p.evaluate(()=>[document.querySelector('#main').scrollWidth,document.querySelector('#main').clientWidth,document.body.className]));
 assert.equal(await p.locator('#phoneDock').evaluate(el=>{
   const box=el.getBoundingClientRect(),css=getComputedStyle(el);
   return box.x===0&&box.width===innerWidth&&box.bottom===innerHeight&&parseFloat(css.borderTopLeftRadius)>0&&parseFloat(css.borderBottomLeftRadius)===0;
 }),true,name+' dock');
 const full=await p.locator('#fsView').isVisible();
 assert.equal(await p.locator('#sidebar .nav .nav-item:visible').count(),full?0:4);
 const header=full?'#fsCloseBtn':await p.locator('#windowBar').isVisible()?'#settingsShortcut':'#main';
 assert.ok((await p.locator(header).boundingBox()).y>=36,name+' cutout');
 const gap=await p.evaluate(()=>{
   if(!state.current)return document.querySelector('#playerBar').offsetHeight===0?Infinity:0;
   const bottom=id=>document.querySelector(id).getBoundingClientRect().bottom;
   return document.querySelector('#waveBar .transport-rail').getBoundingClientRect().top-Math.max(...['#npCover','#playBtn','#nextBtn','.np-info'].map(bottom));
 });
 assert.ok(gap>=8,name+' progress gap '+gap);
 await p.screenshot({path:'build/'+name+'.png'});
}
await shot('phone');
assert.equal(await p.evaluate(()=>uiSettings.game||document.body.classList.contains('game-mode')),false);
assert.equal(await p.locator('#view-home').evaluate(el=>getComputedStyle(el).animationName),'phoneEnter');
await p.locator('#phoneQuick button').first().tap();
assert.equal(await p.locator('#view-local').isVisible(),true);
await p.locator('#view-local .phone-back').tap();
assert.equal(await p.locator('#view-home').isVisible(),true);
await p.locator('#settingsShortcut').tap();
assert.equal(await p.locator('#view-services').isVisible(),true);
assert.equal(await p.locator('#gameMode,#gamePill').count(),0);
const picker=p.locator('#appearanceCard [data-accent-picker]');
const original=await picker.inputValue();
await picker.tap();
await p.locator('#colorPlane').tap({position:{x:105,y:55}});
await p.locator('#colorHex').fill('7799ff');
await p.waitForTimeout(300);
await p.screenshot({path:'build/picker8.png'});
await p.locator('#phoneColor .btn-primary').tap();
assert.equal(await picker.inputValue(),'#7799ff');
await picker.tap();
await p.locator('#colorHex').fill('bad');
assert.equal(await p.locator('#phoneColor .btn-primary').isDisabled(),true);
await p.evaluate(()=>MobileAudio.back());
assert.equal(await picker.inputValue(),'#7799ff');
await picker.tap();
await p.locator('#colorHex').fill(original);
await p.locator('#phoneColor .btn-primary').tap();
await p.locator('#sidebar [data-view=library]').tap();
await p.locator('#phoneLibrary [data-view=local]').tap();
await p.locator('#localList .track-row').first().tap();
await p.waitForFunction(()=>state.playing,{},{timeout:4000});
const prepared=await p.evaluate(()=>commands.findLast(c=>c.op==='prepare'));
assert.equal(prepared.items.length,6);
assert.equal(prepared.index,0);
await p.waitForTimeout(350);
const rail=await p.locator('#waveBar .transport-rail').boundingBox();
await p.mouse.move(rail.x+rail.width*.4,rail.y+2);
await p.mouse.down();
await p.mouse.move(rail.x+rail.width*.625,rail.y+2);
await p.waitForTimeout(240);
assert.equal(await p.locator('#waveBar #curTime').textContent(),'1:15');
await p.screenshot({path:'build/seek8.png'});
await p.mouse.up();
assert.ok(Math.abs(await p.evaluate(()=>commands.findLast(c=>c.op==='seek').ms)-75000)<500);
await p.evaluate(g=>{
 MobileAudio.transition(g,1,1,0,120000);
 MobileAudio.transition(g,2,2,1300,120000);
 MobileAudio.transition(g-1,4,4,0,120000);
},prepared.generation);
assert.deepEqual(await p.evaluate(()=>[state.currentIdx,state.current.title,MobileAudio.currentTime,commands.filter(c=>c.op==='prepare').length]),[2,'Петля',1.3,1]);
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
await p.locator('#sidebar [data-view=search]').tap();
await p.locator('#searchInput').fill('Высота');
await p.locator('#searchInput').press('Enter');
await p.locator('#mobileCatalog .phone-result').nth(7).waitFor();
await p.locator('#mobileCatalog .mobile-track').first().waitFor();
await shot('phone-results');
await p.locator('#mobileSources [data-kind=audius]').tap();
await p.locator('#mobileCatalog .mobile-track').first().tap();
await p.waitForFunction(()=>state.current.source==='audius'&&state.playing);
assert.match(await p.evaluate(()=>commands.findLast(c=>c.op==='prepare').url),/^https:\/\/api\.audius\.co/);
await p.locator('#playBtn').tap();
await p.waitForFunction(()=>!state.playing);
await p.locator('#playBtn').tap();
await p.waitForFunction(()=>state.playing);
for(const kind of ['ytmusic','youtube','apple','deezer','soundcloud']){
 await p.locator('#mobileSources [data-kind='+kind+']').tap();
 await p.locator('#mobileCatalog .mobile-track').first().tap();
 assert.equal(await p.locator('#mobileCatalog a, iframe').count(),0);
 if(kind==='soundcloud'||kind==='apple'){
   if(kind==='apple')await p.locator('#mobileCatalog .mobile-track').nth(1).tap();
   await p.getByText('Полная запись недоступна в плеере').last().waitFor();
 }
 const title=kind==='apple'?'Тишина':['deezer','soundcloud'].includes(kind)?'Маяк':'Высота';
 assert.equal(await p.evaluate(()=>state.current.title),title);
 assert.equal(p.url(),'https://appassets.androidplatform.net/assets/index.html');
}
assert.equal(await p.evaluate(()=>commands.some(c=>c.op==='embed')),false);
await p.locator('#mobileSources [data-kind=all]').tap();
await p.locator('#mobileCatalog .phone-more').first().tap();
await p.locator('#trackMenu [data-action=queue-add]').tap();
assert.equal(await p.evaluate(()=>state.queue.at(-1).title),'Высота');
await p.evaluate(()=>doSearch('retry'));
await p.locator('#mobileSources [data-kind=audius]').tap();
await p.getByText('Сервис отклонил запрос (HTTP 403)').waitFor();
await p.locator('.retry-catalog').tap();
await p.getByText('Нет результатов',{exact:true}).waitFor();
assert.equal(await p.evaluate(()=>state.current.title),'Маяк');

for(const page of ['local','services','search','library','liked','history']){await p.evaluate(x=>switchView(x),page);await shot(page)}
await p.evaluate(()=>{switchView('local');playFromList(state.localTracks,0)});
await p.waitForTimeout(300);
await p.locator('#npCover').tap();
await p.locator('#fsBar').tap();
await p.waitForFunction(()=>commands.some(c=>c.op==='seek'&&Math.abs(c.ms-60000)<2500));
await shot('full');
await p.locator('#phoneStageMore').tap();
await p.locator('#trackMenu [data-action=like]').tap();
await p.waitForFunction(()=>isLiked(state.current));
await p.locator('#fsQueueBtn').tap();await shot('queue');
await p.evaluate(()=>MobileAudio.back());
assert.equal(await p.locator('#fsCover').isVisible(),true);
await p.locator('#fsLyricsBtn').tap();await shot('lyrics');
await p.evaluate(()=>MobileAudio.back());
assert.equal(await p.locator('#fsCover').isVisible(),true);
await p.evaluate(()=>{MobileAudio.back();switchView('home')});
await p.locator('#toasts .toast').first().waitFor({state:'detached'});
await shot('beta8-home');
for(const width of [320,360,430,768]){await p.setViewportSize({width,height:width===320?640:850});await shot('phone'+width)}
await p.setViewportSize({width:390,height:770});
await p.waitForFunction(()=>document.body.dataset.coverTone==='sampled'&&document.querySelector('#trackBackdrop img')?.naturalWidth>0,null,{timeout:3000});
await p.evaluate(()=>{document.querySelector('#main').scrollTop=110});
await shot('glass-dark');
for(const selector of ['#windowBar','#phoneDock']){
 const filter=await p.locator(selector).evaluate(el=>getComputedStyle(el).backdropFilter);
 assert.match(filter,/blur\(/,selector);
}
await p.locator('#sidebar [data-view=library]').tap();
await p.locator('#shelfButton').tap();
await shot('glass-menu');
await p.evaluate(()=>{
 document.querySelector('#shelf').hidePopover();
 switchView('home');
 document.querySelector('#appearanceCard [data-color-mode=light]').click();
});
await shot('glass-light');
assert.equal(await p.evaluate(()=>document.body.dataset.scheme),'light');
await transparency('reduce');
assert.equal(await p.locator('#phoneDock').evaluate(el=>getComputedStyle(el).backdropFilter),'none');
await transparency('no-preference');
await p.evaluate(()=>document.querySelector('#coverBackground').click());
assert.equal(await p.locator('#trackBackdrop').isVisible(),false);
await p.evaluate(()=>{
 state.lists.wave=[state.localTracks[0]];
 state.history=[state.localTracks[0]];
 renderRecent();
});
assert.equal(await p.locator('#recentGrid').isVisible(),false);
await p.evaluate(()=>{state.history.push(state.localTracks[1]);renderRecent()});
assert.equal(await p.locator('#recentGrid').isVisible(),true);
assert.deepEqual(errors,[]);
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
