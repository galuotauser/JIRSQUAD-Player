"use strict";
const {chromium}=require("playwright"),assert=require("node:assert/strict");
const path=require("node:path"),fs=require("node:fs"),{pathToFileURL}=require("node:url");
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.MACLOURIER_BROWSER,args:["--mute-audio"]});
  const out=path.resolve("build/personal-check");
  fs.mkdirSync(out,{recursive:true});
  try{
    const p=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:"reduce"});
    const errors=[];
    p.on("pageerror",e=>{errors.push(e.message);console.error(e.message);});
    p.setDefaultTimeout(5200);
    await p.route(/^https?:/,r=>r.abort());
    await p.addInitScript(()=>{
      localStorage.nw_ui=JSON.stringify({waveOnline:false,tray:false,coverBackground:true,uiAccent:"#04d208"});
      localStorage.nw_visuals=JSON.stringify({welcome:true,opacity:38,glass:16,blur:6,dim:39});
    });
    const shot=name=>p.screenshot({path:path.join(out,name+".png"),style:"#toasts{visibility:hidden}"});
    const restore=()=>p.evaluate(()=>{
      for(const detail of [false,true,true])window.dispatchEvent(new CustomEvent("maclourier:visibility",{detail}));
    });
    await p.goto(pathToFileURL(path.resolve("index.html")).href);
    await p.click("#unlockPlayer");
    await p.evaluate(async()=>{
      const buffer=new ArrayBuffer(320044),v=new DataView(buffer);
      const put=(offset,s)=>[...s].forEach((ch,i)=>v.setUint8(offset+i,ch.charCodeAt(0)));
      const u16=(i,n)=>v.setUint16(i,n,true),u32=(i,n)=>v.setUint32(i,n,true);
      put(0,"RIFF");u32(4,320036);put(8,"WAVEfmt ");u32(16,16);u16(20,1);u16(22,1);
      u32(24,8000);u32(28,16000);u16(32,2);u16(34,16);put(36,"data");u32(40,320000);
      const titles=["Горизонт","После дождя","Маяк","У края","Северный ветер","Рассвет"];
      addFiles(titles.map(name=>new File([buffer],"Контур - "+name+".wav",{type:"audio/wav"})));
      const rows=state.localTracks;
      for(const [i,t] of rows.entries()){
        t.cover="print-"+(i+1)+".jpg";t.duration=20;
        await MediaVault.put("tracks",{id:t.id,track:{...t,preview:""},blob:filesByUrl.get(t.preview)});
      }
      state.liked=rows.slice(0,2);state.playlists=[{id:5,name:"В дороге",tracks:rows.slice(1,5)}];
      LS.set("nw_liked",state.liked);LS.set("nw_playlists",state.playlists);
      renderUserLists();rebuildWave();
      await playFromList(state.playlists[0].tracks,1);
      audio.currentTime=8;audio.pause();
    });
    await p.waitForFunction(()=>LS.get("nw_position",{})?.offset===8);
    await p.reload();
    await p.waitForFunction(()=>Listening.resume()?.offset===8);
    assert.deepEqual(await p.evaluate(()=>[state.currentIdx,state.queue.length,queuePlaylist?.id,state.queue.every(fullSource)]),[1,4,5,true]);
    await shot("widgets");
    await p.emulateMedia({reducedMotion:"no-preference"});
    const handle=await p.locator("#unlockPlayer").boundingBox();
    const x=handle.x+handle.width/2,y=handle.y+handle.height-8;
    await p.mouse.move(x,y);await p.mouse.down();
    await p.mouse.move(x,y-26,{steps:5});
    assert.ok(Math.abs((await p.locator("#welcomeScreen").boundingBox()).y+26)<2);
    await p.mouse.up();
    await p.waitForFunction(()=>$("#welcomeScreen")&&!$("#welcomeScreen").classList.contains("lifting"));
    await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x,y-240,{steps:8});
    await shot("lifting");await p.mouse.up();
    await p.waitForSelector("#welcomeScreen",{state:"detached"});
    await p.emulateMedia({reducedMotion:"reduce"});await restore();
    await p.click("#lockPlay");
    await p.waitForFunction(()=>state.playing&&audio.currentTime>=8);
    await p.fill("#lockVolume","37");
    assert.equal(await p.evaluate(()=>audio.volume),.37);
    await p.click("#lockNext");await p.waitForFunction(()=>state.playing&&state.currentIdx===2);
    await p.click("#lockPrev");await p.waitForFunction(()=>state.currentIdx===1);
    await p.click('#lockQueue [data-cue="3"]');await p.waitForFunction(()=>state.currentIdx===3);
    await p.click('#lockLists [data-list-index="0"]');await p.waitForFunction(()=>state.currentIdx===0);
    await p.keyboard.press("Escape");await restore();
    assert.equal(await p.locator("#welcomeScreen").count(),1);
    await p.setViewportSize({width:840,height:600});
    await shot("widgets-small");
    assert.ok(await p.locator("#unlockPlayer").evaluate(b=>b.getBoundingClientRect().bottom<=innerHeight));
    await p.click("#unlockPlayer");
    await p.setViewportSize({width:1440,height:900});
    assert.equal(await p.locator(".volume-track svg").evaluate(el=>getComputedStyle(el).visibility),"visible");
    await p.fill("#volumeBar","53");
    await p.waitForFunction(()=>audio.volume===.53 && Math.abs(+$(".volume-track .knob").getAttribute("cx")-(4+($("#volumeBar").clientWidth-8)*.53))<1);
    await p.evaluate(()=>$('#seekStyles [data-style="peaks"]').click());
    await p.waitForFunction(()=>{
      const cv=$("#waveBar canvas");
      const line=cv.getContext("2d").getImageData(0,Math.floor(cv.height/2),cv.width,1).data;
      return cv.width>100 && line.every((value,i)=>i%4!==3||value>0);
    });
    await p.locator("#playerBar").screenshot({path:path.join(out,"transport.png")});
    await p.click('[data-view="liked"]');await p.click("#playFavorites");
    await p.waitForFunction(()=>state.playing&&queuePlaylist===favoritesOrigin);
    await p.click("#nextBtn");await p.waitForFunction(()=>state.playing&&state.currentIdx===1);
    await p.evaluate(()=>audio.currentTime=19.85);
    await p.waitForFunction(()=>state.waveActive&&state.playing);
    await p.click("#nowMenu");await p.click('[data-action="listen-radio"]');
    await p.waitForSelector("#view-radio.active #radioRows .track-row");
    assert.equal(await p.locator("#radioRows .track-row").count(),await p.evaluate(()=>state.queue.length));
    await p.locator("#radioRows .track-row").nth(1).click();
    await p.waitForFunction(()=>state.currentIdx===1&&state.playing);
    await shot("radio");
    await p.click("#npCover");
    for(const [mode,button] of [["normal",null],["with-queue","#fsQueueBtn"],["with-lyrics","#fsLyricsBtn"],["cover-only","#fsFocusBtn"]]){
      if(button)await p.click(button);
      if(button)await p.waitForSelector("#fsView."+mode);
      const glass=await p.evaluate(()=>{
        return [getComputedStyle($(".fs-inner")).backdropFilter,getComputedStyle($("#wallScene")).filter];
      });
      assert.deepEqual(glass,["blur(16px)","blur(6px)"]);
      if(mode==="normal")await shot("glass-stage");
      if(mode==="with-lyrics"){
        for(const [width,height] of [[820,550],[1366,768],[1920,1080]]){
          await p.setViewportSize({width,height});
          for(const centered of [false,true]){
            const aligned=await p.evaluate(centered=>{
              const rect=s=>$(s).getBoundingClientRect();
              const a=rect(".fs-inner"),b=rect("#lyricsPanel"),c=rect("#fsPlayBtn");
              const same=(x,y)=>Math.abs(x-y)<1;
              return c.top>a.top && c.bottom<a.bottom && (centered?
                same(a.left,b.left)&&same(a.right,b.right)&&a.top>b.bottom:
                same(a.top,b.top)&&same(a.bottom,b.bottom)&&a.right<b.left&&rect("#fsCover").top>=a.top);
            },centered);
            assert.ok(aligned,"lyrics alignment "+width+" centered="+centered);
            await p.click("#lyricFocus");
          }
        }
        await p.setViewportSize({width:1440,height:900});
      }
      if(button)await p.click(button);
    }
    await p.evaluate(()=>{closeFs();audio.pause();});
    await p.emulateMedia({reducedMotion:"no-preference"});
    const result=await p.evaluate(async()=>{
      switchView("services");
      const opacity=getComputedStyle($("#view-services")).opacity;
      $("#deckToggle").click();
      await new Promise(r=>setTimeout(r,400));
      const tops=new Set([$("#playerBar").getBoundingClientRect().top]);
      $("#deckToggle").click();
      for(let i=0;i<32;i++){
        await new Promise(requestAnimationFrame);
        tops.add($("#playerBar").getBoundingClientRect().top);
      }
      return [opacity,tops.size];
    });
    assert.deepEqual(result,["1",1]);
    await p.emulateMedia({reducedMotion:"reduce"});
    const legacyMark=await p.evaluate(async()=>{
      await MediaVault.remove("session","queue");
      return {id:key(state.current),offset:4,duration:20};
    });
    // Install the legacy record after the outgoing page's final position save.
    await p.addInitScript(mark=>localStorage.nw_position=JSON.stringify(mark),legacyMark);
    await p.reload();
    await p.waitForFunction(()=>Listening.resume()?.offset===4&&state.queue.length>1&&state.waveActive);
    await p.click("#lockNext");await p.waitForFunction(()=>state.currentIdx===1&&state.playing);
    assert.deepEqual(errors,[]);
    console.log("PASS restored queue, lock widgets, favorites wave, radio page, glass, deck stability");
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
