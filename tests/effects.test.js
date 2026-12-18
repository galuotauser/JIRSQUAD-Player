const {test}=require("node:test");
const assert=require("node:assert/strict");
const {headroom}=require("../effects.js");
test("flat/bypass leaves gain alone; positive bands reserve one dB",()=>{
  assert.equal(headroom(0,[0,0,0,0,0]).gain,1);
  const x=headroom(6,[3,4,-5,0,2]);
  assert.equal(x.attenuation,16);
  assert(20*Math.log10(x.gain)+3+4+2<=-1+1e-8);
  assert.equal(headroom(-6,[-6,0,0,0,0]).attenuation,0);
  assert.equal(headroom(6,[6],false).attenuation,0);
});
