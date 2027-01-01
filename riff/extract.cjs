// Run with Node and acorn 8 against the upstream server.js, revision in NOTICE.md.
const fs=require('fs'), acorn=require('acorn');
const src=fs.readFileSync(process.argv[2],'utf8');
const body=acorn.parse(src,{ecmaVersion:'latest',locations:true}).body;
const defs=new Map(),used=new Set();
for(const node of body){
 if(node.id)defs.set(node.id.name,node);
 for(const d of node.declarations||[]){
   if(d.id.name)defs.set(d.id.name,node);
   for(const p of d.id.properties||[])defs.set(p.value.name,node);
 }
}
function walk(obj){
 if(!obj||typeof obj!=='object')return;
 if(obj.type==='Identifier')return use(defs.get(obj.name));
 for(const k of Object.keys(obj))if(k!=='loc')walk(obj[k]);
}
function use(node){
 if(!node||used.has(node))return;
 used.add(node);walk(node);
}
const names='ytmusicSearch directYoutubeSearch parseSmartArtistAndTitle handleSpotifyImport handleAppleImport handleYandexImport handleVkImport handlePlaylistImport handleTikTokImport handleStreamInfo handleLyrics handleLyricsCandidates handleTranslate fetchWordLevelLyrics wordLinesToLrc scoreStreamCandidate getSourceOrderForCycle findCachedFile saveTrackSource getMetaCacheId queryGoogleTranslateFallback pruneDiskCache readConfiguredCacheLimitGb'.split(' ');
for(const key of names){if(!defs.has(key))throw Error(key);use(defs.get(key))}
for(const node of body)if([553,554,555,556,557,560,874,723,1064].includes(node.loc.start.line))use(node);
let result=body.filter(n=>used.has(n)).map(n=>src.slice(n.start,n.end)).join('\n\n');
result=result.replace('&sl=auto&tl=', '&sl=en&tl=');
if(result.includes('http.createServer('))throw Error('HTTP router included');
result=result.replace("require('../shared/platform')","require('./platform')").replace("require('../../search-text')","require('./search-text')").replace("require('../shared/logger')","require('./logger')");
result=result.replace("if (!finalArgs.includes('--geo-bypass')) prependFlags.push('--geo-bypass');","prependFlags.push('--ignore-config', '--no-geo-bypass');");
fs.writeFileSync(__dirname+'/engine.js','// Adapted from rootscripts/riff 0.8.2 (AGPL-3.0). See NOTICE.md.\n'+result+'\nmodule.exports={'+names.join(',')+'};\n');

