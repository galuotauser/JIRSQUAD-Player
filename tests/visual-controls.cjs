"use strict";
// Compare the actual rendered backdrop, independent of text and switching panels.
const {chromium}=require("playwright"),assert=require("node:assert/strict");
const path=require("node:path"),fs=require("node:fs"),{pathToFileURL}=require("node:url");
const out=path.resolve("build/personal-check");
fs.mkdirSync(out,{recursive:true});
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.MACLOURIER_BROWSER,args:["--mute-audio"]});
  try{
    const p=await browser.newPage({viewport:{width:1440,height:910},reducedMotion:"reduce"});
    const errors=[];
    p.on("pageerror",error=>errors.push(error.message));
    p.setDefaultTimeout(5000);
    await p.route(/^https?:/,r=>r.abort());
    await p.goto(pathToFileURL(path.resolve("index.html")).href);
    const slider=(id,n)=>p.locator('[data-visual="'+id+'"]').fill(String(n));
    const pixels=async()=>{
      const snap=await p.screenshot({clip:{x:220,y:170,width:800,height:450},
        style:"#windowBar,#app,#toasts{opacity:0!important}"});
      return p.evaluate(async data=>{
        const img=new Image();img.src=data;await img.decode();
        const c=document.createElement("canvas");c.width=img.width;c.height=img.height;
        const ctx=c.getContext("2d");ctx.drawImage(img,0,0);
        const a=ctx.getImageData(0,0,c.width,c.height).data;
        let light=0,detail=0;
        for(let i=4;i<a.length;i+=4){
          light+=a[i+1];detail+=Math.abs(a[i+1]-a[i-3]);
        }
        return {light:4*light/a.length,detail:4*detail/a.length};
      },"data:image/png;base64,"+snap.toString("base64"));
    };
    const measure=async tag=>{
      await slider("dim",0);await slider("blur",0);const clear=await pixels();
      await slider("blur",33);const blurred=await pixels();
      await slider("dim",100);const black=await pixels();
      assert.ok(clear.light>8&&blurred.detail<clear.detail*.65,tag+" blur "+JSON.stringify({clear,blurred}));
      assert.equal(black.light,0,tag+" 100% dim");
    };
    async function panels(percent,blur){
      await p.waitForTimeout(280);
      const styles=await p.evaluate(()=>{
        const ctx=document.createElement("canvas").getContext("2d");
        return Object.fromEntries(["#appearanceCard",".settings-nav","#importCard","#visuals","#waveSettings",
          "#windowBar","#sidebar","#playerBar","#shelf","#queueDrawer","#eqPanel","#trackMenu","#lookDock","#uploadZone"].map(id=>{
          const style=getComputedStyle($(id));ctx.clearRect(0,0,1,1);
          ctx.fillStyle=style.backgroundColor;ctx.fillRect(0,0,1,1);
          return [id,[ctx.getImageData(0,0,1,1).data[3],style.backdropFilter,style.opacity,$(id).getClientRects().length]];
        }));
      });
      for(const [id,[alpha,glass,opacity,visible]] of Object.entries(styles)){
        assert.ok(Math.abs(alpha-percent*2.55)<2,id+" "+alpha);
        assert.equal(glass,"blur("+blur+"px)",id);
        if(visible)assert.equal(opacity,"1",id);
      }
    }
    await p.evaluate(()=>{
      switchView("services");
      state.current={id:"visual",title:"Волны",artist:"Тест",source:"local",local:true,cover:"print-8.jpg"};
      updateNowPlaying();
    });
    await p.check("#coverBackground");await p.waitForSelector("#trackBackdrop img");
    await measure("cover");
    await p.setInputFiles("#localWalls","print-2.jpg");await p.waitForSelector("#wallMedia img");
    await p.check('[data-visual="tint"]');
    await measure("wallpaper with cover and tint");
    await p.uncheck("#coverBackground");await p.uncheck('[data-visual="tint"]');
    await measure("wallpaper");
    await slider("dim",42);await slider("blur",8);await slider("opacity",0);await panels(0,0);
    await slider("opacity",100);await panels(100,0);
    await slider("opacity",25);await slider("glass",12);await panels(25,12);
    await p.reload();await p.waitForSelector("#wallMedia img");
    await p.click("#settingsShortcut");await panels(25,12);
    assert.equal(await p.locator('[data-visual="blur"]').inputValue(),"8");
    assert.equal(await p.locator('[data-visual="dim"]').inputValue(),"42");
    await p.screenshot({path:path.join(out,"fixed-panels.png"),style:"#toasts{visibility:hidden}"});
    assert.deepEqual(errors,[]);
    console.log("PASS rendered cover, wallpaper, combined backdrop, panel opacity and blur, restart");
  }finally{await browser.close();}
})()
