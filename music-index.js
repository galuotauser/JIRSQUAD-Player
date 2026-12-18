/* Read-only view over records the user already has. Provider IDs stay intact. */
"use strict";
const MusicIndex=(()=>{
  const text=value=>String(value??"").normalize("NFKD").replace(/\p{Diacritic}/gu,"").toLowerCase().trim();
  function entries({local=[],liked=[],playlists=[],history=[]}={}){
    const unique=new Map();
    for(const group of [local,liked,...playlists.map(p=>p?.tracks||[]),history]){
      for(const track of group){
        if(!track || !track.source || !track.title || track.id==null)continue;
        const id=String(track.source)+"\u0000"+String(track.id);
        if(!unique.has(id))unique.set(id,track);
      }
    }
    return [...unique.values()];
  }
  function sources(tracks){
    const count=new Map();
    for(const track of tracks)count.set(track.source,(count.get(track.source)||0)+1);
    return count;
  }
  const collator=new Intl.Collator("ru",{numeric:true,sensitivity:"base"});
  const normalized=new WeakMap();
  function metadata(t){
    const value=[t.title,t.artist,t.album].join(" ");
    let old=normalized.get(t);
    if(!old || old.value!==value){
      old={value,search:text(value)};
      normalized.set(t,old);
    }
    return old.search;
  }
  function select(tracks,source="all",query="",order="default"){
    const terms=text(query).split(/\s+/).filter(Boolean);
    const result=tracks.filter(t=>{
      if(source!=="all" && t.source!==source)return false;
      if(!terms.length)return true;
      const haystack=metadata(t);
      return terms.every(term=>haystack.includes(term));
    });
    if(["title","artist","album"].includes(order))
      result.sort((a,b)=>collator.compare(a[order]||"",b[order]||""));
    return result;
  }
  // Track position by index, including repeated instances of the same recording.
  function move(queue,current,from,to){
    if(![from,to].every(n=>Number.isInteger(n) && n>=0 && n<queue.length) || from===to)return current;
    queue.splice(to,0,queue.splice(from,1)[0]);
    if(from===current)return to;
    if(from<current && to>=current)return current-1;
    if(from>current && to<=current)return current+1;
    return current;
  }
  function serialize(records){
    return JSON.stringify(records,(field,value)=>{
      if((field==="preview" || field==="cover") && typeof value==="string" && value.startsWith("blob:"))return "";
      return value;
    });
  }
  // Imported JSON must not trigger arbitrary image requests when the library opens.
  function importedCover(raw){
    if(typeof raw!=="string" || raw.length>2048)return "";
    try{
      const url=new URL(raw);
      if(url.protocol!=="https:" || url.port || url.username || url.password ||
        !/(^|\.)(yandex\.net|vkuseraudio\.net|userapi\.com|scdn\.co|spotifycdn\.com|mzstatic\.com|dzcdn\.net|ytimg\.com|sndcdn\.com|audius\.co)$/.test(url.hostname))return "";
      return url.href;
    }catch{return "";}
  }
  function groups(tracks,kind,artistKey){
    const albums=kind==="albums", result=new Map();
    tracks.forEach((track,index)=>{
      const name=albums?track.album:track.artist;
      if(!name || (albums && (name==="Мои файлы" || track.source==="soundcloud")) ||
         (!albums && ["Локальный файл","Неизвестный исполнитель"].includes(name)))return;
      const artist=artistKey(track.artist);
      if(!albums && !artist)return;
      const id=JSON.stringify(albums?[track.source,track.local?"":artist,name]:
        [track.source==="spotify",artist]);
      const group=result.get(id);
      if(group){
        group.count++;
        if(!tracks[group.index].cover && track.cover)group.index=index;
      }else result.set(id,{name,index,count:1});
    });
    return [...result.values()];
  }
  return {entries,sources,select,groups,move,serialize,importedCover};
})();
if(typeof module==="object")module.exports=MusicIndex;
