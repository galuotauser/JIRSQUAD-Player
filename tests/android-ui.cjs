const {chromium}=require("playwright"),path=require('path'),fs=require('fs');
(async()=>{
const assert=require('node:assert/strict'), errors=[];const browser=await chromium.launch({executablePath:process.env.JIRSQUAD_BROWSER,args:['--mute-audio']});
try {
const p=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
p.on('pageerror',e=>errors.push(e.message));
await p.route('**/*',r=>{
 const u=new URL(r.request().url());
 if(u.hostname!=='appassets.androidplatform.net')return r.abort();
 const file=path.resolve(process.env.JIRSQUAD_ANDROID_BUILD||'android/build','shared-ui',u.pathname.slice(8));
 return fs.existsSync(file)&&fs.statSync(file).isFile()?r.fulfill({path:file}):r.abort();
});
await p.addInitScript(()=>window.Jirsquad={post(raw){
 const {op,id,opName,generation}=JSON.parse(raw);
 if(op==='request')setTimeout(()=>MobileAudio.reply(id,opName==='audio.search'?[]:null),10);
 if(op==='library')setTimeout(()=>MobileAudio.tracks(Array.from({length:6},(_,i)=>({id:'local-'+i,title:'Sample track '+i,artist:'Sample Artist',duration:120,source:'local',local:true,preview:'local-'+i,cover:'app-icon.png'})),false),200);
 if(op==='prepare')setTimeout(()=>MobileAudio.update(generation,'loadedmetadata',0,120000),5);
 if(op==='play')setTimeout(()=>MobileAudio.update(generation,'playing',1000,120000),10);
}});
await p.goto('https://appassets.androidplatform.net/assets/index.html');
fs.mkdirSync('build',{recursive:true});await p.waitForTimeout(1800);
async function shot(name){
 await p.waitForTimeout(450);
 assert.equal(await p.evaluate(()=>document.querySelector('#main').scrollWidth<=document.querySelector('#main').clientWidth+1),true,name);
 console.log(name,await p.evaluate(()=>[document.querySelector('#main').scrollWidth,document.querySelector('#main').clientWidth,document.body.className]));
 await p.screenshot({path:'build/'+name+'.png'});
}
await shot('phone');
await p.locator('#sidebar [data-view=local]').tap();
await p.locator('#localList .track-row').first().tap();
await p.waitForFunction(()=>state.playing,{},{timeout:4000});
await p.locator('#npCover').tap();
await p.waitForFunction(()=>!document.querySelector('#fsView').classList.contains('hidden'));
await p.locator('#fsNextBtn').tap();
await p.waitForFunction(()=>state.currentIdx===1);
await p.locator('#fsCloseBtn').tap();
await p.evaluate(()=>doSearch('Sample track 3'));
assert.equal(await p.locator('#searchResults .track-row').count(),1);

for(const page of ['local','services','search','library','liked','history']){await p.evaluate(x=>switchView(x),page);await shot(page)}
await p.evaluate(()=>{switchView('local');playFromList(state.localTracks,0)});
await p.waitForTimeout(300);
await p.evaluate(()=>openFs());await shot('full');
await p.evaluate(()=>showStageQueue(true));await shot('queue');
await p.evaluate(()=>{showStageQueue(false);document.querySelector('#fsLyricsBtn').click()});await shot('lyrics');
await p.evaluate(()=>{closeFs();switchView('home')});
for(const width of [320,360,430,768]){await p.setViewportSize({width,height:width===320?640:850});await shot('phone'+width)}
assert.deepEqual(errors,[]);
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
