const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path'),{pathToFileURL}=require('node:url');
(async()=>{
 const b=await chromium.launch({executablePath:process.env.MACLOURIER_BROWSER,args:['--mute-audio']});
 try{
 const p=await b.newPage({viewport:{width:1366,height:768},reducedMotion:'reduce'});
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.route(/^https?:/,r=>r.abort());
 await p.goto(pathToFileURL(path.resolve('index.html')).href);
 await p.waitForSelector('#launch',{state:'detached',timeout:8000});
 await p.evaluate(()=>{
   const t={source:'apple',id:'ap1',title:'with you',artist:'cowboyclicker',cover:'print-1.jpg'};
   state.queue=state.lists.queue=[t];state.current=t;state.currentIdx=0;
   playingSource={source:'riff',provider:'ytmusic'};updateNowPlaying();syncSource();
 });
 for(const width of [1366,920,1920]){
   await p.setViewportSize({width,height:800});
   for(const pending of [true,false]){
     const delta=await p.evaluate(flag=>{
       resolving=flag;syncSource();
       const center=s=>{const r=$(s).getBoundingClientRect();return r.top+r.height/2};
       if($('.np-info').innerText.includes('Источник звука')) throw Error('Source still visible');
       return Math.abs(center('.np-info')-center('#npCover'));
     },pending);
     assert.ok(delta<1,width+' offset '+delta);
   }
 }
 await p.setViewportSize({width:1366,height:768});
 await p.locator('#npTitle').click({button:'right'});
 const source=p.locator('#trackMenu [data-action=recording-source]');
 assert.match(await source.innerText(),/YouTube Music/);
 await p.screenshot({path:'build/footer.png',clip:{x:0,y:410,width:510,height:358}});
 await source.click();
 assert.match(await p.locator('#modalRoot').innerText(),/YouTube Music/);
 await p.evaluate(()=>{closeModal();state.current=state.queue[0]={source:'local',id:'local1',local:true,title:'Test',artist:'Artist'};playingSource=null;updateNowPlaying();});
 await p.locator('#npCover').click({button:'right'});
 assert.equal(await p.locator('#trackMenu .menu-source').innerText(),'Локально');
 assert.deepEqual(errors,[]);
 console.log('Footer, menu, local source and alignment OK');
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
