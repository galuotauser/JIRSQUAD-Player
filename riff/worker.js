'use strict';
// Private JSON lines transport. No listening socket or Electron routes.
const {EventEmitter}=require('node:events');
const {createHash}=require('node:crypto');
const fs=require('node:fs'),path=require('node:path');
const platform=require('./platform');
const e=require('./engine');
console.log=console.warn=console.error=()=>{};
function invoke(handler,params,...args){
 return new Promise((resolve,reject)=>{
   const res=Object.assign(new EventEmitter(),{
     writableEnded:false,writeHead(){},setHeader(){},
     end(body){
       if(this.writableEnded)return;
       this.writableEnded=true;this.emit('finish');
       try{resolve(JSON.parse(body))}catch(err){reject(err)}
     }
   });
   const req={url:'/?'+new URLSearchParams(params),headers:{}};
   Promise.resolve(handler(req,res,...args)).catch(reject);
 });
}
const text=(value,n=240)=>String(value||'').trim().slice(0,n);
const origins={
 yandex:['music.yandex.ru','music.yandex.com','music.yandex.kz','music.yandex.by'],
 spotify:['open.spotify.com','spotify.link'],apple:['music.apple.com'],deezer:['deezer.com','www.deezer.com','link.deezer.com','deezer.page.link'],
 vk:['vk.com','vk.ru','m.vk.com','m.vk.ru','music.vk.com'],
 youtube:['www.youtube.com','youtube.com','m.youtube.com','youtu.be'],youtubeMusic:['music.youtube.com'],
 soundcloud:['soundcloud.com','www.soundcloud.com','on.soundcloud.com','m.soundcloud.com'],
 tiktok:['tiktok.com','www.tiktok.com','vm.tiktok.com','vt.tiktok.com','m.tiktok.com']
};
async function readPlaylist(args){
 const url=new URL(text(args.url,3000));
 const provider=Object.keys(origins).find(p=>origins[p].includes(url.hostname));
 if(!provider||url.protocol!=='https:'||url.port||url.username||url.password)throw Error('Unsupported playlist URL');
 const fn=url.hostname==='spotify.link'?e.handlePlaylistImport:{yandex:e.handleYandexImport,apple:e.handleAppleImport,spotify:e.handleSpotifyImport,
   tiktok:e.handleTikTokImport,vk:e.handleVkImport}[provider]||e.handlePlaylistImport;
 const result=await invoke(fn,{platform:provider},provider==='vk'?{url:url.href}:url.href);
 if(!result.success||!result.tracks?.length)throw Error(result.code||'No public tracks');
 return {platform:provider,name:text(result.name),partial:Boolean(result.skipped||result.limited||result.hasMore||result.total>result.tracks.length),tracks:result.tracks.map(t=>({
   id:text(t.id||t.spotifyId,96),title:text(t.title||t.name),artist:text(t.artist||t.uploader),album:text(t.album),
   duration:Math.round(Number(t.duration)||0),cover:text(t.cover||t.thumbnail,2048),url:text(t.url,2048)
 })).filter(t=>t.title)};
}
async function search(a){
 const query=text(a.query,180);
 if(!query)return [];
 const songs=await e.ytmusicSearch(query,{limit:20,timeoutMs:4000,maxRetries:0,fallback:false});
 const source=songs.length?'youtubeMusic':'youtube';
 const rows=songs.length?songs:await e.directYoutubeSearch(query,true,20);
 return rows.filter(t=>/^[\w-]{11}$/.test(t.id)&&t.title&&t.artist).map(t=>{
   const {artist,title}=songs.length?t:e.parseSmartArtistAndTitle(t.title,t.artist);
   return {id:source+':'+t.id,riffId:t.id,source,title:text(title),artist:text(artist),
     album:text(t.album),duration:Number(t.duration)||0,preview:'',
     cover:'https://i.ytimg.com/vi/'+t.id+'/hqdefault.jpg',
     external:{[source]:'https://'+(songs.length?'music':'www')+'.youtube.com/watch?v='+t.id}};
 });
}
async function resolve(a){
 const title=text(a.title),artist=text(a.artist);
 if(!title||!artist)return null;
 const choices=['ytmusic','soundcloud','youtube'];
 const origin=({yandex:'yandex',vk:'vk',apple:'apple',deezer:'deezer',youtube:'youtube',youtubeMusic:'ytmusic',tiktok:'tiktok',soundcloud:'soundcloud'})[a.origin]||'spotify';
 const exactId=origin==='tiktok'?/^tt_[\w-]{1,90}$/.test(a.id):origin==='soundcloud'?/^\d+$/.test(a.id):
   ['youtube','ytmusic'].includes(origin)&&/^[\w-]{11}$/.test(a.id);
 const id=exactId?a.id:e.getMetaCacheId(artist,title);
 const params={q:artist+' '+title,platform:origin,quality:'high',allowCache:'1',prefetch:a.prefetch?'1':'0'};
 if(choices.includes(a.source))params.source=a.source;
 if(a.switch)params.switchSource='1';
 if(a.reset){params.bust="1";params.resetSource="1";params.source="ytmusic";}
 if(params.source)params.bust="1";
 if(a.blocked)params.blocked=text(a.blocked);
 const url=origin==='soundcloud'&&exactId?'https://api.soundcloud.com/tracks/'+id:
   exactId&&origin!=='tiktok'?'https://www.youtube.com/watch?v='+id:'';
 const result=await invoke(e.handleStreamInfo,params,url,id,origin,title,artist,Number(a.duration)||0,'',24);
 if(!result.success)return null;
 const meta=result.sourceMeta||{};
 const file=result.isLocal?await e.findCachedFile(result.cachedId||id):null;
 if(result.isLocal&&!file)return null;
 return {id:text(result.resolvedId||meta.id||id),provider:meta.platform||origin,
   file,stream:result.rawStreamUrl||'',title:text(meta.title)||title,artist:text(meta.artist)||artist};
}
const hash=s=>createHash('sha256').update(s).digest('hex');
async function lyrics(a){
 const title=text(a.title),artist=text(a.artist),duration=Number(a.duration)||0;
 if(!title||!artist)return null;
 const file=path.join(platform.DATA_DIR,'choice-'+hash(JSON.stringify([title,artist,duration]))+'.json');
 let saved={rejected:[]};
 try{saved=JSON.parse(fs.readFileSync(file,'utf8'))}catch{}
 if(['lyricsplus','apple-music','musixmatch','netease','kugou','qqmusic','lrclib','genius'].includes(a.provider)){
   const data=await invoke(e.handleLyrics,{},title,artist,true,a.provider,duration,true);
   if(!data.lyrics)return null;
   const choice=/\[\d+:\d+/.test(data.lyrics)?{synced:data.lyrics,provider:data.provider}:{plain:data.lyrics,provider:data.provider};
   fs.writeFileSync(file,JSON.stringify({...saved,choice}));
   return choice;
 }
 if(!a.again&&saved.choice)return saved.choice;
 const fingerprint=s=>hash(s.replace(/\[[^\]]*\]|<[^>]*>|\s/g,'').toLowerCase());
 if(a.again&&a.previous)saved.rejected=[...new Set([...saved.rejected,fingerprint(text(a.previous,120000))])].slice(-30);
 function format(body,provider){
   if(!body||saved.rejected.includes(fingerprint(body)))return null;
   return /\[\d+:\d+/.test(body)?{synced:body,provider}:{plain:body,provider};
 }
 if(!a.again){
   const data=await invoke(e.handleLyrics,{},title,artist,true,'auto',duration,false);
   if(data.instrumental)return {instrumental:true};
   const choice=format(data.lyrics,data.provider);
   if(choice)return choice;
 }
 const result=await invoke(e.handleLyricsCandidates,{}, {title,artist,duration});
 const options=(result.candidates||[]).map(t=>({...t,score:e.scoreStreamCandidate(title,artist,duration,
   {title:t.trackName,artist:t.artistName,duration:t.duration})+(t.syncedLyrics?15:0)})).filter(t=>t.score>=40).sort((a,b)=>b.score-a.score);
 for(const t of options){
   const choice=format(t.syncedLyrics||t.plainLyrics,t.provider);
   if(!choice)continue;
   fs.writeFileSync(file,JSON.stringify({...saved,choice}));
   return choice;
 }
 return null;
}
async function run(op,args){
 switch(op){
 case 'search':return search(args);
 case 'import':return readPlaylist(args);
 case 'resolve':return resolve(args);
 case 'lyrics':return lyrics(args);
 case 'translate':{
   if(!Array.isArray(args.lines)||args.lines.length>800)throw Error('Invalid lines');
   if(args.to && args.to!=='ru')throw Error('Only English to Russian is supported');
   const lines=args.lines.map(l=>text(l,800)),indices=require('./english')(lines);
   const result=lines.map(()=>'');
   if(!indices.length)return result;
   const r=await invoke(e.handleTranslate,{},indices.map(i=>lines[i]),'ru');
   indices.forEach((i,j)=>{result[i]=r.translations?.[j]||'';});
   return result;
 }
 default:throw Error('Unknown operation');
 }
}
if(require.main===module){
 const input=require('node:readline').createInterface({input:process.stdin});
 input.on('line',async line=>{
   let id;
   try{
     const req=JSON.parse(line);id=req.id;
     const result=await run(req.op,req.args);
     process.stdout.write(JSON.stringify({id,result})+'\n');
   }catch(err){process.stdout.write(JSON.stringify({id,error:err.message})+'\n')}
 });
 input.on('close',()=>process.exit(0));
}
module.exports={run};
