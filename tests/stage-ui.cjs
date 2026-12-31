"use strict";
const {chromium}=require("playwright");
const assert=require("node:assert/strict");
const path=require("node:path");
const fs=require("node:fs");
const {pathToFileURL}=require("node:url");
const root=path.resolve(__dirname,"..");
const out=path.resolve(process.env.STAGE_EVIDENCE || ".omo/evidence/stage");
fs.mkdirSync(out,{recursive:true});
async function run(){
  const browser=await chromium.launch({executablePath:process.env.MACLOURIER_BROWSER || undefined,args:["--mute-audio"]});
  try{
    const p=await browser.newPage({viewport:{width:1366,height:768}});
    const errors=[];
    p.on("pageerror",e=>errors.push(e.message));
    p.setDefaultTimeout(4500);
    await p.route(/^https?:/,r=>r.abort());
    await p.route("**/hls.min.js",r=>r.fulfill({path:path.join(root,"build/webview2-1.0.3856.49/hls.min.js")}));
    await p.addInitScript(()=>{
      localStorage.setItem("nw_ui",JSON.stringify({motion:"on",theme:"dynamic"}));
      window.started=[];
      document.addEventListener("animationstart",e=>window.started.push(e.animationName));
    });
    await p.goto(pathToFileURL(path.join(root,"index.html")).href);
    await p.waitForSelector("#launch",{state:"detached"});
    assert.ok(await p.evaluate(()=>started.includes("mark-arrive") && started.includes("mark-release")));
    console.log("PASS launch spring and release");
    await p.evaluate(()=>{
      state.current={...DEMO[0],title:"Обратная сторона Луны",artist:"Северный ветер",cover:"print-2.jpg"};
      updateNowPlaying();
      openFs();
      document.querySelector("#toasts").replaceChildren();
    });
    const snap=async label=>{
      await p.evaluate(async()=>Promise.all(document.querySelector("#fsView").getAnimations({subtree:true})
        .filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{}))));
      await p.screenshot({path:path.join(out,label+".png")});
    };
    await p.evaluate(()=>{
      ensureEqGraph();
      const tone=eqCtx.createOscillator();
      tone.type="sawtooth";
      tone.frequency.value=220;
      tone.connect(eqInputGain);
      tone.start();
      window.testTone=tone;
      state.playing=true;
      restartVisuals();
    });
    await p.waitForFunction(()=>{
      const c=document.querySelector("#fsSpectrum");
      return !c.hidden && c.getContext("2d").getImageData(0,8,c.width,1).data.some(x=>x>0);
    });
    await snap("spectrum");
    await p.click("#fsSpectrumBtn");
    assert.equal(await p.isVisible("#fsSpectrum"),false);
    await p.click("#fsSpectrumBtn");
    await p.evaluate(()=>{testTone.stop();state.playing=false;restartVisuals();});
    console.log("PASS spectrum toggle with Web Audio tone through player EQ and analyser");
    for(const [width,height] of [[1366,768],[640,500],[980,700]]){
      await p.setViewportSize({width,height});
      await p.click("#fsFocusBtn");
      assert.equal(await p.isVisible("#fsPlayBtn"),false);
      await snap("cover-"+width);
      assert.ok(await p.evaluate(()=>document.querySelector("#fsArt").getBoundingClientRect().top >
        document.querySelector(".fs-actions").getBoundingClientRect().bottom),"cover clears toolbar");
      await p.click("#fsLyricsBtn");
      await p.setInputFiles("#lyricFile",{name:"demo.lrc",mimeType:"text/plain",
        buffer:Buffer.from("[00:00]Ветер идёт по воде\n[00:04]И отражения дрожат\n[00:08]Как будто город вдалеке\n[00:12]Решил вернуться назад")});
      await p.click("#lyricLater");
      assert.equal(await p.textContent("#lyricReset"),"+0,25 с");
      await p.click("#lyricReset");
      assert.equal(await p.textContent(".lyricLine[aria-current]"),"Ветер идёт по воде");
      await snap("lyrics-"+width);
      for(const selector of ["#lyricOpen","#lyricLater","#fsCloseBtn","#fsArt","#fsPlayBtn","#fsBar"]){
        const box=await p.locator(selector).boundingBox();
        assert.ok(box && box.x>=0 && box.y>=0 && box.x+box.width<=width && box.y+box.height<=height,
          selector+" "+JSON.stringify(box));
      }
      await p.click("#fsLyricsBtn");
      await snap("player-"+width);
      console.log("PASS cover, player, imported LRC, timing, controls",width,height);
    }
    await p.emulateMedia({reducedMotion:"reduce"});
    assert.equal(await p.isVisible("#fsSpectrumBtn"),false);
    await p.click("#fsCloseBtn");
    assert.equal(await p.isVisible("#fsView"),false);
    assert.deepEqual(errors,[]);
    console.log("PASS reduced motion, close, no uncaught errors");
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
