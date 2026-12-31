"use strict";
// Offline visual/interaction QA through the real transport controls (no live profile).
const {chromium}=require("playwright");
const assert=require("node:assert/strict");
const path=require("node:path"),fs=require("node:fs"),{pathToFileURL}=require("node:url");
const root=path.resolve(__dirname,".."),out=path.join(root,"build/edition422/motion-lab");
fs.mkdirSync(out,{recursive:true});
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.MACLOURIER_BROWSER,args:["--mute-audio"]});
  try{
    const p=await browser.newPage({viewport:{width:1120,height:760}});
    p.setDefaultTimeout(7500);
    const errors=[];
    p.on("pageerror",err=>errors.push(String(err)));
    await p.route(/^https?:/,route=>route.abort());
    await p.route("**/hls.min.js",route=>route.fulfill({path:path.join(root,"build/webview2-1.0.3856.49/hls.min.js")}));
    await p.goto(pathToFileURL(path.join(root,"index.html")).href);
    await p.waitForSelector("#launch",{state:"detached"});
    await p.evaluate(()=>document.fonts.ready);
    const covers=["print-2.jpg","print-5.jpg","print-4.jpg"].map(name=>
      "data:image/jpeg;base64,"+fs.readFileSync(path.join(root,name)).toString("base64"));
    await p.evaluate(async covers=>{
      const sampleRate=44100,n=sampleRate*18,bytes=new ArrayBuffer(44+n*2), dv=new DataView(bytes);
      const put=(i,text)=>[...text].forEach((v,j)=>dv.setUint8(i+j,v.charCodeAt(0)));
      const u16=(i,v)=>dv.setUint16(i,v,true),u32=(i,v)=>dv.setUint32(i,v,true);
      put(0,"RIFF");u32(4,36+n*2);put(8,"WAVEfmt ");u32(16,16);u16(20,1);u16(22,1);
      u32(24,sampleRate);u32(28,sampleRate*2);u16(32,2);u16(34,16);put(36,"data");u32(40,n*2);
      const wave=new Int16Array(bytes,44);
      for(let i=0;i<n;i++)wave[i]=Math.round(14000*Math.sin(2*Math.PI*72*i/sampleRate));
      window.labTracks=["Лунный прилив","Северный ветер","Линия"].map((title,i)=>{
        const file=new File([bytes],title+".wav",{type:"audio/wav"});
        const preview=URL.createObjectURL(file);filesByUrl.set(preview,file);
        return {source:"local",local:true,id:"motion-lab-"+i,title,artist:"Сигнал",cover:covers[i],
          duration:18,preview};
      });
      const decode=document.createElement("img");
      decode.src=covers[0];await decode.decode();
      await playFromList(labTracks,0);
      await $("#npCover").decode();
      window.labInspect=()=>{
        const portal=$(".score-flight"),cover=$(".score-flight-cover");
        const bounds=node=>node?Object.fromEntries(["x","y","width","height"]
          .map(k=>[k,+node.getBoundingClientRect()[k].toFixed(3)])):null;
        const anim=node=>node?.getAnimations()[0]?.effect.getTiming();
        const style=(node,name)=>node ? getComputedStyle(node)[name] : null;
        const full=$("#fsView"), canv=$(".score-flight-pixels");
        const queue=full.classList.contains("with-queue"), open=!full.classList.contains("hidden");
        return {state:queue?"queue":open?"expanded":"compact",scheme:document.body.dataset.scheme,
          flight:portal?.dataset.stage,layers:$$(".score-flight").length,
          canvases:$$(".score-flight-pixels").length,shades:$$(".score-flight-ink").length,
          paint:bounds(cover),
          liveArt:bounds($(open?"#fsCover":"#npCover")),
          coverDuration:anim(cover)?.duration,curve:anim(cover)?.easing,
          owner:$("#queueDrawer").parentElement.id,expanded:$("#fsQueueBtn").getAttribute("aria-expanded"),
          masked:$$(".score-flight-masked").map(el=>el.id),
          title:$("#fsTitle").textContent,focused:document.activeElement?.id,
          plane:portal?.getAnimations({subtree:true}).length||0,
          artTailOpacity:+style($(".score-flight-cover > .score-flight-tail"),"opacity"),
          coverFilter:style(canv,"filter"),
          titleFilter:style($("#fsTitle"),"filter"),glyphFilter:style($("#fsQueueBtn svg"),"filter")};
      };
      window.labClock=ms=>{
        for(const a of $(".score-flight")?.getAnimations({subtree:true})||[]){
          a.pause();a.currentTime=ms;
        }
        return labInspect();
      };
      window.labPaintProof=()=>{
        const src=$("#npCover"),flight=$(".score-flight-pixels");
        const c=document.createElement("canvas");
        c.width=flight.width;c.height=flight.height;
        const edge=Math.min(src.naturalWidth,src.naturalHeight);
        c.getContext("2d").drawImage(src,(src.naturalWidth-edge)/2,
          (src.naturalHeight-edge)/2,edge,edge,0,0,c.width,c.height);
        return {exactPixels:c.toDataURL()===flight.toDataURL(),dimensions:[c.width,c.height],cover:src.src.startsWith("data:image/")};
      };
    },covers);
    await p.waitForFunction(()=>state.playing && !audio.paused && audio.currentTime>0 && $("#npCover").naturalWidth>100);
    await p.evaluate(()=>audio.pause());
    await p.waitForTimeout(425);
    // Let the browser-only native-tray fallback expire before visual evidence.
    await p.waitForFunction(()=>!$('#toasts').childElementCount);
    const check=()=>p.evaluate(()=>labInspect());
    const clock=ms=>p.evaluate(ms=>labClock(ms),ms);
    const snap=name=>p.screenshot({path:path.join(out,name+".png")});
    const clean=()=>p.waitForFunction(()=>!$(".score-flight,.score-flight-masked"));
    const settle=async()=>{
      await p.evaluate(()=>{
        for(const a of $(".score-flight")?.getAnimations({subtree:true})||[])a.finish();
      });
      await clean();
    };
    const close=(a,b,tol=1)=>["x","y","width","height"].every(k=>Math.abs(a[k]-b[k])<tol);
    const single=(s,state,duration)=>{
      assert.equal(s.state,state);
      assert.equal(s.canvases,1);assert.equal(s.shades,0);assert.equal(s.layers,1);
      assert.equal(s.coverDuration,duration);
      assert.equal(s.curve,"cubic-bezier(0.22, 0.8, 0.22, 1)");
      for(const field of ["coverFilter","titleFilter","glyphFilter"])assert.equal(s[field],"none");
    };
    const compact=await check();
    assert.equal(compact.state,"compact");assert.equal(compact.canvases,0);
    await snap("01-compact");
    const open=await p.evaluate(()=>{$("#npCover").click();return labClock(0);});
    console.log("Open",open.flight,open.coverDuration,open.paint,open.liveArt);
    single(open,"expanded",380);assert.ok(close(open.paint,compact.liveArt));
    assert.deepEqual(open.masked.sort(),["fsArt","npCover"]);
    const pixels=await p.evaluate(()=>labPaintProof());
    assert.ok(pixels.cover && pixels.exactPixels && pixels.dimensions[0]>compact.liveArt.width);
    const open80=await clock(80);
    assert.ok(open80.artTailOpacity>.35);
    await snap("02-open-080");
    const open180=await clock(180);await snap("03-open-180");
    await settle();await snap("04-expanded");
    const expanded=await check();
    assert.equal(expanded.focused,"fsCloseBtn");assert.equal(expanded.masked.length,0);
    const enterQueue=await p.evaluate(()=>{$("#fsQueueBtn").click();return labClock(0);});
    single(enterQueue,"queue",340);
    assert.ok(close(enterQueue.paint,expanded.liveArt));
    assert.equal(enterQueue.owner,"fsQueueSlot");assert.equal(enterQueue.expanded,"true");
    const enterQueue115=await clock(115);
    await snap("05-queue-115");
    assert.ok(enterQueue115.paint.width<expanded.liveArt.width);
    await settle();await snap("06-queue");
    const queue=await check();
    assert.equal(queue.layers,0);assert.ok(queue.liveArt.width<expanded.liveArt.width*.85);
    await p.keyboard.press("Escape");
    const exitQueue=await clock(0);
    single(exitQueue,"expanded",300);
    await settle();
    const rapid=await p.evaluate(()=>{
      const track=()=>{
        const pose=labClock(180),canvas=$(".score-flight-pixels");
        return {pose,canvas};
      };
      $("#fsQueueBtn").click();let a=track();
      $("#fsQueueBtn").click();
      const reverseQueue={previous:a.pose,after:labClock(0),reused:a.canvas===$(".score-flight-pixels")};
      a=track();$("#fsCloseBtn").click();
      const collapse={previous:a.pose,after:labClock(0),reused:a.canvas===$(".score-flight-pixels")};
      a=track();$("#npCover").click();
      const reopen={previous:a.pose,after:labClock(0),reused:a.canvas===$(".score-flight-pixels")};
      return {reverseQueue,collapse,reopen};
    });
    for(const [name,r] of Object.entries(rapid)){
      assert.ok(r.reused,name+" allocates another cover");
      assert.ok(close(r.after.paint,r.previous.paint,.4),name+" cover discontinuity");
    }
    single(rapid.reverseQueue.after,"expanded",300);
    single(rapid.collapse.after,"compact",320);
    single(rapid.reopen.after,"expanded",380);
    await clock(105);await snap("07-reopened-105");await settle();
    const alternate=await p.evaluate(()=>{
      const pending=Score.stageStart("queue");
      Score.cancelStage();Score.stageFinish(pending);
      const invalidated=!$(".score-flight,.score-flight-masked");
      $("#fsQueueBtn").click();labClock(104);$("#fsFocusBtn").click();
      const artOnly={...labInspect(),only:$("#fsView").classList.contains("cover-only")};
      $("#fsFocusBtn").click();
      $("#fsQueueBtn").click();labClock(92);$("#fsLyricsBtn").click();
      const lyrics={...labInspect(),reading:$("#fsView").classList.contains("with-lyrics")};
      $("#fsLyricsBtn").click();
      return {invalidated,artOnly,lyrics};
    });
    assert.ok(alternate.invalidated&&alternate.artOnly.only&&alternate.lyrics.reading);
    assert.ok(!alternate.artOnly.layers&&!alternate.lyrics.layers&&!alternate.artOnly.masked.length&&!alternate.lyrics.masked.length);
    await p.waitForTimeout(445);
    const timing=await p.evaluate(async()=>{
      $("#fsQueueBtn").click();
      const cover=$(".score-flight-cover"),first=await new Promise(requestAnimationFrame);
      const completion=cover.getAnimations()[0].finished;
      let writes=0,previous=first,id;
      const intervals=[];
      const observer=new MutationObserver(records=>writes+=records.length);
      observer.observe($(".score-flight"),{subtree:true,attributes:true,attributeFilter:["style"]});
      const tick=ts=>{intervals.push(ts-previous);previous=ts;id=requestAnimationFrame(tick);};
      id=requestAnimationFrame(tick);
      await completion;cancelAnimationFrame(id);observer.disconnect();
      intervals.sort((a,b)=>a-b);
      return {writes,frames:intervals.length,medianMs:intervals[Math.floor(intervals.length*.5)],
        p95Ms:intervals[Math.floor(intervals.length*.95)]};
    });
    assert.ok(timing.frames>3);assert.equal(timing.writes,0);await clean();
    const hidden=await p.evaluate(()=>{
      $("#fsQueueBtn").click();labClock(85);
      window.dispatchEvent(new CustomEvent("maclourier:visibility",{detail:false}));
      const h={...labInspect(),sleeping:Score.sleeping()};
      window.dispatchEvent(new CustomEvent("maclourier:visibility",{detail:true}));
      return h;
    });
    assert.ok(hidden.sleeping && !hidden.layers && !hidden.masked.length);
    await p.evaluate(()=>{$("#fsQueueBtn").click();labClock(105);$("#fsNextBtn").click();});
    await clean();
    await p.waitForFunction(()=>$("#fsTitle").textContent==="Северный ветер");
    await p.evaluate(()=>audio.pause());
    await p.waitForTimeout(425);
    const stale=await check();assert.equal(stale.state,"queue");assert.equal(stale.title,"Северный ветер");
    await p.evaluate(()=>{
      Score.reset();for(let i=1;i<=83;i++)Score.sample(i*40);
    });
    const economy=await p.evaluate(()=>{$("#fsQueueBtn").click();return {...labInspect(),economy:Score.stats().economy};});
    assert.ok(economy.economy&&!economy.layers&&!economy.masked.length);
    await p.evaluate(()=>{for(let i=1;i<=360;i++)Score.sample(3320+i*1000/60);Score.reset();});
    await p.emulateMedia({reducedMotion:"reduce"});
    const reduce=await p.evaluate(()=>{$("#fsQueueBtn").click();return labInspect();});
    assert.equal(reduce.state,"queue");assert.equal(reduce.title,"Северный ветер");
    assert.ok(!reduce.layers&&!reduce.masked.length&&reduce.liveArt.width>0);
    await snap("08-queue-reduced");
    await p.emulateMedia({reducedMotion:"no-preference"});
    const game=await p.evaluate(()=>{uiSettings.game=true;applyUi();$("#fsQueueBtn").click();return labInspect();});
    assert.ok(!game.layers&&!game.masked.length&&game.state==="expanded");
    await p.setViewportSize({width:760,height:560});
    await p.evaluate(()=>{
      uiSettings.game=false;uiSettings.colorMode="light";applyUi();
    });
    await p.waitForTimeout(450);
    await p.evaluate(()=>{$("#fsQueueBtn").click();labClock(94);});
    const light=await check();
    single(light,"queue",340);assert.equal(light.scheme,"light");
    await snap("09-light-queue-094");
    await settle();await snap("10-light-queue");
    const narrow=await check();
    assert.ok(narrow.liveArt.width>=80&&narrow.liveArt.x>=0&&narrow.liveArt.x+narrow.liveArt.width<760);
    const fallback=await p.evaluate(async()=>{
      $("#fsCloseBtn").click();Score.cancelStage();
      state.current={...labTracks[0],id:"motion-lab-no-art",cover:""};
      updateNowPlaying();await $("#npCover").decode();
      const real=getComputedStyle($("#npCover")).backgroundColor;
      $("#npCover").click();labClock(75);
      const ghost=$(".score-flight-pixels");
      const color=getComputedStyle(ghost).backgroundColor;
      Score.cancelStage();
      return {real,color,star:$("#npCover").classList.contains("app-art")};
    });
    assert.ok(fallback.star&&fallback.color===fallback.real&&fallback.real!=="rgba(0, 0, 0, 0)");
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(out,"report.json"),JSON.stringify({
      compact,open,pixels,open80,open180,expanded,enterQueue,enterQueue115,queue,
      exitQueue,rapid,alternate,timing,hidden,stale,economy,reduce,game,light,narrow,fallback,errors
    },null,2));
    console.log("PASS Motion Lab: real local artwork, exact durations, shared cover, reversed at 180 ms, one live queue, themes, hidden, reduced, economy, game");
    console.log({timing,pixels,durations:[380,320,340,300],spacing:[compact.liveArt.width,expanded.liveArt.width,queue.liveArt.width]});
  }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
