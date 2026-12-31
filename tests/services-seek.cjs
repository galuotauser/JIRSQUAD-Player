"use strict";
// Isolated browser profile, public metadata fixtures and local silent WAVs only.
const {chromium}=require("playwright"),assert=require("node:assert/strict");
const path=require("node:path"),{pathToFileURL}=require("node:url"),fs=require("node:fs");
const links={
  yandex:"https://music.yandex.ru/users/test/playlists/123",vk:"https://vk.com/music/playlist/-1_2",
  youtubeMusic:"https://music.youtube.com/playlist?list=PLabcdefghij",spotify:"https://open.spotify.com/playlist/1234567890123456789012",
  apple:"https://music.apple.com/us/playlist/test/pl.abcdef",deezer:"https://www.deezer.com/playlist/123456",
  soundcloud:"https://soundcloud.com/test/sets/test"
};
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.MACLOURIER_BROWSER,args:["--mute-audio"]});
  const dir=path.resolve("build/personal-check");
  fs.mkdirSync(dir,{recursive:true});
  try{
    const p=await browser.newPage({viewport:{width:1366,height:850},reducedMotion:"reduce"}),errors=[];
    p.setDefaultTimeout(5800);
    p.on("pageerror",e=>{errors.push(String(e));console.error(e.message);});
    await p.route(/^https?:/,r=>r.abort());
    await p.addInitScript(links=>{
      localStorage.nw_ui=JSON.stringify({waveOnline:false,autoFull:true,tray:false,uiAccent:"#04d208"});
      const channel=new EventTarget();
      channel.postMessage=({id,op,args})=>{
        if(!id)return;
        let platform=Object.keys(links).find(k=>links[k]===args?.url),result;
        if(op==="riff.import"&&platform)result={platform,name:platform,tracks:["Зима","Весна"].map((title,i)=>({
          id:String(i+1).repeat(platform==="spotify"?22:11),title,artist:"Контур",duration:20
        }))};
        setTimeout(()=>channel.dispatchEvent(new MessageEvent("message",{data:{id,result,error:result?null:"Offline"}})),10);
      };window.chrome.webview=channel;
    },links);
    await p.goto(pathToFileURL(path.resolve("index.html")).href);
    await p.waitForSelector("#launch",{state:"hidden"});
    await p.evaluate(()=>{
      const buf=new ArrayBuffer(320044),dv=new DataView(buf);
      const put=(offset,s)=>[...s].forEach((v,i)=>dv.setUint8(offset+i,v.charCodeAt(0)));
      const u16=(i,v)=>dv.setUint16(i,v,true),u32=(i,v)=>dv.setUint32(i,v,true);
      put(0,"RIFF");u32(4,320036);put(8,"WAVEfmt ");u32(16,16);u16(20,1);u16(22,1);
      u32(24,8000);u32(28,16000);u16(32,2);u16(34,16);put(36,"data");u32(40,320000);
      addFiles(["Контур - Зима","Контур - Весна"].map(name=>new File([buf],name+".wav",{type:"audio/wav"})));
      audio.muted=true;
    });
    const open=async url=>{
      await p.click('[data-view="library"]');await p.click("#musicServices");await p.fill("#serviceUrl",url);
    };
    await open("https://music.yandex.ru.invalid/album/2");
    assert.ok(await p.isDisabled("#serviceListen"));assert.ok(await p.isHidden("#serviceOriginal"));
    await p.fill("#serviceUrl","https://vk.ru/music/playlist/3_4");
    await p.click("#serviceSave");
    await p.waitForFunction(()=>$("#serviceStatus").textContent.includes("список треков"));
    await p.click("#serviceAdvanced");
    assert.ok(await p.isVisible("#quickImportLines"));assert.equal(await p.inputValue("#quickImportPlatform"),"vk");
    let count=0;
    for(const [k,url] of Object.entries(links)){
      await open(url);
      assert.equal(await p.getAttribute("#serviceOriginal","href"),url);
      assert.equal(await p.getAttribute("#serviceHub .selected","data-catalog"),k);
      if(!count)await p.screenshot({path:path.join(dir,"services.png"),style:"#toasts{visibility:hidden}"});
      await p.click("#serviceListen");
      await p.waitForFunction(k=>state.current?.platform===k&&state.playing&&playingSource?.local&&audio.currentTime>0,k);
      assert.equal(await p.evaluate(()=>state.playlists.length),count);
      await p.click("#nextBtn");
      await p.waitForFunction(()=>state.current?.title==="Весна"&&state.playing&&playingSource?.local&&audio.currentTime>0);
      await open(url);await p.click("#serviceSave");
      await p.waitForFunction(url=>state.playlists.some(x=>x.syncUrl===url&&x.tracks.length===2),url);
      count++;
    }
    await open(links.yandex);await p.click("#serviceSave");
    await p.waitForSelector("#serviceHub",{state:"detached"});
    assert.equal(await p.evaluate(()=>state.playlists.length),7);
    await p.evaluate(()=>{audio.pause();switchView("services");});
    assert.equal(await p.getAttribute("body","data-seek"),"line");
    for(const style of ["classic","peaks","pulse"]){
      await p.click('#seekStyles [data-style="'+style+'"]');
      assert.equal(await p.getAttribute("body","data-seek"),style);
      assert.equal(await p.locator("#waveBar canvas").evaluate(el=>getComputedStyle(el).visibility),style==="pulse"?"hidden":"visible");
    }
    await p.evaluate(()=>$("#playerExtras").scrollIntoView({block:"center"}));
    await p.emulateMedia({reducedMotion:"no-preference"});
    const box=await p.locator("#waveBar .transport-rail").boundingBox(),x=box.x+box.width*.64,y=box.y+2;
    await p.mouse.move(box.x+10,y);await p.mouse.down();await p.mouse.move(x,y);
    await p.waitForFunction(()=>Math.abs($("#waveBar b").getBoundingClientRect().width-20*$("#waveBar").getBoundingClientRect().width/$("#waveBar").offsetWidth)<.3);
    await p.screenshot({path:path.join(dir,"pulse.png"),style:"#toasts{visibility:hidden}"});
    await p.mouse.up();
    assert.ok(await p.locator("#waveBar").evaluate(el=>el.classList.contains("settling")));
    await p.waitForFunction(()=>!$("#waveBar").classList.contains("settling")&&Math.abs(audio.currentTime-12.8)<.2);
    await p.emulateMedia({reducedMotion:"reduce"});
    await p.setViewportSize({width:700,height:560});
    await open(links.apple);
    assert.ok(await p.locator("#serviceHub").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await p.keyboard.press("Escape");
    await p.reload();await p.waitForSelector("#launch",{state:"hidden"});
    assert.equal(await p.getAttribute("body","data-seek"),"pulse");
    assert.deepEqual(await p.evaluate(()=>state.playlists.map(x=>x.syncUrl).sort()),Object.values(links).sort());
    // Saving a large list must not store six redundant search URLs per track.
    await p.evaluate(()=>{
      const tracks=Array.from({length:5000},(_,i)=>Collection.mapped({
        title:"Тестовая запись номер "+i,artist:"Исполнитель из плейлиста",duration:225
      },"youtubeMusic"));
      localStorage.setItem("largeListCheck",MusicIndex.serialize(tracks));
      localStorage.removeItem("largeListCheck");
    });
    assert.deepEqual(errors,[]);
    console.log("PASS seven catalogs, listen without saving, next, import, repeat, invalid URL, fallback, four styles, animation, restart");
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
