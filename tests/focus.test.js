// Run from the MusicPlayer root using node --test tests/focus.test.js.
const test=require("node:test");
const assert=require("node:assert/strict");
const Focus=require("../focus.js");
test("fixed edition ignores legacy looks, preserving playback and network preferences",()=>{
  const legacy={theme:"pearl",font:"press",navigation:"right",heroStyle:"signal",wallSource:"file",miniPinned:true,
    gapless:true,autoFull:false,waveOnline:false,customAccent:"#123456",discord:false,followSystem:true};
  const fixed=Focus.settings(legacy);
  assert.equal(fixed.uiAccent,"#ff995e");
  assert.equal(fixed.navigation,"floating");
  assert.equal(fixed.heroStyle,"horizon");
  assert.equal(fixed.wallSource,"solid");
  assert.equal(fixed.font,"onest");
  assert.equal(fixed.followSystem,false);
  for(const key of ["gapless","autoFull","waveOnline","miniPinned","discord"])assert.equal(fixed[key],legacy[key]);
  assert.equal(legacy.font,"press");
});
test("color picker roundtrip without re-enabling previous palettes",()=>{
  assert.equal(Focus.settings({uiAccent:"#eE81d1"}).uiAccent,"#ee81d1");
  assert.equal(Focus.settings({uiAccent:"url(https://invalid/)"}).uiAccent,"#ff995e");
  assert.equal(Focus.settings({uiAccent:"#000000"}).uiAccent,"#000000");
});
test("different hues select a distinct scene independent of brightness",()=>{
  const hues=["#f03333","#ff962e","#FFF821","#26bb31","#13dfa9","#22DDEE","#2255ee","#7722EE","#ff49a9"];
  assert.equal(new Set(hues.map(Focus.scene)).size,hues.length);
  assert.equal(Focus.scene("#ff995e"),"amber");
  assert.equal(Focus.scene("#005500"),Focus.scene("#00ee00"));
  assert.equal(Focus.scene("#dcdcdc"),"silver");
});
test("badges use bundled assets, never a provider link",()=>{
  for(const key of ["spotify","soundcloud","yandex","vk","youtube","youtubeMusic","audius","apple","deezer"]){
    const html=Focus.badge(key);
    assert.match(html,/role="img"/);assert.match(html,/brands\/[\w-]+\.(?:png|svg)/);
    assert.doesNotMatch(html,/<a |href|data-action|onclick|↗/);
  }
  assert.doesNotMatch(Focus.badge('<script>'),/script/);
});


test("4.0 rollback keeps the legacy appearance, permissions and edited playback state",()=>{
  const old={theme:"ink",navigation:"right",font:"press",game:false,autoFull:false,waveOnline:false,discord:false,other:7};
  const prefs=Focus.settings(old);
  prefs.game=true; prefs.uiAccent="#23ad55";
  const persisted=Focus.persistable(prefs,old);
  assert.deepEqual(persisted,{...old,game:true,uiAccent:"#23ad55"});
  assert.equal(Focus.settings(persisted).font,"onest");
});

test("small controls stay visible even when the chosen color is almost black",()=>{
  assert.equal(Focus.controlColor("#ff995e"),"#ff995e");
  // The actual panel color follows the selected accent.
  for(const sample of ["#ff3366","#000000","#151517","#0025af","#202160","#221721","#980000"]){
    const value=Focus.controlColor(sample);
    const rgb=value.slice(1).match(/../g).map(h=>parseInt(h,16)/255);
    const lin=rgb.map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
    const luminance=.2126*lin[0]+.7152*lin[1]+.0722*lin[2];
    const panel=Focus.palette(sample,"dark")[4].slice(1).match(/../g).map(h=>parseInt(h,16)/255);
    const bg=panel.map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
    assert.ok((luminance+.05)/(.2126*bg[0]+.7152*bg[1]+.0722*bg[2]+.05)>=4.5,value);
    assert.equal(Focus.settings({uiAccent:sample}).uiAccent,sample);
  }
});

test("the dedicated light preference survives reload without rewriting dormant themes or permissions",()=>{
  const legacy={theme:"pearl",font:"press",uiAccent:"#0c1548",waveOnline:false,gapless:true,autoFull:false};
  const prefs=Focus.settings(legacy);
  assert.equal(Focus.mode(prefs.colorMode),"dark");
  prefs.colorMode="light";
  assert.deepEqual(Focus.persistable(prefs,legacy),{...legacy,colorMode:"light"});
  assert.equal(Focus.settings(Focus.persistable(prefs,legacy)).colorMode,"light");
  assert.equal(Focus.settings({colorMode:"custom"}).colorMode,"dark");
});

test("AA foreground contrast in both schemes, swatch not replaced by the artwork",()=>{
  const luminance=hex=>{
    const v=hex.slice(1).match(/../g).map(i=>parseInt(i,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
    return .2126*v[0]+.7152*v[1]+.0722*v[2]+.05;
  };
  for(const mode of ["light","dark"]){
    for(let i=0;i<256;i++){
      const hex="#"+[i,(i*17)%256,(i*73)%256].map(n=>n.toString(16).padStart(2,"0")).join("");
      const palette=Focus.palette(hex,mode);
      assert.equal(palette[6],hex);
      for(const bg of palette.slice(1,5)){
        const ratio=luminance(palette[7])/luminance(bg);
        assert.ok(Math.max(ratio,1/ratio)>=4.5,[mode,hex,palette[7],bg]);
      }
    }
  }
});
