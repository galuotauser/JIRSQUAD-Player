const {test}=require("node:test");
const assert=require("node:assert/strict");
const {bookmark,offset}=require("../local-playback.js");
test("resume only an unfinished file after re-opening that same recording",()=>{
  const t={local:true,id:"loc:test",preview:"blob:private",duration:225};
  const mark=bookmark(t,73.75,225);
  assert.deepEqual(mark,{id:"loc:test",offset:73});
  assert.equal(offset(mark,{...t,preview:"blob:new"}),73);
  assert.equal(offset(mark,{...t,id:"other"}),0);
  assert.equal(offset(mark,{...t,duration:55}),0);
  assert.equal(offset({...mark,offset:-3},t),0);
  for(const time of [0,4,223,Infinity,NaN])assert.equal(bookmark(t,time,225),null);
  assert.equal(bookmark({...t,local:false},10,225),null);
});

test("observe device changes only while selecting or using a specific output",async()=>{
  const {runInNewContext}=require("node:vm");
  const {readFileSync}=require("node:fs");
  let scans=0;
  const listeners=new Set(),routes=[],uiSettings={};
  const devices={
    addEventListener:(type,fn)=>listeners.add(fn),
    removeEventListener:(type,fn)=>listeners.delete(fn),
    async enumerateDevices(){scans++;return [];}
  };
  class AudioContext {async setSinkId(id){routes.push(id);}}
  const setup={addEventListener(type,fn){this[type]=fn;}};
  const select={replaceChildren(){}};
  const controls={"#outputDevice":select,"#outputSetup":setup,"#outputScan":{},"#outputStatus":{}};
  const sandbox={module:{},window:{AudioContext},navigator:{mediaDevices:devices},
    $:id=>controls[id],uiSettings,persistUi(){},ensureEqGraph(){},Option:class {}};
  runInNewContext(readFileSync(require.resolve("../local-playback.js"),"utf8"),sandbox);
  const player=sandbox.module.exports;
  player.init();
  await player.attach(new AudioContext());
  assert.equal(listeners.size,0);
  assert.equal(scans,0);
  setup.open=true;setup.toggle();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(scans,1);
  assert.equal(listeners.size,1);
  setup.open=false;setup.toggle();
  assert.equal(listeners.size,0);
  select.value="speakers";await select.onchange();
  assert.equal(listeners.size,1);
  assert.equal(uiSettings.outputDevice,"speakers");
  await [...listeners][0]();
  assert.equal(listeners.size,0);
  assert.equal(uiSettings.outputDevice,"");
  assert.deepEqual(routes,["speakers",""]);
});
