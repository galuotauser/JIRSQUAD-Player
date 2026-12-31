const {chromium}=require("playwright"),assert=require("node:assert/strict"),path=require("node:path"),{pathToFileURL}=require("node:url");
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.MACLOURIER_BROWSER,args:["--mute-audio"]});
 try{
 const p=await browser.newPage({viewport:{width:1366,height:850},reducedMotion:"reduce"});
 const errors=[];p.on("pageerror",e=>errors.push(e.message));p.setDefaultTimeout(5000);
 await p.route(/^https?:/,r=>r.abort());
 await p.addInitScript(()=>{
   let receive; window.checks=0;
   Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{window.textCopied=value}}});
   window.chrome.webview={
     addEventListener:(name,fn)=>{if(!receive)receive=fn},
     postMessage:({op,id})=>{
       if(op!=="network.check")return;
       const n=++window.checks;
       const result=['SoundCloud','YouTube Music','Deezer','Audius','Apple','LRCLIB'].map((name,i)=>({
         name,ok:n>1||i>2,result:['HTTP 403','DNS','TLS'][i]||'HTTP 200',ms:100+i
       }));
       setTimeout(()=>receive({data:{id,result}}),150);
     }
   };
 });
 await p.goto(pathToFileURL(path.resolve("index.html")).href);
 await p.waitForSelector("#launch",{state:"detached"});
 await p.evaluate(()=>switchView('services'));
 await p.locator('a[href="#networkSettings"]').click();
 const run=p.locator('#networkRun'),copy=p.locator('#networkCopy');
 assert.equal(await p.evaluate(()=>window.checks),0);assert.ok(await copy.isDisabled());
 await run.click();assert.ok(await run.isDisabled());
 await p.waitForFunction(()=>!document.querySelector('#networkRun').disabled);
 assert.equal(await p.locator('#networkRows [data-ok=false]').count(),3);
 await copy.click();const text=await p.evaluate(()=>textCopied);
 for(const pattern of ['HTTP 403','DNS','TLS','3 из 6','SoundCloud','YouTube Music'])assert.ok(text.includes(pattern));
 await p.locator('#networkSettings summary').click();
 await p.locator('a[href="#networkSettings"]').click();
 await p.waitForFunction(()=>document.querySelector('#networkTitle').getBoundingClientRect().top>=document.querySelector('.settings-nav').getBoundingClientRect().bottom);
 await p.waitForTimeout(350);
 await p.screenshot({path:'build/network-dark.png'});
 await p.locator('#appearanceCard [data-color-mode=light]').click();
 await p.setViewportSize({width:820,height:1250});
 await p.locator('a[href="#networkSettings"]').click();
 await run.click();await p.waitForFunction(()=>!document.querySelector('#networkRun').disabled);
 assert.equal(await p.locator('#networkRows [data-ok=true]').count(),6);
 await p.screenshot({path:'build/network-light.png'});
 assert.ok(await p.locator('#networkSettings').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 assert.deepEqual(errors,[]); console.log("Settings, errors, copy and retry passed");
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
