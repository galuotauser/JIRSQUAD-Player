"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {snapshot,encodeLook,decodeLook}=require("../atlas.js");

test("theme v1 roundtrip retains only appearance settings",()=>{
  const source={theme:"custom",font:"onest",customPanel:"#191919",customNav:"#010101",
    wallDim:42,wallFit:"contain",wallSource:"artwork",wallBlur:"strong",weight:"bold",leading:"airy",
    transparency:"opaque",elementSize:"large",spacing:"roomy",deck:"dynamic",navigation:"floating",
    heroStyle:"signal",credential:"secret",game:true,wallpaper:"private"};
  const text=encodeLook("  Дома  ",source);
  assert.doesNotMatch(text,/secret|private|game/);
  assert.deepEqual(decodeLook(text),{name:"Дома",look:snapshot(source)});
  for(const [key,value] of Object.entries(source).slice(0,-3))assert.equal(decodeLook(text).look[key],value);
});
test("unsupported versions, code, unknown keys, invalid ranges and oversized inputs fail closed",()=>{
  const data=JSON.parse(encodeLook("A",{}));
  for(const look of [{theme:"toString"},{customIcon:"url(file://private)"},{wallDim:91},{wallDim:19},
    {css:"@import"},{navigation:"anything"},{motion:true},{constructor:"x"},JSON.parse('{"__proto__":{}}')])
    assert.throws(()=>decodeLook(JSON.stringify({...data,look:{...data.look,...look}})));
  for(const value of [null,{...data,version:2},{...data,format:"other"},{...data,look:[]},{...data,name:" "}])
    assert.throws(()=>decodeLook(JSON.stringify(value)));
  assert.throws(()=>decodeLook(" ".repeat(65537)+JSON.stringify(data)));
});
test("legacy profiles migrate without changing existing defaults",()=>{
  const old=snapshot({amoled:true,font:"mono",customAccent:"#FE2104",wallDim:45});
  assert.equal(old.theme,"amoled");assert.equal(old.font,"monocraft");
  assert.equal(old.navigation,"top");assert.equal(old.heroStyle,"vinyl");
  assert.equal(old.customAccent,"#FE2104");assert.equal(old.wallDim,45);
  assert.deepEqual(snapshot(old),old);
});
