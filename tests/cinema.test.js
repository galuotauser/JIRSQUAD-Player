const {test}=require("node:test");
const assert=require("node:assert/strict");
const {strongest,tones,sample,boundedCache}=require("../cinema.js");
const luminance=hex=>{
  const [r,g,b]=hex.slice(1).match(/../g).map(c=>{
    const v=parseInt(c,16)/255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
  });
  return .2126*r+.7152*g+.0722*b;
};
test("covers ignore fully transparent, nearly white and black pixels",()=>{
  assert.equal(strongest(new Uint8Array([0,0,0,255,255,255,255,255,255,61,23,0])),null);
  const cyan=[33,153,211,255],red=[221,28,40,255];
  assert.deepEqual(strongest(new Uint8Array([...red,...cyan,...cyan,...cyan])),cyan.slice(0,3));
});
test("dark cover theme maintains contrast independent of hue",()=>{
  for(const color of [[39,220,17],[220,39,17],[39,17,220],[200,200,200],[105,74,201]]){
    const t=tones(color);
    assert.match(t.atmosphere,/^#[a-f0-9]{6}$/);
    for(const fg of [t.theme[6],t.theme[8],t.theme[9]]){
      const ratio=(luminance(fg)+.05)/(luminance(t.theme[3])+.05);
      assert(ratio>4.5,ratio);
    }
  }
});
test("artwork cache bounds memory and caches unreadable covers",()=>{
  const cache=boundedCache(2);
  cache.set("a",null);cache.set("b",22);
  assert.equal(cache.get("a"),null);
  cache.set("c",33);
  assert.equal(cache.get("b"),undefined);
  assert.equal(cache.get("c"),33);
});

test("two distinct light sources from the same downsample, safe fallback without information",()=>{
  const warm=[210,84,21,255], cool=[34,85,191,255];
  const colors=sample(Uint8Array.from([...warm,...cool,...warm]));
  assert.equal(colors.atmosphere,tones(warm.slice(0,3)).atmosphere);
  assert.equal(colors.edge,tones(cool.slice(0,3)).atmosphere);
  assert.notEqual(colors.atmosphere,colors.edge);
  assert.equal(sample(Uint8Array.from([0,0,0,255,255,255,255,255])),null);
  assert.match(sample(Uint8Array.from(warm)).edge,/^#[a-f0-9]{6}$/);
});
