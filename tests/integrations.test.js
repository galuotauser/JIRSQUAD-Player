const {test}=require("node:test");
const assert=require("node:assert/strict");
const {runInNewContext}=require("node:vm");
const {readFileSync}=require("node:fs");

function bridge(){
  const calls=[];
  let receive;
  const webview={addEventListener(_,fn){receive=fn;},postMessage(msg){calls.push(msg);}};
  const sandbox={window:{chrome:{webview}},setTimeout,clearTimeout,setInterval(){},crypto};
  const api=runInNewContext(readFileSync(require.resolve("../integrations.js"),"utf8")+
    "\n({remote,ensureSpotifyToken,soundcloudTrends})",sandbox);
  return {...api,calls,reply:(i,result,error)=>receive({data:{id:calls[i].id,result,error}})};
}

test("Late Spotify response cannot supply a previous account token or clear a new request",async()=>{
  const b=bridge();
  b.remote.connected=true;
  const first=b.ensureSpotifyToken();
  b.remote.epoch++;
  b.remote.access=null;
  const second=b.ensureSpotifyToken();
  b.reply(0,"previous");
  assert.equal(await first,null);
  const third=b.ensureSpotifyToken();
  assert.equal(b.calls.length,2);
  b.reply(1,"current");
  assert.equal(await second,"current");
  assert.equal(await third,"current");
});

test("SoundCloud coalesces concurrent fetches, handles failure, then allows refresh",async()=>{
  const b=bridge();
  const a=b.soundcloudTrends(), c=b.soundcloudTrends();
  assert.equal(b.calls.length,1);
  b.reply(0,null,"offline");
  assert.equal((await a).status,"network");
  assert.equal((await c).status,"network");
  const next=b.soundcloudTrends(true);
  assert.equal(b.calls[1].op,"sc.trends");
  assert.equal(b.calls[1].args.refresh,true);
  b.reply(1,{status:"empty",tracks:[]});
  assert.equal((await next).status,"empty");
});
