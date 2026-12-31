// Compare the packaged baseline and source UI in new, offline browser contexts.
const {chromium}=require("playwright"),path=require("node:path"),{pathToFileURL}=require("node:url");
const assert=require("node:assert/strict");
async function measure(browser,root){
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  try{
    await page.route(/^https?:/,r=>r.abort());
    await page.route("**/hls.min.js",r=>r.fulfill({path:"build/webview2-1.0.3856.49/hls.min.js"}));
    await page.goto(pathToFileURL(path.resolve(root,"index.html")).href);
    await page.waitForSelector("#waveGrid .track-card");
    await page.waitForSelector("#launch",{state:"hidden"});
    return await page.evaluate(async()=>{
      await document.fonts.ready;
      state.liked=Array.from({length:5000},(_,i)=>({...DEMO[i%10],id:"record"+i,title:"Запись "+i}));
      renderUserLists();switchView("library");
      const frame=()=>new Promise(requestAnimationFrame);
      const nav=[],home=[],library=[],durations=[];
      for(let n=0;n<6;n++){
        const start=performance.now();
        switchView(n%2?"library":"home");
        document.querySelector("#main").getBoundingClientRect();
        nav.push(performance.now()-start);(n%2?library:home).push(nav.at(-1));
        let last=await frame();
        for(let i=0;i<20;i++){
          document.querySelector("#main").scrollTop=i*23;
          const now=await frame();
          durations.push(now-last);last=now;
        }
      }
      const pct=(a,p)=>+a.sort((x,y)=>x-y)[Math.floor(p*a.length)].toFixed(2);
      return {homeMs:pct(home,.5),libraryMs:pct(library,.5),navMedianMs:pct(nav,.5),frameP95Ms:pct(durations,.95),longFrames:durations.filter(d=>d>25).length,
        totalFrames:durations.length,rows:document.querySelectorAll("#libraryTracks .track-row").length};
    });
  }finally{await page.close()}
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.MACLOURIER_BROWSER,args:["--mute-audio"]});
  try{
    for(let i=0;i<3;i++)for(const root of (i===1?process.argv.slice(2).reverse():process.argv.slice(2))){
      const result=await measure(browser,root);
      console.log(root,result);assert.equal(result.rows,80);
    }
  }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
