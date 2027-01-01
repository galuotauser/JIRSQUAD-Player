// Isolated style/contract check. Does not replace focus-ui.cjs or EXE verification.
const {chromium}=require("playwright");
const path=require("node:path"),assert=require("node:assert/strict");
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.MACLOURIER_BROWSER,args:["--mute-audio"]});
 try{
  const p=await browser.newPage();
  await p.setContent('<body data-font="onest"><div id="app"><div id="main"><div id="view-home"><div class="mix-heading"><div class="wave-sky"><div class="wave-frame"><div class="sun-mark"></div></div></div><div class="wave-copy"><h1>Моя волна</h1></div></div></div><div id="appearanceCard"><label><input data-accent-picker type="color"><output></output></label></div><aside id="lookDock" popover><label><input data-accent-picker type="color"><output></output></label></aside></div></div></body>');
  await p.addStyleTag({path:path.resolve("focus.css")});
  await p.addScriptTag({path:path.resolve("focus.js")});
  await p.evaluate(()=>{
    window.uiSettings=Focus.settings({waveOnline:false,gapless:true,autoFull:false});
    window.writes=0;
    window.persistUi=()=>{window.writes++;window.saved=JSON.stringify(uiSettings);};
    window.Studio={appearance(){Focus.apply(uiSettings.uiAccent)}};
    Focus.init();
  });
  const result=await p.evaluate(async()=>{
    const grades=[],first=document.querySelector("input");
    for(const c of ["#ff995e","#2255ee","#fd33af","#999999","#ffde22","#2caf40","#13dfa9","#8119ee","#22ddee","#ff1010"]){
      const before=window.writes;
      for(const value of ["#ab3212","#ab3322",c]){
        first.value=value;first.dispatchEvent(new Event("input",{bubbles:true}));
      }
      await new Promise(requestAnimationFrame);
      if(document.querySelector("#lookDock input").value!==c)throw Error("picker drift");
      if(window.writes!==before)throw Error("persisted an intermediate color");
      first.dispatchEvent(new Event("change",{bubbles:true}));
      if(window.writes!==before+1)throw Error("expected one commit");
      const profile=JSON.parse(window.saved);
      if(profile.uiAccent!==c||profile.autoFull||profile.waveOnline||!profile.gapless)throw Error("state drift");
      grades.push(Focus.photos[document.body.dataset.scene]);
    }
    return grades;
  });
  assert.deepEqual(result,["amber","blue","rose","silver","gold","jade","jade","violet","blue","amber"]);
  for(const [width,height] of [[640,500],[1024,710],[1440,900],[1920,1080]]){
    await p.setViewportSize({width,height});
    const geo=await p.evaluate(()=>{
      const r=q=>document.querySelector(q).getBoundingClientRect();
      let f=r(".wave-frame"),l=r(".sun-mark"),b=r(".wave-sky");
      return {x:Math.abs(f.x+f.width*.73-l.x-l.width/2),y:Math.abs(f.y+f.height*.54-l.y-l.height/2),
        inside:l.right<=b.right&&l.left>=b.left&&l.top>=b.top&&l.bottom<=b.bottom};
    });
    assert.ok(geo.x<.3&&geo.y<.3&&geo.inside,JSON.stringify(geo));
  }
  console.log("Isolated component: 10 accent families mapped to 7 photos, synchronized picker pair, consent retained, 4 geometry checks passed.");
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1;});

