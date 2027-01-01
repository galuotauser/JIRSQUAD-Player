"use strict";
// Exercise the real renderer and queue with deterministic catalogue responses.
const {chromium}=require("playwright"),assert=require("node:assert/strict");
const {pathToFileURL}=require("node:url"),path=require("node:path");
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.MACLOURIER_BROWSER,args:["--mute-audio"]});
  try{
    const page=await browser.newPage({reducedMotion:"reduce"});
    const errors=[];
    page.on("pageerror",e=>errors.push(e.stack));
    page.setDefaultTimeout(5000);
    await page.route(/^https?:/,r=>r.abort());
    await page.addInitScript(()=>{
      localStorage.nw_ui=JSON.stringify({waveOnline:false,autoFull:true,tray:false});
      window.requests=[];
      let receive;
      window.chrome.webview={
        addEventListener:(name,fn)=>{receive??=fn;},
        postMessage:({op,id,args})=>{
          const artist="Контур";
          requests.push([op,args.query||args.kind||""]);
          const sc=(id,title,artistName=artist)=>({id,title,artist:artistName,duration_ms:180000});
          let result={},delay=0,error;
          if(op==="sc.trends")result={status:"unavailable",tracks:[]};
          else if(op==="catalog" && args.kind==="apple"){
            delay=40;
            result={results:["Лёд","Маяк"].map((trackName,i)=>({trackId:i,artistName:artist,trackName,trackTimeMillis:180000}))};
          }else if(op==="riff.search"){
            delay=15;
            result=[{artist,title:"Свет",source:"youtubeMusic",id:"youtubeMusic:abcdefghijk",riffId:"abcdefghijk",duration:180}];
          }else if(op==="sc.search")result={ok:true,tracks:[sc(1,"Лёд"),sc(2,"Редкая запись")]};
          else if(op==="sc.related"){
            delay=60;
            result=[sc(3,"Полюс","Чужой"),sc(4,"Ночь","Туман"),sc(5,"Лёд")];
          }else if(op==="spotify.api"){
            result={status:200,data:{tracks:{items:[{id:"s".repeat(22),name:"Море",artists:[{name:artist}],duration_ms:180000}]}}};
          }else if(op==="audio.search")error="offline";
          setTimeout(()=>receive({data:{id,result,error}}),delay);
        }
      };
    });
    await page.goto(pathToFileURL(path.resolve("index.html")).href);
    await page.waitForSelector("#launch",{state:"detached"});
    const search=await page.evaluate(async()=>{
      remote.account=remote.connected=true;
      await doSearch("Контур");
      return state.lists.searchView.map(t=>[t.title,t.source]);
    });
    assert.deepEqual(search,[["Море","spotify"],["Лёд","apple"],["Свет","youtubeMusic"],["Маяк","apple"],["Редкая запись","soundcloud"]]);
    await page.evaluate(()=>{
      window.seed={source:"soundcloud",id:"sc10",artist:"Контур",title:"Полюс",duration:180};
      state.history=[seed];
      state.lists.search=[];
      uiSettings.waveOnline=true;
      rebuildWave();
    });
    await page.waitForFunction(()=>!discoveryPending && state.lists.wave.some(t=>t.source==="apple"));
    const sources=await page.evaluate(()=>state.lists.wave.map(t=>t.source));
    assert.ok(sources.includes("soundcloud") && sources.some(s=>s==="spotify"||s==="youtubeMusic"));
    await page.evaluate(()=>{
      // Avoid any stream lookups. The offline playback tests cover actual audio.
      startRecording=async()=>true;
      state.lists.wave=[{...seed,id:"sc91",title:"Из волны"}];
      state.lists.search=[{...seed,id:"sc92",title:"Из поиска"}];
      clearDiscovery();
      Listening.action("listen-radio",seed);
    });
    await page.waitForFunction(()=>!discoveryBusy && state.queue.some(t=>t.title==="Ночь") && state.queue.some(t=>t.source==="spotify"));
    const titles=await page.evaluate(()=>state.queue.map(t=>t.title));
    assert.equal(titles[0],"Полюс");
    assert.equal(new Set(titles).size,titles.length);
    assert.deepEqual(titles.slice(1).sort(),["Маяк","Лёд","Ночь","Свет","Море"].sort());
    assert.equal(await page.locator("#radioRows .track-row").count(),titles.length);
    await page.evaluate(()=>{
      clearDiscovery();
      Listening.action("listen-radio",seed);
      state.queue.push({...seed,id:"sc93",title:"Вручную"});
    });
    await page.waitForFunction(()=>!discoveryBusy);
    assert.deepEqual(await page.evaluate(()=>state.queue.map(t=>t.title)),["Полюс","Вручную"]);
    assert.deepEqual(await page.evaluate(async()=>{
      clearDiscovery();
      requests.length=0;
      const privateSeed={source:"spotify",artist:"Контур",title:"Личная запись",id:"spPrivate"};
      await new Promise(resolve=>collectGroups([privateSeed],()=>true,(_,done)=>{if(done)resolve();}));
      return requests.map(([op])=>op);
    }),["spotify.api"]);
    assert.deepEqual(errors,[]);
    console.log("PASS mixed search, discovery, radio isolation, stale responses and queue edits");
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
