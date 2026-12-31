// Isolated browser profile, deterministic service responses, no network.
const {chromium}=require('playwright');
const {pathToFileURL}=require('node:url');
const path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.MACLOURIER_BROWSER,args:['--mute-audio']});
 try{
  const p=await browser.newPage({viewport:{width:1440,height:940}});
  p.setDefaultTimeout(6000);
  const errors=[];
  p.on('pageerror',e=>errors.push(String(e)));
  await p.route(/^https?:/,r=>r.abort());
  await p.addInitScript(()=>{
    localStorage.nw_ui=JSON.stringify({waveOnline:false,autoFull:true});
    let imports=0;
    const channel=new EventTarget();
    window.calls=[];
    channel.postMessage=({id,op,args})=>{
      if(!id)return;
      calls.push({op,args});
      let result;
      if(op==='riff.import')result={name:'Example',platform:'yandex',tracks:['Yellow','Clocks'].slice(0,++imports).map(title=>({title,artist:'Coldplay',duration:266}))};
      if(op==='riff.lyrics')result={provider:'netease',synced:'[00:00.00]<00:00.00>One <00:01.00>two\n[00:02.00]Three'};
      if(op==='riff.translate')result=['Один два','Три'];
      setTimeout(()=>channel.dispatchEvent(new MessageEvent('message',{data:{id,result,error:result?null:'Offline'}})),10);
    };
    window.chrome.webview=channel;
  });
  await p.goto(pathToFileURL(path.resolve('index.html')).href);
  await p.waitForSelector('#launch',{state:'hidden'});
  const side=await p.evaluate(()=>{
    const style=getComputedStyle(document.querySelector("#sidebar"));
    return [style.backgroundColor,style.backdropFilter];
  });
  assert.match(side[0],/rgba|\//);
  assert.match(side[1],/blur/);
  await p.evaluate(()=>Collection.openImport('auto','https://music.yandex.ru/album/419460'));
  await p.check('#quickSync');
  await p.click('#quickImportBtn');
  await p.waitForFunction(()=>state.playlists[0]?.syncEnabled);
  await p.click('#syncPlaylist');
  await p.waitForFunction(()=>state.playlists[0]?.tracks.length===2);
  assert.deepEqual(await p.evaluate(()=>state.playlists[0].tracks.map(t=>t.title)),['Yellow','Clocks']);
  await p.locator('#playlistTracks .track-row').first().click({button:'right'});
  await p.click('[data-action="recording-source"]');
  await p.click('#modalRoot [data-provider="ytmusic"]');
  await p.waitForFunction(()=>calls.some(c=>c.op==='riff.resolve'&&c.args.source==='ytmusic'));
  await p.evaluate(()=>{$("#lyricsBtn").click();});
  await p.waitForSelector('.lyricLine.enhanced');
  await p.click('#lyricOptions');
  assert.equal(await p.locator('[data-lang="en"]').count(),0);
  await p.click('[data-lang="ru"]');
  assert.equal(await p.locator('.lyricTranslation').first().innerText(),'Один два');
  await p.click('#lyricTranslate');
  assert.equal(await p.locator('.lyricTranslation').count(),0);
  await p.click('#lyricTranslate');
  assert.equal(await p.evaluate(()=>calls.filter(c=>c.op==='riff.translate').length),1);
  await p.click('#lyricFocus');
  await p.waitForSelector('#fsView.lyrics-centered');
  assert.ok(await p.isVisible('#fsPlayBtn'));
  assert.equal(await p.evaluate(()=>getComputedStyle(document.querySelector('.lyricLine')).textAlign),'center');
  await p.click('#lyricFocus');
  await p.setInputFiles('#lyricFile',{name:'ru.lrc',mimeType:'text/plain',buffer:Buffer.from('[00:00]Ветер в поле')});
  await p.waitForSelector('#lyricTranslate',{state:'hidden'});
  await p.evaluate(()=>closeFs());
  await p.setInputFiles('#exportsFile',{name:'sample.csv',mimeType:'text/csv',buffer:Buffer.from('Title,Artist,Duration,Playlist\nA,B,3:20,Apple')});
  await p.waitForFunction(()=>state.playlists[0]?.name==='Apple');
  assert.equal(await p.evaluate(()=>state.playlists[0].tracks[0].duration),200);
  assert.deepEqual(errors,[]);
  console.log('PASS import, sync, manual source, enhanced lyrics, translation and CSV');
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
