"use strict";
// Real pointer, actual decoded local WAV, independent clocks. Provider tests use no network.
const {chromium}=require("playwright"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),{pathToFileURL}=require("node:url");
const root=path.resolve(__dirname,".."),baseline=process.argv.includes("--baseline");
const assetsRoot=baseline?path.join(root,"build/edition422/baseline"):root;
const out=path.join(root,"build/edition422/shell-check",baseline?"before":"after");
fs.mkdirSync(out,{recursive:true});
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.MACLOURIER_BROWSER,args:["--mute-audio"]});
  try {
    const p=await browser.newPage({viewport:{width:1366,height:768},reducedMotion:"reduce"});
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
    const snap=f=>p.screenshot({path:path.join(out,f+".png")});
    const capture=async(tag,width,height,light)=>{
      await p.setViewportSize({width,height});
      await p.evaluate(light=>{
        closeFs();
        if(light)$("#appearanceCard [data-color-mode=light]").click();
        else $("#appearanceCard [data-color-mode=dark]").click();
        switchView("search");$("#toasts").replaceChildren();
      },light);
      await p.waitForTimeout(130);
      await snap(tag+"-dock");
      await p.locator("#npCover").click();
      await p.waitForTimeout(240);
      await snap(tag+"-expanded");
      const first=await p.locator("#fsCover").boundingBox();
      const panel=await p.locator(".fs-inner").boundingBox();
      assert.ok(Math.abs(panel.x+panel.width/2-width/2)<1 && Math.abs(panel.y+panel.height/2-height/2)<1,"centered stage");
      if(baseline)return {cover:first.width};
      await p.locator("#fsQueueBtn").click();await p.waitForTimeout(200);
      await snap(tag+"-queue");
      const now=await p.evaluate(()=>{
        const cover=$("#fsCover").getBoundingClientRect(), panel=$(".fs-inner").getBoundingClientRect();
        const queue=$("#queueDrawer").getBoundingClientRect(),bar=$("#fsBar").getBoundingClientRect(),caption=$("#windowBar").getBoundingClientRect();
        const title=$("#fsTitle").getBoundingClientRect(), list=$("#queueList"), pop=$("#trackMenu"), drawer=$("#queueDrawer");
        const actions=$(".fs-actions").getBoundingClientRect();
        return {
          cover:cover.width, queueY:queue.top, queueHeight:queue.height,
          queueRows:list.querySelectorAll(".track-row").length,listHeight:list.getBoundingClientRect().height,
          title:$("#fsTitle").textContent, coverFits:cover.x>=panel.x&&cover.right<=panel.right,
          titleFits:title.x>=cover.right&&title.right<=panel.right,
          seekFits:bar.x>=cover.right&&bar.right<=panel.right&&bar.bottom<=queue.top,
          fits:panel.bottom<=innerHeight+1&&queue.bottom<=panel.bottom&&panel.top>=actions.bottom-1&&
            actions.top>=caption.top && actions.bottom<=caption.bottom &&
            Math.abs(actions.x+actions.width/2-innerWidth/2)<1 && Math.abs(actions.y+actions.height/2-caption.height/2)<1,
          onlyQueue:document.querySelectorAll("#queueDrawer").length===1 && drawer.parentElement===$("#fsQueueSlot")&&
            !drawer.closest("[inert]")&&pop.parentElement===$("#fsView"),
          paused:audio.paused && Math.abs(audio.currentTime)<.2
        };
      });
      assert.ok(now.cover<first.width,JSON.stringify({normal:first.width,queue:now.cover}));
      assert.ok(now.queueHeight>155&&now.queueRows===15&&now.listHeight>=97,JSON.stringify(now));
      for(const field of ["coverFits","titleFits","seekFits","fits","onlyQueue","paused"])assert.ok(now[field],field+JSON.stringify(now));
      // A short viewport may only show one full row. Exercise real wheel scrolling,
      // not scrollTop assignment, and verify hit testing on the final track.
      const queueBox=await p.locator("#queueList").boundingBox();
      await p.mouse.move(queueBox.x+queueBox.width/2,queueBox.y+queueBox.height/2);
      await p.mouse.wheel(0,2000);
      await p.waitForFunction(()=>{
        const list=$("#queueList"), last=list.querySelector(".track-row:last-child");
        if(!last || list.scrollTop<=0)return false;
        const view=list.getBoundingClientRect(), row=last.getBoundingClientRect();
        return row.top>=view.top-1 && row.bottom<=view.bottom+1 &&
          last.contains(document.elementFromPoint(row.left+row.width/2,row.top+row.height/2));
      });
      now.lastTrack=await p.locator("#queueList .track-row:last-child").getAttribute("data-idx");
      assert.equal(now.lastTrack,"14");
      await snap(tag+"-queue-end");
      await p.keyboard.press("Escape");
      await p.waitForFunction(()=>!$("#fsView").classList.contains("with-queue")&&!$("#fsView").classList.contains("hidden"));
      await p.keyboard.press("Escape");await p.waitForFunction(()=>$("#fsView").classList.contains("hidden"));
      assert.equal(await p.locator("#app #queueDrawer").count(),1);
      return {expanded:first.width,queue:now};
    };
    const results={};
    for(const [w,h,light] of [[640,500,false],[760,540,false],[1366,768,false],[1366,768,true],[1920,1080,true]]){
      const label=w+"-"+(light?"light":"dark");
      results[label]=await capture(label,w,h,light);
    }
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(out,"report.json"),JSON.stringify(results,null,2));
    console.log(JSON.stringify(results));
  }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});

