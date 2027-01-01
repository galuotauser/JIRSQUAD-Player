"use strict";
const {chromium}=require("playwright"),assert=require("node:assert/strict");
const {pathToFileURL}=require("node:url"),path=require("node:path");
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.MACLOURIER_BROWSER,args:["--mute-audio"]});
  try{
    const page=await browser.newPage({viewport:{width:1366,height:850},reducedMotion:"reduce"});
    const errors=[];
    page.on("pageerror",e=>errors.push(e.stack));
    page.setDefaultTimeout(5000);
    await page.route(/^https?:/,r=>r.abort());
    await page.route("**/api/art?*",r=>{
      const index=Number(decodeURIComponent(r.request().url()).match(/example\/(\d+)/)?.[1]||0);
      return r.fulfill({path:path.resolve("print-"+(index+1)+".jpg")});
    });
    await page.addInitScript(()=>{
      localStorage.nw_ui=JSON.stringify({waveOnline:false,autoFull:true,tray:false});
      let receive;
      window.chrome.webview={
        addEventListener:(name,fn)=>{receive??=fn;},
        postMessage:({op,id,args})=>{
          const artist="Север",titles=["Прилив","На краю","Снег","Дальний берег","Огни города"];
          let result={},delay=0;
          if(op==="sc.trends")result={status:"unavailable",tracks:[]};
          if(op==="catalog" && args.kind==="artists"){
            delay=args.query==="Старый"?140:20;
            result={data:args.query==="На краю"?[]:[args.query,"Северный ветер","Северное сияние","На север","Север 17","Северная сторона",
              "Северный флот","Крайний Север","Северо-Запад","Северяне"].map((name,i)=>({name,id:i+1,
                picture_medium:"https://cdn-images.dzcdn.net/example/"+i}))};
          }
          if(op==="catalog" && args.kind==="apple")
            result={results:titles.map((trackName,i)=>({trackName,trackId:i,artistName:artist,
              artworkUrl100:"print-"+(i+1)+".jpg",trackTimeMillis:205000+i*3000,collectionName:"Волны"}))};
          if(op==="riff.search")result=[{artist:artist+" - Topic",title:"Высота",source:"youtubeMusic",
            id:"youtubeMusic:abcdefghijk",cover:"print-8.jpg",duration:205}];
          if(op==="audio.search")result=[];
          if(op==="sc.search")result={ok:true,tracks:[{id:1,title:"Север — Прилив (Official Audio)",artist:"Архив",duration_ms:201000},
            {id:2,title:"Прилив (Night Remix)",artist,duration_ms:198000,artwork_url:"print-7.jpg"}]};
          if(op==="artist.page"){
            const source=args.provider;
            result={tracks:[{source,artist,title:source==="apple"?"Новый релиз":"Восток",id:source+"12",duration:192},
              {source,artist:"Чужой",title:"Не включать",id:"wrong"}],releases:[],next:null};
          }
          if(op==="spotify.api"){
            const profile=args.path.includes("artist%3A");
            result={status:200,data:{
              artists:{items:[{name:artist,images:[{url:"https://i.scdn.co/image/test"}]}]},
              tracks:{items:[profile?"Горизонт":"Зима","Прилив"].map((name,i)=>({
                id:(i?"s":"t").repeat(22),name,artists:[{name:artist}],duration_ms:183000,album:{name:"Сезоны",images:[{url:"print-6.jpg"}]}
              }))}
            }};
          }
          setTimeout(()=>receive({data:{id,result}}),delay);
        }
      };
    });
    await page.goto(pathToFileURL(path.resolve("index.html")).href);
    await page.waitForSelector("#launch",{state:"detached"});
    await page.evaluate(async()=>{
      remote.account=remote.connected=true;
      $("#searchInput").value="Север";
      await doSearch("Север");
      await document.fonts.ready;
    });
    const tile='#searchArtists [data-artist="Север"]';
    await page.waitForSelector(tile);
    assert.equal(await page.locator(tile).count(),1);
    assert.equal(await page.locator("#searchArtists button").first().innerText(),"Север");
    assert.equal(await page.locator("#searchTracksHeading").isVisible(),true);
    assert.equal(await page.evaluate(()=>state.lists.searchArtists[0].photo),"https://i.scdn.co/image/test");
    assert.equal(await page.evaluate(()=>state.lists.searchView.filter(t=>t.title==="Прилив").length),1);
    await page.waitForFunction(()=>$("#searchArtists img")?.naturalWidth>0);
    await page.screenshot({path:"build/artist-search-wide.png"});
    await page.setViewportSize({width:720,height:740});
    await page.waitForSelector("#searchArtistArrows:not([hidden])");
    await page.screenshot({path:"build/artist-search-narrow.png"});
    await page.click("#searchArtistArrows button:last-child");
    await page.waitForFunction(()=>$("#searchArtists").scrollLeft>5);
    await page.click("#searchArtistArrows button:first-child");
    await page.waitForFunction(()=>$("#searchArtists").scrollLeft<2);
    await page.setViewportSize({width:1366,height:850});
    const open=async selector=>{
      await page.click(selector);
      await page.waitForFunction(()=>$("#view-artist.active") && !$("#artistMore").disabled);
      return page.evaluate(()=>state.lists.artist.map(t=>t.title).sort());
    };
    const titles=await open(tile);
    assert.ok(titles.includes("Горизонт") && titles.includes("Новый релиз") && titles.includes("Восток"));
    assert.ok(titles.includes("Прилив (Night Remix)") && !titles.includes("Не включать"));
    assert.equal(titles.filter(t=>t==="Прилив").length,1);
    await page.screenshot({path:"build/artist-unified.png"});
    for(const provider of ["spotify","apple"]){
      await page.click("#artistBack");
      assert.deepEqual(await open('#searchResults [data-action="artist"][data-provider="'+provider+'"]'),titles);
    }
    assert.equal(await page.evaluate(()=>{
      playAt=()=>{};
      $("#artistPlay").click();
      return state.queue.length;
    }),titles.length);
    await page.evaluate(async()=>{await Promise.all([doSearch("Старый"),doSearch("Север")]);});
    assert.equal(await page.locator('#searchArtists [data-artist="Старый"]').count(),0);
    await page.evaluate(async()=>{
      remote.connected=remote.account=false;
      $("#searchInput").value="На краю";
      await doSearch("На краю");
    });
    assert.equal(await page.locator("#searchResults .tr-title").first().innerText(),"На краю");
    assert.equal(await page.locator("#searchResults .tr-title").count(),1);
    assert.equal(await page.locator("#searchArtists button").first().innerText(),"Север");
    await page.screenshot({path:"build/artist-search-title.png"});
    await page.click("#clearSearch");
    assert.equal(await page.locator("#searchArtistSection").isVisible(),false);
    assert.equal(await page.locator("#searchTracksHeading").isVisible(),false);
    assert.deepEqual(errors,[]);
    console.log("PASS artist strip, narrow navigation, unified catalogue and queue, stale results and reset");
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
