"use strict";
// Four UI contracts with the real markup and local, deterministic provider replies.
const {chromium}=require("playwright"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),{pathToFileURL}=require("node:url");
const root=path.resolve(__dirname,".."),out=path.join(root,"build/ui-polish-check");
fs.mkdirSync(out,{recursive:true});
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.MACLOURIER_BROWSER,args:["--mute-audio"]});
  const report={caption:[],selection:{},errors:[]};
  try{
    const p=await browser.newPage({viewport:{width:1920,height:1032}});
    p.setDefaultTimeout(5000);
    p.on("pageerror",e=>report.errors.push(String(e)));
    await p.route(/^https?:/,r=>r.abort());
    await p.route("**/hls.min.js",r=>r.fulfill({path:path.join(root,"build/webview2-1.0.3856.49/hls.min.js")}));
    await p.addInitScript(()=>{
      localStorage.nw_ui=JSON.stringify({waveOnline:false,uiAccent:"#9A5CCA"});
      const channel=new EventTarget();
      channel.postMessage=({id,op,args})=>{
        if(!id)return;
        let result;
        if(args?.query==="Море"){
          if(op==="sc.search")result={ok:true,tracks:[{id:2,title:"Море на закате",artist:"Север",duration_ms:212000,artwork_url:"print-3.jpg"}]};
          if(op==="audio.search")result=[{id:3,source:"audius",title:"Море внутри",artist:"Волна",duration:225,cover:"print-4.jpg"}];
          if(op==="catalog" && args.kind==="apple")result={results:[{trackId:4,trackName:"Море света",artistName:"Атлас",artworkUrl100:"print-5.jpg",trackTimeMillis:174000}]};
          if(op==="catalog" && args.kind==="deezer")result={data:[{id:5,title:"Море и небо",artist:{name:"Линии"},album:{cover_big:"print-6.jpg"},duration:181}]};
        }
        setTimeout(()=>channel.dispatchEvent(new MessageEvent("message",{data:{id,result,error:result?null:"Offline"}})),5);
      };
      window.chrome.webview=channel;
    });
    await p.goto(pathToFileURL(path.join(root,"index.html")).href);
    await p.waitForSelector("#launch",{state:"detached"});
    await p.evaluate(()=>document.fonts.ready);
    const snap=async label=>{
      await p.mouse.move(0,0);
      await p.evaluate(()=>$("#toasts").replaceChildren());
      await p.waitForTimeout(340);
      await p.screenshot({path:path.join(out,label+".png"),animations:"disabled"});
    };
    const outline=async (selector,key)=>{
      const row=p.locator(selector+" .track-row.playing").first();
      await row.hover();await p.waitForTimeout(250);
      const style=await row.evaluate(el=>{
        const s=getComputedStyle(el),t=getComputedStyle(el.querySelector(".tr-title"));
        const other=getComputedStyle(el.parentElement.querySelector(".track-row:not(.playing) .tr-title"));
        return {accent:getComputedStyle(el.querySelector(".np-ind")).color,outline:s.outlineColor,style:s.outlineStyle,
          fill:s.backgroundColor,weight:t.fontWeight===other.fontWeight,ink:t.color===other.color};
      });
      report.selection[key]=style;
      assert.equal(style.fill,"rgba(0, 0, 0, 0)",key);
      assert.equal(style.outline,style.accent,key);assert.equal(style.style,"solid",key);
      assert.ok(style.ink && style.weight,key);
    };
    await p.evaluate(()=>{
      const tracks=["Море у горизонта","Белые ночи","Время прилива","Летний дождь"].map((title,i)=>({
        source:"local",id:"demo"+i,local:true,title,artist:"Северный ветер",duration:183+i*9,cover:"print-"+(i+2)+".jpg"
      }));
      state.queue=tracks.slice();state.currentIdx=0;state.localTracks=tracks;state.current=tracks[0];
      state.liked=[state.current];state.history=tracks.slice(0,3);
      state.playlists=[{id:"synced",name:"Тихий океан",syncUrl:"https://music.yandex.ru/album/419460",tracks},
        {id:"local",name:"Локальный",tracks}];
      state.currentPlaylistId=0;renderUserLists();renderQueue();updateNowPlaying();switchView("playlist");
    });
    await snap("playlist-off");
    const toggle=p.getByRole("switch",{name:/При запуске/});
    assert.equal(await toggle.isChecked(),false);
    await p.locator("#syncLabel").click({position:{x:20,y:18}});
    assert.ok(await toggle.isChecked());
    assert.ok(await p.evaluate(()=>JSON.parse(localStorage.nw_playlists)[0].syncEnabled));
    await snap("playlist-on");
    await toggle.press("Space");
    assert.equal(await p.evaluate(()=>JSON.parse(localStorage.nw_playlists)[0].syncEnabled),false);
    await outline("#playlistTracks","playlist");
    await p.evaluate(()=>{state.currentPlaylistId=1;renderUserLists();});
    assert.ok(!await p.isVisible("#syncLabel")&&!await p.isVisible("#syncPlaylist"));
    await p.evaluate(()=>{state.currentPlaylistId=0;renderUserLists();});
    await p.setViewportSize({width:640,height:500});await snap("playlist-640");
    assert.ok(await p.evaluate(()=>$("#main").scrollWidth<=$("#main").clientWidth+2));
    await p.setViewportSize({width:1366,height:768});
    await p.keyboard.press("Control+k");
    assert.equal(await p.locator("#sourceChips,#searchFind,[data-src]").count(),0);
    for(const url of ["https://music.yandex.ru/users/test/playlists/17","https://music.youtube.com/watch?v=abcdefghijk"]){
      await p.fill("#searchInput",url);await p.press("#searchInput","Enter");
      await p.waitForSelector(".provider-panel");
      await p.fill("#searchInput","Море");await p.press("#searchInput","Enter");
      await p.waitForFunction(()=>state.lists.searchView?.length===5);
      report.search=await p.evaluate(()=>state.lists.searchView.map(t=>t.source).sort());
      assert.deepEqual(report.search,["apple","audius","deezer","local","soundcloud"]);
    }
    await snap("search");await outline("#searchResults","search");
    await p.evaluate(()=>$("#clearSearch").click());
    await snap("recent");await outline("#searchStart","recent");
    await p.click("#queueBtn");await outline("#queueList","queue");await p.click("#queueBtn");
    await p.evaluate(()=>{state.current.title="До горизонта и обратно, ещё один долгий летний день";updateNowPlaying();openFs();});
    await p.waitForTimeout(500);
    assert.equal(await p.evaluate(()=>document.activeElement.id),"fsCloseBtn");
    for(const [width,height] of [[640,500],[760,540],[900,630],[949,740],[950,650],[980,700],[1024,768],[1280,720],[1366,768],[1920,1032]]){
      await p.setViewportSize({width,height});await p.waitForTimeout(90);
      const item=await p.evaluate(()=>{
        const rect=s=>$(s).getBoundingClientRect(),a=rect("#fsActions"),l=rect(".brand-cap"),w=rect(".window-actions"),b=rect(".fs-inner");
        const inside=["#fsCover","#fsTitle","#fsBar",".fs-controls"].filter(s=>{
          const box=rect(s);return box.left<b.left-1 || box.right>b.right+1 || box.top<b.top-1 || box.bottom>b.bottom+1;
        });
        return {width:innerWidth,dx:a.left+a.width/2-innerWidth/2,dy:a.top+a.height/2-l.top-l.height/2,
          edges:l.right<a.left&&w.left>a.right,inside,zoom:getComputedStyle(document.documentElement).zoom,
          hits:$$(".fs-actions button,.window-actions button").every(button=>{
            const r=button.getBoundingClientRect();return r.width && document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest("button")===button;
          })};
      });
      report.caption.push(item);
      if([640,950,1366,1920].includes(width))await snap("caption-"+width);
    }
    await p.click("#fsQueueBtn");await outline("#fsQueueSlot #queueList","expandedQueue");
    await p.click("#fsCloseBtn");assert.ok(!await p.isVisible("#fsActions"));
    await p.evaluate(()=>{uiSettings.uiAccent="#07886D";uiSettings.colorMode="light";Studio.appearance();state.current.title="Море у горизонта";renderUserLists();});
    await snap("recent-light");await outline("#searchStart","light");
    assert.notEqual(report.selection.light.outline,report.selection.recent.outline);
    report.restored=[];
    for(const enabled of [false,true]){
      await p.reload();await p.waitForSelector("#launch",{state:"detached"});
      await p.press("#shelfButton","Enter");
      await p.press('#playlistList [data-idx="0"]',"Enter");
      await p.waitForSelector("#view-playlist.active");
      const loaded=await p.evaluate(()=>state.playlists[state.currentPlaylistId].syncEnabled);
      assert.equal(loaded,enabled);assert.equal(await toggle.isChecked(),enabled);
      report.restored.push(loaded);
      await toggle.press("Space");assert.equal(await toggle.isChecked(),!enabled);
    }
    assert.deepEqual(report.errors,[]);
    const broken=report.caption.filter(i=>Math.abs(i.dx)>=1 || Math.abs(i.dy)>=1 || !i.edges || !i.hits || i.zoom!=="1.25" || i.inside.length);
    assert.deepEqual(broken,[]);
    console.log("PASS caption, native hit targets, synced playlist, keyboard, aggregate search after URLs, outline-only selection");
  }finally{
    fs.writeFileSync(path.join(out,"report.json"),JSON.stringify(report,null,2));await browser.close();
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
