const {chromium}=require("playwright");
const {pathToFileURL}=require("node:url");
const path=require("node:path"),assert=require("node:assert/strict");
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.MACLOURIER_BROWSER,args:["--mute-audio"]});
 try{
  const page=await browser.newPage({viewport:{width:1366,height:768}});
  page.setDefaultTimeout(6000);
  await page.route(/^https?:/,r=>r.abort());
  await page.addInitScript(()=>localStorage.nw_ui=JSON.stringify({uiAccent:"#b98ae0",waveOnline:false}));
  await page.goto(pathToFileURL(path.resolve("index.html")).href);
  await page.waitForSelector("#launch",{state:"hidden"});
  await page.evaluate(()=>{
    state.current={...DEMO[0],title:"North",artist:"Sky",cover:"print-2.jpg"};
    updateNowPlaying();$("#lyricsBtn").click();
  });
  const text=Array.from({length:10},(_,i)=>"[00:"+String(i*3).padStart(2,"0")+"]what a night").join("\n");
  await page.setInputFiles("#lyricFile",{name:"lyrics.lrc",mimeType:"text/plain",buffer:Buffer.from(text)});
  await page.waitForSelector(".lyricLine");
  await page.waitForTimeout(650);
  await page.evaluate(()=>{
    window.clockTime=13.08;
    getProgress=()=>({cur:window.clockTime,dur:30});Lyrics.tick(true);
  });
  await page.waitForTimeout(650);
  const word=page.locator(".lyricLine[aria-current] span").first();
  await word.screenshot({path:"build/word-edge.png"});
  assert.equal(await word.evaluate(el=>getComputedStyle(el).backgroundClip),"text");
  const result=await page.evaluate(()=>{
    const b=document.querySelector(".lyricLine[aria-current]");
    const overlay=getComputedStyle(b.firstChild,"::after").content;
    const centers=[];
    for(let i=0;i<120;i++){
      window.clockTime=14.56+i/120;Lyrics.tick();
      const rect=b.getBoundingClientRect();centers.push(rect.y+rect.height/2);
    }
    const steps=centers.slice(1).map((y,i)=>centers[i]-y);
    return {overlay,steps:steps.filter(v=>v>.001).length,min:Math.min(...steps),max:Math.max(...steps),travel:centers[0]-centers.at(-1)};
  });
  console.log(result);
  assert.equal(result.overlay,"none");
  assert.ok(result.steps>112 && result.min>-.001 && result.travel>40);
  await page.evaluate(()=>{window.clockTime=27.1;Lyrics.tick(true)});
  assert.equal(await page.locator(".lyricLine:last-child").getAttribute("aria-current"),"true");
  for(const zoom of [1,1.25,1.5]){
    await page.evaluate(z=>document.documentElement.style.setProperty("--ui-scale",z),zoom);
    await page.waitForTimeout(100);
    const metrics=await page.evaluate(async()=>{
      const scroller=document.querySelector("#lyricScroll");
      window.clockTime=clockTime>26?24.05:27.05;Lyrics.tick(true);
      const line=scroller.querySelector("[aria-current]");
      const distance=()=>{
        const a=line.getBoundingClientRect(),b=scroller.getBoundingClientRect();
        return Math.abs(a.top+a.height/2-b.top-b.height/2);
      };
      const before=distance();
      await new Promise(resolve=>setTimeout(resolve,240));
      const during=distance();
      await new Promise(resolve=>setTimeout(resolve,480));
      return {before,during,after:distance()};
    });
    console.log(zoom,metrics);
    assert.ok(metrics.before>metrics.during && metrics.during>1 && metrics.after<2);
  }
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
