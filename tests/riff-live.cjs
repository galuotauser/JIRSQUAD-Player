// Online end-to-end decoding and seek check using temporary storage and muted Chromium.
const {chromium}=require('playwright'),path=require('node:path');
const {spawn}=require('node:child_process');
const script=[
 'import json,sys,tempfile',
 'from pathlib import Path',
 'from full_audio import AudioServer',
 'from desktop import Bridge',
 'with tempfile.TemporaryDirectory() as folder, AudioServer() as server:',
 ' server.worker.data=Path(folder)',
 ' bridge=Bridge(None,True,True)',
 ' bridge.media=server',
 ' link="https://music.yandex.ru/album/419460/track/71263"',
 ' data=bridge.invoke("riff.import",dict(url=link))',
 ' stream=bridge.invoke("riff.resolve",dict(**data["tracks"][0],origin=data["platform"]))',
 ' print(json.dumps(dict(link=link,data=data,stream=stream,port=server.server_port)),flush=True)',
 ' sys.stdin.readline()'
].join('\n');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.MACLOURIER_BROWSER,args:['--mute-audio']});
 const proc=spawn('python',['-u','-c',script],{stdio:['pipe','pipe','inherit']});
 try{
  const fixture=await new Promise((resolve,reject)=>{
    proc.on('exit',()=>reject(Error('Bridge exited')));
    require('node:readline').createInterface({input:proc.stdout}).once('line',line=>resolve(JSON.parse(line)));
  });
  const page=await browser.newPage();
  page.on("pageerror",err=>console.log(err.message));
  page.on("console",msg=>{if(msg.text().startsWith("riff."))console.log(msg.text());});
  await page.addInitScript(({data,stream})=>{
    localStorage.nw_ui=JSON.stringify({autoFull:true,waveOnline:false});
    const channel=new EventTarget();
    channel.postMessage=({id,op})=>{
      if(!id)return;console.log(op);
      const result=op==='riff.import'?data:op==='riff.resolve'?stream:null;
      setTimeout(()=>channel.dispatchEvent(new MessageEvent('message',{data:{id,result,error:result?null:'Disabled in test'}})),5);
    };
    window.chrome.webview=channel;
  },fixture);
  await page.route('**/*',async r=>{
    const url=new URL(r.request().url()),route=url.pathname;
    if(url.origin!=='https://player.test')return r.abort();
    if(route===fixture.stream.preview){
      const range=r.request().headers().range || 'bytes=0-';
      const response=await page.request.get('http://127.0.0.1:'+fixture.port+route.slice(9),{headers:{range}});
      console.log(range,response.status(),response.headers()["content-type"]);return r.fulfill({response});
    }
    if(!/^\/(?:[\w.-]+\/)*[\w.-]+\.(?:js|css|html|jpg|webp|png|ttf|svg|woff2?)$/.test(route))return r.abort();
    await r.fulfill({path:path.resolve('.'+route)}).catch(()=>r.abort());
  });
  await page.goto('https://player.test/index.html');
  await page.waitForSelector('#launch',{state:'hidden'});
  await page.evaluate(link=>Collection.openImport('auto',link),fixture.link);
  await page.click('#quickImportBtn');
  await page.click('#playPlaylistBtn');
  await page.waitForFunction(()=>state.playing && audio.currentTime>0.3,null,{timeout:25000});
  console.log(await page.evaluate(()=>[state.current?.title, state.playing, audio.error?.message, audio.currentTime, audio.duration, audio.readyState,document.querySelector("#toasts").innerText]));

  const result=await page.evaluate(()=>{
    audio.currentTime=125;
    return {title:state.current.title,origin:state.current.source,provider:playingSource.provider,duration:audio.duration};
  });
  await page.waitForFunction(()=>audio.currentTime>125.25 && !audio.seeking);
  console.log('PASS playback and seek',result);
 }finally{
  for(const ctx of browser.contexts())for(const page of ctx.pages())await page.unrouteAll({behavior:'wait'});
  await browser.close();proc.stdin.end();
 }
})().catch(err=>{console.error(err);process.exitCode=1;});
