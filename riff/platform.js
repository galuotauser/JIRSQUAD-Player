'use strict';
const path=require('node:path');
const fs=require('node:fs');
const DATA_DIR=process.env.RIFF_DATA_DIR;
if(!DATA_DIR)throw Error('Missing private data directory');
const local=name=>path.join(DATA_DIR,name);
function resolveBinary(name){
 const file=path.join(process.env.MACLOURIER_TOOLS,name+'.exe');
 return fs.existsSync(file)?file:null;
}
module.exports={
 DATA_DIR,CACHE_DIR:local('tracks'),CUSTOM_LYRICS_DIR:local('custom-lyrics'),LYRICS_DIR:local('lyrics'),
 THUMBNAILS_DIR:local('thumbnails'),METADATA_PATH:local('metadata.json'),LIBRARY_DIR:local('library'),
 LIBRARY_PATH:local('library.json'),resolveDownloadDir:()=>local('library'),defaultDownloadDir:()=>local('library'),
 resolveBinary,clearBinaryCache(){},cookieJarHasYtLogin:()=>false,
 ytDlpCommand(args){
   const bin=resolveBinary('yt-dlp');
   if(!bin)throw Error('Missing yt-dlp');
   return {bin,args:['--ignore-config','--no-plugin-dirs','--js-runtimes','node:'+process.execPath,...args]};
 }
};
