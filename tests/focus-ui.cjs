// Use a clean, offline profile; this test deliberately rejects requests to all music services.
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const {pathToFileURL}=require("node:url");
const {chromium}=require("playwright");
const root=path.resolve(process.argv[2]||".");
const out=path.join(root,"build/edition42/focus-ui");
fs.mkdirSync(out,{recursive:true});
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.MACLOURIER_BROWSER,args:["--mute-audio"]});
 const errors=[];
 try{
   const p=await browser.newPage({viewport:{width:1920,height:1080}});
   p.setDefaultTimeout(7500);
   p.on("pageerror",error=>errors.push(String(error)));
   await p.route(/^https?:/,r=>r.abort());
   const hls=path.join(root,"build/webview2-1.0.3856.49/hls.min.js");
   if(fs.existsSync(hls))await p.route("**/hls.min.js",r=>r.fulfill({path:hls}));
   await p.addInitScript(()=>{
     if(!localStorage.nw_ui)localStorage.nw_ui=JSON.stringify({
       theme:"pearl",font:"press",navigation:"right",heroStyle:"signal",wallSource:"file",
       customAccent:"#007744",followSystem:true,waveOnline:false,autoFull:false,gapless:true,discord:false,
     });
   });
   await p.goto(pathToFileURL(path.join(root,"index.html")).href);
   await p.waitForSelector("#waveGrid .track-card");
   await p.waitForSelector("#launch",{state:"hidden"});
   await p.evaluate(()=>document.fonts.ready);
   async function snap(tag){
     await p.screenshot({path:path.join(out,tag+".png"),animations:"disabled"});
   }
   const audit=async()=>{
     const result=await p.evaluate(()=>{
       const first=q=>document.querySelector(q);
       const rect=q=>first(q).getBoundingClientRect();
       const scene=rect(".wave-frame"), logo=rect(".sun-mark"), banner=rect(".wave-sky");
       return {
         anchor:Math.abs(scene.x+scene.width*.73-logo.x-logo.width/2)<2 &&
           Math.abs(scene.y+scene.height*.54-logo.y-logo.height/2)<2 &&
           logo.x>banner.x && logo.right<banner.right && logo.y>banner.y && logo.bottom<banner.bottom,
         fixed:document.body.dataset.navigation==="floating"&&document.body.dataset.heroStyle==="horizon"&&
           getComputedStyle(first(".mix-heading h1")).fontFamily.includes("Libertinus Serif")&&
           getComputedStyle(document.body).fontFamily.toLowerCase().includes("onest"),
         hidden:!first("#view-services :is(#gaplessWav,#crossfadeWav,#spotifyPanel,#waveOnline,#servicesGrid)")&&
           !first("[data-choice],[data-tab=looks],#lookWorkbench,#themeImport,#themeChoices,#fontChoices"),
         badges:!first(".track-card a[href],.track-row a[href],a.source-badge,#fsSource[href]") &&
           !!first(".track-card .brand-badge"),
         profile:uiSettings.gapless===true&&!uiSettings.autoFull&&!uiSettings.waveOnline,
         overflow:["#main","#view-home","#windowBar","#playerBar"].every(q=>first(q).scrollWidth<=first(q).clientWidth+2)
       };
     });
     for(const [key,value] of Object.entries(result))assert.ok(value,key);
   };
   await audit();await snap("default");
   assert.ok(await p.evaluate(()=>{
     const canvas=$("#waveBar canvas"),box=canvas.getBoundingClientRect();
     const knob=getComputedStyle($(".volume-track .knob"));
     return Math.abs(canvas.width-box.width*devicePixelRatio)<1 &&
       Math.abs(canvas.height-box.height*devicePixelRatio)<1 &&
       !knob.fill.includes("url") && getComputedStyle($("#app")).backgroundImage==="none";
   }),"scaled seek canvas and flat accent");
   // The dock and the compact window share a single, native range control.
   for(const [width,height,mini] of [[640,500,false],[447,234,true],[347,205,true]]){
     await p.setViewportSize({width,height});
     await p.evaluate(flag=>document.body.classList.toggle("mini-mode",flag),mini);
     assert.equal(await p.evaluate(()=>Number(getComputedStyle(document.documentElement).zoom)),1.25);
     const slider=p.locator("#volumeBar");
     await slider.waitFor({state:"visible"});
     await slider.focus();
     await slider.press("End");
     await slider.press("ArrowLeft");
     assert.equal(await p.evaluate(()=>audio.volume),.99);
     await slider.press("m");
     await p.waitForFunction(()=>document.querySelector("#muteBtn .cross").style.opacity==="1");
     assert.equal(await slider.inputValue(),"0");
     await slider.press("m");
     assert.equal(await slider.inputValue(),"99");
     await slider.press("Home");
     await p.click("#muteBtn");
     assert.equal(await slider.inputValue(),"99");
     await p.click("#muteBtn");
     await slider.click({position:{x:Math.round((await slider.boundingBox()).width/2),y:15}});
     assert.ok(await p.evaluate(()=>!audio.muted && Math.abs(audio.volume-.5)<.03));
     await p.waitForFunction(()=>{
       const knob=document.querySelector(".volume-track .knob");
       return Math.abs(+knob.getAttribute("cx")-document.querySelector("#volumeBar").clientWidth/2)<1.5;
     });
     await snap("volume-"+width);
   }
   await p.evaluate(()=>document.body.classList.remove("mini-mode"));
   await p.setViewportSize({width:1920,height:1080});
   await p.click("#lookShortcut");
   assert.equal(await p.locator("#lookDock input").count(),1);
   await snap("accent");
   await p.click("#lookDock [data-color-mode=light]");
   await p.waitForTimeout(300);
   const clearMark=await p.evaluate(()=>{
     const img=document.getElementById("npCover"),style=getComputedStyle(img);
     return img.naturalWidth>0 && style.filter==="none" && style.backgroundColor==="rgb(24, 25, 28)";
   });
   assert.ok(clearMark,"light mode backing must contrast the white mark");
   assert.equal(await p.locator("body").getAttribute("data-scheme"),"light");
   assert.equal(await p.locator('[data-color-mode="light"][aria-pressed="true"]').count(),2);
   const surfaces=()=>p.evaluate(()=>["--bg","--bg2","--panel","--panel2","--border"].map(key=>document.body.style.getPropertyValue(key)));
   let lastPalette=await surfaces();
   for(const [name,value] of Object.entries({indigo:"#2255ee",rose:"#fd33af",silver:"#999999",gold:"#ffde22",leaf:"#2caf40",jade:"#13dfa9",violet:"#8119ee",cyan:"#22DDEE",crimson:"#ff1010"})){
     await p.locator("#lookDock input[type=color]").evaluate((el,color)=>{
       el.value=color;el.dispatchEvent(new Event("input",{bubbles:true}));el.dispatchEvent(new Event("change",{bubbles:true}));
     },value);
     assert.equal(await p.locator("body").getAttribute("data-scene"),name);
     const next=await surfaces();
     assert.ok(next.every((color,i)=>color && color!==lastPalette[i]),name);
     lastPalette=next;
     await snap(name);
   }
   await p.reload();await p.waitForSelector("#launch",{state:"hidden"});
   assert.equal(await p.locator("body").getAttribute("data-scene"),"crimson");
   assert.equal(await p.locator("body").getAttribute("data-scheme"),"light");
   for(const [width,height] of [[640,500],[1024,710],[1440,900],[1920,1080]]){
     await p.setViewportSize({width,height});await p.evaluate(()=>switchView("home"));
     await audit();await snap("home"+width);
     await p.evaluate(()=>switchView("services"));await snap("settings"+width);
     assert.equal(await p.locator("#appearanceCard input").count(),1);
   }
   await p.setViewportSize({width:640,height:500});
   await p.evaluate(()=>switchView("home"));
   const glass=selector=>p.locator(selector).evaluate(node=>{
     const style=getComputedStyle(node);
     const canvas=document.createElement("canvas");
     const context=canvas.getContext("2d");
     context.fillStyle=style.backgroundColor;
     context.fillRect(0,0,1,1);
     return {blur:style.backdropFilter,alpha:context.getImageData(0,0,1,1).data[3]};
   });
   const checkScale=async selector=>{
     const metrics=await p.locator(selector).evaluate(el=>{
       const r=el.getBoundingClientRect();
       let zoom=1;
       for(let node=el;node;node=node.parentElement)zoom*=Number(getComputedStyle(node).zoom);
       return {zoom,fits:r.top>=0 && r.left>=0 && r.right<=innerWidth+1 && r.bottom<=innerHeight+1};
     });
     assert.deepEqual(metrics,{zoom:1.25,fits:true},selector);
   };
   for(const selector of ["#windowBar","#sidebar","#main","#playerBar"])await checkScale(selector);
   await p.evaluate(()=>trackMenu($(".track-card"),innerWidth-1,innerHeight-1));
   await checkScale("#trackMenu");
   await p.keyboard.press("Escape");
   for(const [button,panel] of [["#queueBtn","#queueDrawer"],["#eqBtn","#eqPanel"],["#shelfButton","#shelf"],["#lookShortcut","#lookDock"]]){
     await p.click(button);
     await p.waitForSelector(panel);
     assert.equal((await glass(panel)).blur,"blur(16px)",panel);
     await checkScale(panel);
     await p.keyboard.press("Escape");
     await p.waitForSelector(panel,{state:"hidden"});
   }
   await p.click("#lookShortcut");
   assert.deepEqual(await glass("#lookDock"),{blur:"blur(16px)",alpha:214});
   await p.evaluate(()=>document.body.classList.add("game-mode"));
   assert.deepEqual(await glass("#lookDock"),{blur:"none",alpha:255});
   await p.evaluate(()=>document.body.classList.remove("game-mode"));
   await p.keyboard.press("Escape");
   await p.evaluate(()=>showModal("<h3>Длинный список</h3>"+"<p>Запись плейлиста</p>".repeat(40)));
   const dialog=p.locator("#modalRoot .modal");
   await checkScale("#modalRoot .modal");
   assert.equal((await glass("#modalRoot .modal")).blur,"blur(16px)");
   const dialogLayout=await dialog.evaluate(el=>({
     scroll:el.scrollHeight>el.clientHeight,
     fits:el.getBoundingClientRect().top>=12&&el.getBoundingClientRect().bottom<=innerHeight-12
   }));
   assert.deepEqual(dialogLayout,{scroll:true,fits:true});
   await p.keyboard.press("Escape");
   await p.waitForSelector("#modalRoot",{state:"hidden"});
   await p.keyboard.press("Control+k");await p.waitForSelector("#view-search.active");
   await p.evaluate(()=>switchView("services"));
   await p.check("#coverBackground");
   const art=p.locator("#trackBackdrop img:last-child");
   assert.equal(await art.getAttribute("src"),"app-icon.svg");
   await p.reload();await p.waitForSelector("#launch",{state:"hidden"});
   assert.ok(await p.isChecked("#coverBackground"));
   await p.evaluate(()=>{
     switchView("services");
     state.current={id:"test",title:"Art",artist:"Test",local:true,cover:"print-3.jpg"};
     updateNowPlaying();
   });
   await p.waitForSelector('#trackBackdrop img:last-child[src="print-3.jpg"]');
   await p.waitForFunction(()=>$("#trackBackdrop").childElementCount===1);
   const before=await art.boundingBox();
   await p.evaluate(()=>$("#main").scrollTop=$("#main").scrollHeight);
   await p.waitForFunction(()=>$("#main").scrollTop>100);
   assert.deepEqual(await art.boundingBox(),before);
   await p.evaluate(()=>{state.current.cover="missing-cover.jpg";updateNowPlaying()});
   await p.waitForSelector('#trackBackdrop img:last-child[src="app-icon.svg"]');
   await p.evaluate(()=>{
     state.current.cover="print-2.jpg";updateNowPlaying();
     state.current.cover="print-5.jpg";updateNowPlaying();
   });
   await p.waitForSelector('#trackBackdrop img:last-child[src="print-5.jpg"]');
   assert.ok(await art.evaluate(img=>img.getAnimations().length>0));
   await p.waitForFunction(()=>$("#trackBackdrop").childElementCount===1);
   assert.equal(await art.getAttribute("src"),"print-5.jpg");
   await p.click("#deckToggle");
   await p.waitForSelector("#deckPreview");
   await checkScale("#deckPreview");
   assert.deepEqual(await glass("#deckPreview"),await glass("#playerBar"));
   assert.ok(await p.evaluate(()=>getComputedStyle($("#deckPreview")).borderRadius===getComputedStyle($("#playerBar")).borderRadius));
   await p.keyboard.press("Escape");
   await p.uncheck("#coverBackground");
   assert.ok(await art.isHidden());
   assert.deepEqual(errors,[]);
   console.log("Folio 4.2 passed: desktop/narrow screens, 10 palettes, reload, old profile, translucent panels, game mode, modal scrolling and Ctrl+K.");
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});

