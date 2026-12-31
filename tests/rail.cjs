"use strict";
// A fresh, muted, offline browser context. Never reads the live app profile.
const {chromium}=require("playwright");
const assert=require("node:assert/strict");
const path=require("node:path"),fs=require("node:fs");
const {pathToFileURL}=require("node:url");
const root=path.resolve(__dirname,".."),out=path.join(root,"build/edition421/rail-check");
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
      window.railInspect=()=>{
        const rail=$("#sidebar"),plate=$(".score-rail-plate"),smear=$(".score-rail-smear");
        const current=rail.querySelector("[aria-current=page]"),glyph=current?.querySelector("svg");
        const bounds=node=>node?Object.fromEntries(["x","y","width","height"]
          .map(k=>[k,+node.getBoundingClientRect()[k].toFixed(2)])):null;
        const style=getComputedStyle(current||rail);
        return {rail:bounds(rail),plate:bounds(plate),tab:bounds(current),scheme:document.body.dataset.scheme,
          selected:current?.dataset.view||current?.id,count:rail.querySelectorAll("[aria-current=page]").length,
          layers:rail.querySelectorAll(".score-rail-plate").length,isHidden:plate.hidden,
          plateAnimations:plate.getAnimations().length,smearAnimations:smear.getAnimations().length,
          opacity:+getComputedStyle(smear).opacity,smearFilter:getComputedStyle(smear).filter,
          buttonFilter:style.filter,glyphFilter:glyph?getComputedStyle(glyph).filter:null,
          buttonFill:style.backgroundColor,plateFill:getComputedStyle(plate,"::before").backgroundColor,
          ring:style.outlineStyle,focus:document.activeElement===current};
      };
      window.railClock=ms=>{
        for(const node of $$(".score-rail-plate,.score-rail-smear")){
          for(const anim of node.getAnimations()){
            anim.pause();anim.currentTime=ms;
          }
        }
        return railInspect();
      };
    });
    const check=()=>p.evaluate(()=>railInspect());
    const settle=()=>p.evaluate(()=>{
      for(const node of $$(".score-rail-plate,.score-rail-smear")){
        for(const anim of node.getAnimations())anim.finish();
      }
    });
    const snap=async(name)=>{
      const {rail}=await check();
      const clip={x:Math.max(0,Math.floor(rail.x)-7),y:Math.max(0,Math.floor(rail.y)-7),
        width:Math.ceil(rail.width)+14,height:Math.ceil(rail.height)+14};
      await p.screenshot({path:path.join(out,name+".png"),clip});
    };
    const close=(a,b,tol=1.5)=>Math.abs(a-b)<tol;
    const aligns=s=>["x","y","width","height"].every(k=>close(s.plate[k],s.tab[k]));
    const staticCheck=s=>{
      assert.equal(s.count,1);assert.equal(s.layers,1);assert.ok(!s.isHidden && aligns(s));
      assert.ok(!s.plateAnimations&&!s.smearAnimations&&!s.opacity);
      assert.equal(s.buttonFill,"rgba(0, 0, 0, 0)");
    };
    const initial=await check();
    staticCheck(initial);assert.equal(initial.selected,"home");
    await snap("01-dark-before");
    const start=await p.evaluate(()=>{ $(".nav-item[data-view=history]").click();return railClock(0); });
    assert.equal(start.selected,"history");
    assert.ok(close(start.plate.y,initial.tab.y)&&start.plate.y<start.tab.y-180);
    assert.ok(start.plateAnimations===1&&start.smearAnimations===1);
    const frames=[start];
    for(const t of [60,112,185,350]){
      const mid=await p.evaluate(t=>railClock(t),t);frames.push(mid);
      assert.equal(mid.selected,"history");
      assert.equal(mid.glyphFilter,"none");assert.equal(mid.buttonFilter,"none");
      assert.match(mid.smearFilter,/blur/);
      assert.ok(mid.plate.y>=frames.at(-2).plate.y-.1);
      await snap("02-dark-"+String(t).padStart(3,"0")+"ms");
    }
    assert.ok(frames[2].opacity>.4 && frames.at(-1).opacity<.01);
    await settle();await p.waitForFunction(()=>railInspect().plateAnimations===0);
    const landed=await check();
    staticCheck(landed);await snap("03-dark-settled");
    const reverse=await p.evaluate(()=>{
      $(".nav-item[data-view=home]").click();
      const before=railClock(95);
      $(".nav-item[data-view=artists]").click();
      const after=railClock(0);
      const smear=document.querySelector(".score-rail-smear").getAnimations()[0].effect.getKeyframes();
      const mid=railClock(100);
      return {before,after,mid,tail:smear[2].transform};
    });
    assert.ok(close(reverse.before.plate.y,reverse.after.plate.y,.6));
    assert.ok(reverse.mid.plate.y>reverse.after.plate.y);
    assert.equal(reverse.mid.selected,"artists");
    assert.match(reverse.tail,/px,\s*-\d/); // the trail extends opposite downward travel
    await settle();
    const integrity=await p.evaluate(async()=>{
      // Detect unexpected JS property writes during a full, unpaused transition.
      $(".nav-item[data-view=local]").click();
      const plate=$(".score-rail-plate"), smear=$(".score-rail-smear");
      let writes=0,frames=0;
      const observer=new MutationObserver(records=>writes+=records.length);
      observer.observe(plate,{subtree:true,attributes:true,attributeFilter:["style"]});
      const completion=plate.getAnimations()[0].finished;
      let id;
      const tick=()=>{frames++;id=requestAnimationFrame(tick);};
      id=requestAnimationFrame(tick);
      await completion;cancelAnimationFrame(id);observer.disconnect();
      return {writes,frames,selected:railInspect().selected};
    });
    assert.equal(integrity.writes,0);assert.ok(integrity.frames>3);
    await p.locator('.nav-item[data-view=library]').focus();
    await p.keyboard.press("Space");
    await settle();await p.waitForFunction(()=>railInspect().plateAnimations===0);
    const keyboard=await check();
    staticCheck(keyboard);
    assert.equal(keyboard.selected,"library");assert.ok(keyboard.focus&&keyboard.ring==="solid");
    await p.setViewportSize({width:640,height:500});
    await p.waitForFunction(()=>Math.abs(railInspect().tab.y-railInspect().plate.y)<1.5);
    const resized=await check();staticCheck(resized);
    await p.evaluate(()=>{
      $("#lookDock").showPopover();$("[data-color-mode=light]").click();$("#lookDock").hidePopover();
      switchView("home");
    });
    await settle();
    const light=await check();staticCheck(light);
    assert.equal(light.scheme,"light");assert.notEqual(light.plateFill,initial.plateFill);
    await snap("04-light-640");
    await p.evaluate(()=>{switchView("services");railClock(115);});
    await snap("05-light-flight-640");
    await p.emulateMedia({reducedMotion:"reduce"});
    await p.waitForFunction(()=>railInspect().plateAnimations===0);
    await p.evaluate(()=>switchView("home"));
    const reduced=await check();staticCheck(reduced);
    assert.equal(reduced.selected,"home");
    await snap("06-light-reduced-640");
    await p.emulateMedia({reducedMotion:"no-preference"});
    await p.evaluate(()=>{uiSettings.game=true;applyUi();switchView("services");});
    const game=await check();staticCheck(game);assert.equal(game.selected,"services");
    await p.evaluate(()=>{uiSettings.game=false;applyUi();switchView("album");});
    const internal=await check();
    assert.equal(internal.count,0);assert.ok(internal.isHidden);
    await p.evaluate(()=>switchView("home"));
    const returnHome=await check();staticCheck(returnHome);
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(out,"report.json"),JSON.stringify({initial,frames,landed,reverse,integrity,keyboard,resized,light,reduced,game,internal,returnHome,errors},null,2));
    console.log("PASS rail flight, mid-flight reversal, shade-only blur, keyboard focus, 640×500, both themes, reduced motion and game mode");
    console.log({flightFrames:integrity.frames,inlineStyleWrites:integrity.writes,midOpacity:frames[2].opacity,
      retargetDelta:Math.abs(reverse.before.plate.y-reverse.after.plate.y),lightFill:light.plateFill});
  }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
