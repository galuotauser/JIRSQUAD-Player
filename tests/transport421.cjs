"use strict";
// Real pointer, actual decoded local WAV, independent clocks. Provider tests use no network.
const {chromium}=require("playwright"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),{pathToFileURL}=require("node:url");
const root=path.resolve(__dirname,".."),baseline=process.argv.includes("--baseline");
const assetsRoot=baseline?path.join(root,"build/edition421/baseline"):root;
const out=path.join(root,"build/edition421/seek-check",baseline?"before":"after");
fs.mkdirSync(out,{recursive:true});
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.MACLOURIER_BROWSER,args:["--mute-audio"]});
  try {
    const p=await browser.newPage({viewport:{width:1366,height:768},reducedMotion:"no-preference"});
    p.setDefaultTimeout(7500);
    const errors=[];
    p.on("pageerror",e=>errors.push(String(e)));
    await p.route(/^https?:/,r=>r.abort());
    await p.route("**/hls.min.js",r=>r.fulfill({path:path.join(root,"build/webview2-1.0.3856.49/hls.min.js")}));
    await p.goto(pathToFileURL(path.join(assetsRoot,"index.html")).href);
    await p.waitForSelector("#launch",{state:"detached"});
    await p.evaluate(()=>document.fonts.ready);
    await p.evaluate(()=>{
      const sampleRate=8000,n=sampleRate*18;
      const buffer=new ArrayBuffer(44+n*2), dv=new DataView(buffer);
      const put=(i,text)=>[...text].forEach((v,j)=>dv.setUint8(i+j,v.charCodeAt(0)));
      const u16=(i,v)=>dv.setUint16(i,v,true),u32=(i,v)=>dv.setUint32(i,v,true);
      put(0,"RIFF");u32(4,36+n*2);put(8,"WAVEfmt ");u32(16,16);u16(20,1);u16(22,1);
      u32(24,sampleRate);u32(28,sampleRate*2);u16(32,2);u16(34,16);put(36,"data");u32(40,n*2);
      const samples=new Int16Array(buffer,44);
      for(let i=0;i<samples.length;i++)samples[i]=Math.round(6000*Math.sin(i*Math.PI*2*72/sampleRate));
      const names=["Лунный прилив","Северный ветер","Линия","Медленный свет","Синяя комната","После дождя",
        "Горизонт","Иней","Утро над рекой","След","Отражение","Эхо","Тёплый шорох","Маяк","У края"];
      window.fixture=names.map((title,i)=>{
        const wav=new File([buffer],title+".wav",{type:"audio/wav"});
        const preview=URL.createObjectURL(wav);filesByUrl.set(preview,wav);
        return {source:"local",local:true,id:"transport"+i,title,artist:"Тестовые записи",duration:18,preview,cover:"print-"+(i%10+1)+".jpg"};
      });
      state.history=fixture.slice(0,9);state.liked=fixture.slice(9);
      renderUserLists();$("#toasts").replaceChildren();switchView("search");
      audio.muted=true;
      return playFromList(fixture,1,{paused:true,plain:true});
    });
    await p.waitForFunction(()=>audio.paused && audio.readyState>=2 && audio.duration===18);
    const measure=selector=>p.locator(selector).evaluate(node=>{
      const rail=node.querySelector(".transport-rail"),fragment=rail?.querySelector("i");
      return {time:audio.currentTime,paused:audio.paused,duration:audio.duration,playing:state.playing,
        value:+node.getAttribute("aria-valuenow"),label:node.id==="waveBar"?$("#curTime").textContent:$("#fsCur").textContent,
        fill:fragment?fragment.getBoundingClientRect().width/rail.getBoundingClientRect().width:null,
        exact:Number(node.style.getPropertyValue("--seek-ratio"))};
    });
    const pos=async(sel,ratio)=>{
      const rect=await p.locator(baseline?sel:sel+" .transport-rail").boundingBox();
      return {x:rect.x+rect.width*ratio,y:rect.y+rect.height/2};
    };
    const click=async(sel,ratio)=>{const a=await pos(sel,ratio);await p.mouse.click(a.x,a.y)};
    const near=(a,b,tol=.045)=>Math.abs(a-b)<tol;
    await p.waitForTimeout(420);await p.screenshot({path:path.join(out,"Search.png")});
    const result={};
    if(baseline){
      await click("#waveBar",.75);await p.waitForTimeout(360);
      result.dock=await measure("#waveBar");
      await p.evaluate(()=>openFs());await p.waitForTimeout(420);
      await click("#fsBar",.35);await p.waitForTimeout(360);
      result.fullscreen=await measure("#fsBar");
      assert.ok(near(result.dock.time,13.5,.1)&&result.dock.paused&&result.dock.value!==75,"baseline regression missing");
      assert.ok(near(result.fullscreen.time,6.3,.1)&&result.fullscreen.value!==35);
    }else{
      const a=await pos("#waveBar",.23),b=await pos("#waveBar",.75);
      await p.mouse.move(a.x,a.y);await p.mouse.down();await p.mouse.move(b.x,b.y,{steps:5});
      result.drag=await measure("#waveBar");
      assert.ok(result.drag.paused&&near(result.drag.time,0)&&near(result.drag.exact,.75,.007)&&result.drag.value===75,result.drag);
      await p.screenshot({path:path.join(out,"Progress.png"),clip:{x:445,y:668,width:475,height:95}});
      await p.mouse.up();
      result.dock=await measure("#waveBar");
      assert.ok(result.dock.paused&&!result.dock.playing&&near(result.dock.time,13.5,.08)&&near(result.dock.fill,.75,.015)&&result.dock.label==="0:13",result.dock);
      await p.evaluate(()=>openFs());await p.waitForTimeout(440);
      await click("#fsBar",.35);
      result.fullscreen=await measure("#fsBar");
      assert.ok(result.fullscreen.paused&&!result.fullscreen.playing&&near(result.fullscreen.time,6.3,.08)&&near(result.fullscreen.fill,.35,.015)&&result.fullscreen.label==="0:06",result.fullscreen);
      await p.locator("#fsBar").press("Home");await p.locator("#fsBar").press("ArrowRight");
      result.keys=await measure("#fsBar");
      assert.ok(result.keys.paused&&near(result.keys.time,5,.055)&&result.keys.label==="0:05",result.keys);
      await p.locator("#fsBar").press("End");await p.waitForTimeout(200);
      result.end=await measure("#fsBar");assert.ok(result.end.paused&&result.end.time>17.9&&await p.evaluate(()=>state.currentIdx===1));
      await p.locator("#fsBar").press("ArrowLeft");
      const resume=await measure("#fsBar");
      await p.locator("#fsPlayBtn").click();await p.waitForTimeout(260);
      result.resume=await measure("#fsBar");
      assert.ok(!result.resume.paused&&result.resume.time>resume.time&&result.resume.time<resume.time+.8,result.resume);
      await p.locator("#fsPlayBtn").click();
      await p.evaluate(()=>closeFs());
      await p.keyboard.press("Control+k");await p.keyboard.press("Tab");
      await p.evaluate(()=>$("#appearanceCard [data-color-mode=light]").click());
      await p.waitForTimeout(430);await p.screenshot({path:path.join(out,"Search-light.png")});
      await p.setViewportSize({width:640,height:500});
      await p.waitForTimeout(150);await p.screenshot({path:path.join(out,"Search-640.png")});
      result.layout=await p.evaluate(()=>({
        overflow:$("#windowBar").scrollWidth>$("#windowBar").clientWidth+2||$("#main").scrollWidth>$("#main").clientWidth+2,
        readable:$("#searchStart .search-group .tr-main").offsetWidth>100,
        active:!!$("#searchStart .track-row.playing .np-ind svg"),
        highlight:getComputedStyle($("#searchStart .track-row.playing")).boxShadow,
        noFill:getComputedStyle($("#searchStart .track-row.playing")).backgroundColor==="rgba(0, 0, 0, 0)",
        outline:getComputedStyle($("#searchStart .track-row.playing")).outlineStyle==="solid" &&
          getComputedStyle($("#searchStart .track-row.playing")).outlineColor===getComputedStyle($("#searchStart .np-ind")).color,
        recent:$("#searchStart .search-group").querySelectorAll(".track-row").length,
        saved:$("#savedHeading").parentElement.parentElement.querySelectorAll(".track-row").length
      }));
      assert.deepEqual(result.layout,{overflow:false,readable:true,active:true,highlight:"none",noFill:true,outline:true,recent:9,saved:6});
      result.mockSdk=await p.evaluate(async()=>{
        const calls=[];
        const wait=new Map();
        state.sdkActive=true;state.spotifyPlayer={seek:ms=>new Promise((resolve,reject)=>{calls.push(ms);wait.set(ms,{resolve,reject})})};
        sdkProg={pos:3000,dur:18000,ts:Date.now(),paused:true};
        seekToRatio(.72);seekToRatio(.50);
        updateSpotifyProgress(3100,18000,true);
        const mid={pos:getProgress().cur,attribute:$("#waveBar").getAttribute("aria-valuenow"),calls:[...calls]};
        wait.get(12960).resolve();await new Promise(r=>setTimeout(r,0));
        wait.get(9000).resolve();await new Promise(r=>setTimeout(r,0));
        updateSpotifyProgress(3100,18000,true);
        const settled={pos:getProgress().cur,attribute:$("#waveBar").getAttribute("aria-valuenow"),calls:[...calls]};
        seekToRatio(.33);wait.get(5940).reject(Error("isolated failure"));
        await new Promise(r=>setTimeout(r,0));
        return {mid,settled,rollback:getProgress().cur,paused:sdkProg.paused};
      });
      assert.deepEqual(result.mockSdk,{mid:{pos:9,attribute:"50",calls:[12960]},
        settled:{pos:9,attribute:"50",calls:[12960,9000]},rollback:9,paused:true});
    }
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(out,"report.json"),JSON.stringify(result,null,2));
    console.log(JSON.stringify(result));
  }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});

