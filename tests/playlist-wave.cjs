"use strict";
// Actual local WAV ending, playlist continuation, queue selection and tray volume.
const {chromium}=require("playwright"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),{pathToFileURL}=require("node:url");
const root=path.resolve(__dirname,"..");

const out=path.join(root,"build/window-wave","after");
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
    await p.goto(pathToFileURL(path.join(root,"index.html")).href);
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
    await p.evaluate(async()=>{
      uiSettings.waveOnline=false;uiSettings.tray=true;
      state.localTracks=fixture;state.playlists=[{id:31,name:"Тестовый плейлист",tracks:fixture.slice(0,2)},{id:32,name:"Другой",tracks:fixture.slice(3,5)}];
      state.currentPlaylistId=0;renderUserLists();switchView("playlist");
      await playFromList(state.playlists[0].tracks,1);
      audio.currentTime=17.85;
    });
    await p.waitForFunction(()=>state.waveActive&&state.playing);
    assert.deepEqual(await p.evaluate(()=>[$("#playlistWave").hidden,$("#playlistTracks").children.length,state.playlists[0].tracks.length]),[false,2,2]);
    await p.evaluate(()=>$("#main").scrollTop=360);await p.waitForTimeout(300);await p.screenshot({path:out+"/playlist.png"});
    await p.click("#playlistWaveTracks .track-row:nth-child(2) .tr-title");
    await p.waitForFunction(()=>state.currentIdx===1&&state.playing);
    await p.evaluate(async()=>{
      function check(ok,label){if(!ok)throw Error(label)}
      check(state.waveActive && state.lists.playlistWave.length===state.queue.length-1,"wave queue");
      state.currentPlaylistId=1;renderUserLists();check($("#playlistWave").hidden,"other playlist");
      state.currentPlaylistId=0;renderUserLists();check(!$("#playlistWave").hidden,"return");
      trayCommand("volume:36");check(audio.volume===0.36&&vol.value==="36"&&!audio.muted,"volume");
      state.repeat=1;await playFromList(state.playlists[0].tracks,1);next(false);
      check(!state.waveActive&&state.currentIdx===0&&$("#playlistWave").hidden,"repeat");
      state.repeat=2;next(false);check(state.currentIdx===0&&!state.waveActive,"repeat one");
      state.repeat=0;$("#shuffleBtn").click();next(false);check(state.currentIdx===1,"shuffle");
      await next(false);check(state.waveActive,"shuffle end");
      next(false);check(state.currentIdx===1,"wave follows displayed order");
      await playFromList(fixture.slice(0,1),0);next(false);check(!state.waveActive,"non-playlist");
    });
    assert.deepEqual(errors,[]);console.log("PASS");
  }finally{await browser.close()}
})()

