const {test}=require("node:test");
const assert=require("node:assert/strict");
const {snapshot,cleanLooks,effectiveTheme}=require("../atlas.js");

test("3.4: existing font, colour, motion and density survive adding new fields",()=>{
  const existing={theme:"custom",font:"literata",customBase:"#abcdef",customAccent:"#FE2104",atmosphere:false,motion:"off",density:"compact",waveCards:false};
  const look=snapshot(existing);
  for(const [key,val] of Object.entries(existing))assert.equal(look[key],val);
  assert.equal(look.navigation,"top");assert.equal(look.winZoom,"100");assert.equal(look.maxZoom,"auto");
  assert.deepEqual(snapshot(look),look);
});
test("appearance snapshots cannot copy account, history or playback settings",()=>{
  const source={...snapshot(),crossfade:true,discord:true,credential:"private",miniPinned:true,wallpaper:"file",history:["A"]};
  assert.deepEqual(snapshot(source),snapshot());
  const [{look}]=cleanLooks([{name:"Test",look:source}]);
  assert.deepEqual(look,snapshot());
});
test("bad values cannot reach colour tokens, selectors or native zoom",()=>{
  const bad={navigation:"invalid",miniAnchor:"NONE",customAccent:"url(https://example.invalid)",customBase:123456,theme:"toString",font:"__proto__",maxZoom:"1000",winZoom:125,progress:"bad",showBadges:0};
  assert.deepEqual(snapshot(bad),snapshot());
  assert.deepEqual(snapshot(null),snapshot());
  assert.deepEqual(cleanLooks([null,{},"bad",{name:"  ",look:{}},{name:"A"}]),[]);
});
test("stored sets stay bounded and independent of pending edits",()=>{
  const raw={name:"  Home  ",look:{miniMeter:"ring",corners:"square",winZoom:"90",maxZoom:"110"}};
  const saved=cleanLooks(Array(40).fill(raw));
  assert.equal(saved.length,12);assert.equal(saved[0].name,"Home");
  raw.look.corners="round";saved[1].look.corners="small";
  assert.equal(saved[0].look.corners,"square");assert.equal(saved[0].look.winZoom,"90");
  assert.equal(saved[0].look.maxZoom,"110");assert.equal(saved[0].look.miniMeter,"ring");
});
test("system follows Windows without rewriting the chosen palette",()=>{
  const s=snapshot({followSystem:true,theme:"violet"});
  assert.equal(effectiveTheme(s,true),"pearl");assert.equal(effectiveTheme(s,false),"dynamic");
  s.followSystem=false;assert.equal(effectiveTheme(s,true),"violet");
});
