"use strict";
// Local-only QA. Fresh browser context + mute upstream of the output device;
// the player's graph still sees a real, decoded, low-band PCM signal.
const {chromium}=require("playwright");
const assert=require("node:assert/strict");
const path=require("node:path"),fs=require("node:fs");
const {pathToFileURL}=require("node:url");
const root=path.resolve(__dirname,"..");
const out=path.join(root,"build/edition422/score-check");
fs.mkdirSync(out,{recursive:true});
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.MACLOURIER_BROWSER,args:["--mute-audio"]});
  try{
    const p=await browser.newPage({viewport:{width:1366,height:768}});
    p.setDefaultTimeout(7500);
    const errors=[];
    p.on("pageerror",e=>errors.push(String(e)));
    await p.route(/^https?:/,r=>r.abort());
    await p.route("**/hls.min.js",r=>r.fulfill({path:path.join(root,"build/webview2-1.0.3856.49/hls.min.js")}));
    await p.goto(pathToFileURL(path.join(root,"index.html")).href);
    await p.waitForSelector("#launch",{state:"detached"});
    await p.evaluate(()=>document.fonts.ready);
    await p.evaluate(()=>{
      const sampleRate=44100,n=sampleRate*18;
      const bytes=new ArrayBuffer(44+n*2), dv=new DataView(bytes);
      const put=(i,text)=>[...text].forEach((v,j)=>dv.setUint8(i+j,v.charCodeAt(0)));
      const u16=(i,v)=>dv.setUint16(i,v,true),u32=(i,v)=>dv.setUint32(i,v,true);
      put(0,"RIFF");u32(4,36+n*2);put(8,"WAVEfmt ");u32(16,16);u16(20,1);u16(22,1);
      u32(24,sampleRate);u32(28,sampleRate*2);u16(32,2);u16(34,16);put(36,"data");u32(40,n*2);
      const wave=new Int16Array(bytes,44);
      for(let i=0;i<n;i++){
        const t=i/sampleRate;
        wave[i]=Math.round(23500*Math.sin(2*Math.PI*72*t)*Math.exp(-20*(t%.4)));
      }
      window.testTracks=["Лунный прилив","Северный ветер","Линия"].map((title,i)=>{
        const file=new File([bytes],title+".wav",{type:"audio/wav"});
        const preview=URL.createObjectURL(file);filesByUrl.set(preview,file);
        return {source:"local",local:true,id:"score"+i,title,artist:"Сигнал",cover:"print-"+(i+2)+".jpg",
          duration:18,preview};
      });
      return playFromList(testTracks,0);
    });
    await p.waitForFunction(()=>state.playing && !audio.paused && audio.currentTime>0 && Score.stats().energy>.28);
    assert.ok(await p.evaluate(()=>{
      const photo=document.querySelector(".wave-photos");
      return getComputedStyle(photo).transform==="none" &&
        !document.querySelector(".wave-sky :is(.score-light,.score-reflection)");
    }),"The home photo stays still during bass peaks");
    await p.evaluate(()=>openFs());
    await p.waitForFunction(()=>!$("#fsSpectrum").hidden && Score.stats().energy>.36);
    await p.waitForTimeout(475);
    const frames=await p.evaluate(async()=>{
      const intervals=[];
      let peak=0,glow=0,first=audio.currentTime,previous=await new Promise(requestAnimationFrame);
      for(let i=0;i<120;i++){
        const now=await new Promise(requestAnimationFrame);
        intervals.push(now-previous);previous=now;
        peak=Math.max(peak,+$("#fsArt").style.transform.match(/scale\(([\d.]+)/)?.[1]||0);
        glow=Math.max(glow,+$(".fs-art-stage .score-light").style.opacity);
      }
      const pct=q=>+intervals.slice().sort((a,b)=>a-b)[Math.floor(q*intervals.length)].toFixed(2);
      return {duration:audio.currentTime-first,frames:intervals.length,medianMs:pct(.5),p95Ms:pct(.95),
        over25ms:intervals.filter(d=>d>25).length,peak,glow,economy:Score.stats().economy};
    });
    console.log("Actual WAV + fullscreen",frames);
    assert.ok(frames.duration>0 && frames.peak>1.003 && frames.peak<=1.012 && frames.glow>0);
    const direction=await p.evaluate(async()=>{
      const first=()=>$("#fsCover").getAnimations().map(anim=>anim.effect.getKeyframes()[0].translate).find(Boolean);
      $("#fsNextBtn").click();await Promise.resolve();
      const f=first(),forwardLabel=$("#fsTitle").textContent;
      await new Promise(requestAnimationFrame);
      $("#fsPrevBtn").click();await Promise.resolve();
      const b=first(),backLabel=$("#fsTitle").textContent;
      return {f,b,forwardLabel,backLabel,echoes:document.querySelectorAll(".score-echo").length};
    });
    console.log("Directional reversal",direction);
    assert.ok(parseFloat(direction.f)>0 && parseFloat(direction.b)<0);
    assert.equal(direction.forwardLabel,"Северный ветер");
    assert.equal(direction.backLabel,"Лунный прилив");
    assert.ok(direction.echoes<=1);
    await p.waitForFunction(()=>!audio.paused && audio.currentTime>.25 && state.currentIdx===0);
    const reverse=await p.evaluate(async()=>{
      const frame=()=>new Promise(requestAnimationFrame);
      closeFs();await frame();await frame();
      const ghost=$(".score-flight-cover")?.getBoundingClientRect();
      openFs();
      const during=$(".score-flight-cover")?.getBoundingClientRect();
      const jump=ghost&&during?Math.max(Math.abs(ghost.left-during.left),Math.abs(ghost.top-during.top),
        Math.abs(ghost.width-during.width)):null;
      return {house:!!ghost&&!!during,from:ghost?.width,during:during?.width,jump,
        controls:!$("#fsView").classList.contains("hidden")};
    });
    console.log("Stage interrupted",reverse);
    assert.ok(reverse.house&&reverse.controls&&reverse.during>0&&reverse.jump<1);
    await p.waitForTimeout(560);
    const vis=await p.evaluate(async()=>{
      const suspend=()=>window.dispatchEvent(new CustomEvent("maclourier:visibility",{detail:false}));
      const restore=()=>window.dispatchEvent(new CustomEvent("maclourier:visibility",{detail:true}));
      suspend();const first=audio.currentTime;
      await new Promise(r=>setTimeout(r,290));
      const suspended={...Score.stats(),raf:vizFrame,clockDelta:audio.currentTime-first,paused:audio.paused};
      restore();return suspended;
    });
    console.log("Window hidden",vis);
    assert.ok(vis.sleeping&&!vis.paused&&vis.clockDelta>0&&vis.raf===0&&vis.energy===0&&vis.animations===0);
    await p.waitForFunction(()=>!Score.stats().sleeping && Score.stats().energy>.32);
    await p.evaluate(()=>audio.pause());
    await p.waitForTimeout(430);
    const idle=await p.evaluate(()=>({...Score.stats(),remaining:$$(".score-echo,.score-glint").length,
      cover:$("#fsArt").style.transform,aurora:+$(".fs-art-stage .score-light").style.opacity}));
    console.log("Idle",idle);
    assert.ok(!idle.animations&&!idle.energy&&!idle.remaining&&!idle.cover&&!idle.aurora);
    const nav=await p.evaluate(()=>{
      closeFs();switchView("library");switchView("home");
      const pageAnims=$("#view-home").getAnimations().length;
      $("#queueBtn").click();moveQueueItem(0,2);
      const rows=$$("#queueList .track-row").filter(n=>n.getAnimations().some(a=>a.effect.getKeyframes().some(k=>k.translate))).length;
      $("#queueBtn").click();return {pageAnims,rows,idx:state.currentIdx};
    });
    console.log("Navigation and queue",nav);
    assert.ok(nav.pageAnims>=1 && (frames.economy || nav.rows>=2) && nav.idx===2);
    // Controlled timestamps test both branches of the frame-pressure governor.
    // These are NOT display timings. Measured rAF statistics are in frames above.
    const simulated=await p.evaluate(()=>{
      Score.reset();
      let draws=0;
      for(let i=1;i<=80;i++)Score.sample(i*40);
      const saver=Score.stats().economy&&document.body.classList.contains("score-economy");
      for(let i=1;i<=120;i++)if(Score.sample(3200+i*(1000/120)))draws++;
      const stillSaving=Score.stats().economy;
      for(let i=1;i<=360;i++)Score.sample(4200+i*(1000/60));
      const recovered=!Score.stats().economy&&!document.body.classList.contains("score-economy");
      Score.reset();
      return {saver,draws,stillSaving,recovered};
    });
    console.log("Simulated pressure, recovery",simulated);
    assert.ok(simulated.saver && simulated.stillSaving && simulated.recovered);
    assert.ok(simulated.draws>=23 && simulated.draws<=25);
    await p.emulateMedia({reducedMotion:"reduce"});
    const reduce=await p.evaluate(async()=>{
      openFs();switchView("library");switchView("home");
      state.current=testTracks[1];updateNowPlaying(-1);
      await new Promise(requestAnimationFrame);
      return {...Score.stats(),cursor:$("#fsCover").getAnimations().length,ghosts:$$(".score-echo,.score-glint").length};
    });
    console.log("Reduced",reduce);
    assert.ok(!reduce.animations && !reduce.cursor && !reduce.ghosts);
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(out,"report.json"),JSON.stringify({frames,direction,reverse,vis,idle,nav,simulated,reduce,errors},null,2));
    console.log("PASS local audio, motion reversal, queue, minimized and reduced-motion states");
  }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
