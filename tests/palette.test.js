const {test}=require("node:test");
const assert=require("node:assert/strict");
const {derive,contrast}=require("../palette.js");
test("each custom foreground contrasts with all four surfaces",()=>{
  for(const customBase of ["#000000","#333333","#7a7a7a","#aaaaaa","#ffffff","#fa2610","#0000ff","#00ff00","#ffff00","#ff00ff"]){
    for(const customAccent of [customBase,"#666666","#ffa14a","#000000","#eeeeee"]){
      const tokens=derive({customBase,customAccent});
      for(const bg of tokens.slice(1,5))for(const ink of tokens.slice(6))
        assert.ok(contrast(bg,ink)>=4.5,[customBase,bg,ink].join(", "));
    }
  }
});
test("invalid saved colors never become CSS or markup",()=>{
  assert.deepEqual(derive({customBase:[],customAccent:'"><img src=X>'}),derive());
});
