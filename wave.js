/* Local ranking and diversity for catalog recommendations. */
(function (root) {
  "use strict";
  const norm = text => String(text || "").toLowerCase().normalize("NFKC")
    .replace(/[ё]/g, "е").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const identity = track => norm(track.artist) + "|" + norm(track.title);
  const artistId = name => norm(String(name||"").replace(/\s*[-–—]\s*Topic$/i,""));
  const credits = track => [...new Set((track.artist || "").split(/,| feat\.? | ft\.? | & | x /i).map(artistId).filter(usefulArtist))];
  const usefulArtist = artist => artist && !["локальный файл", "неизвестный исполнитель", "soundhelix ensemble"].includes(artist);
  // SoundCloud uses the album field to display genre. Count it only once.
  const albumOf = track => track.source === "soundcloud" || ["мои файлы", "demo collection"].includes(norm(track.album)) ? "" : norm(track.album);
  const genreOf = track => norm(track.genre || (track.source === "soundcloud" ? track.album : ""));
  const tagWords = track => new Set(norm((track.title || "") + " " + (track.genre || "")).split(" ")
    .filter(w => w.length >= 4 && !["feat", "with", "official", "audio", "video"].includes(w)));
  function digest(text) {
    let v = 2166136261;
    for (const c of text) v = Math.imul(v ^ c.codePointAt(0), 16777619);
    v ^= v >>> 16; v = Math.imul(v, 0x7feb352d); v ^= v >>> 15;
    return (v >>> 0) / 4294967296;
  }
  // Alternate signal sources so a large playlist cannot drown out recent likes.
  function seeds({history,liked,playlists,likedArtists,listens},salt,skipped){
    const unique=new Set(), result=[];
    const recent=history.slice(0,20).filter(t=>!skipped.has(identity(t)));
    const rotate=rows=>{
      const offset=salt%Math.max(1,rows.length);
      return rows.slice(offset).concat(rows.slice(0,offset));
    };
    const lists=rotate(playlists).filter(p=>p.tracks.length).slice(0,20);
    const saved=[];
    for(let i=0;i<12;i++)for(const p of lists)if(i<p.tracks.length)saved.push(p.tracks[(salt+i)%p.tracks.length]);
    const groups=[recent,liked, saved,likedArtists.map(artist=>({artist,title:""})),
      recent.slice().sort((a,b)=>(listens[identity(b)]?.count||0)-(listens[identity(a)]?.count||0))];
    for(let i=0;i<20;i++)for(const group of groups){
      const t=group[i];
      if(!t || t.source==="demo" || skipped.has(identity(t)))continue;
      const artist=credits(t)[0];
      if(!artist || unique.has(artist))continue;
      unique.add(artist);result.push(t);
      if(result.length===4)return result;
    }
    return result;
  }

  function songName(t,by){
    let name=norm(t.title).replace(/\s+(?:official (?:music )?(?:audio|video|visualizer|lyrics?|lyric video)|visualizer|lyrics?|lyric video|audio|video)$/,"");
    for(const artist of by)if(name.startsWith(artist+" "))name=name.slice(artist.length+1);
    return name;
  }

  // Provider preference breaks close calls. Only an available local copy
  // takes unconditional precedence when two catalogues list the same song.
  const weights={
    spotify:3.5, apple:3.4, youtubeMusic:3.2, ytmusic:3.2, youtube:2.8,
    deezer:1.4, soundcloud:0.5
  };
  const preference=t=>t.local ? 5 : weights[t.source] || 0;
  // A repost may credit the uploader and put the real artist in the title.
  // Keep version suffixes such as "Song - Live" part of the recording.
  function creditedTrack(t){
    if(t.source==="soundcloud" || t.source==="youtube"){
      const pair=String(t.title||"").match(/^(.{1,80}?)\s+[-–—]\s+(.+)$/);
      if(pair && !/\b(remix|edit|live|remaster(?:ed)?|mix|version|cover|slowed|sped up)\b/i.test(pair[2]))
        return {artist:pair[1],title:pair[2]};
    }
    return t;
  }
  function recordingParts(t){
    t=creditedTrack(t);
    const by=credits(t);
    return {artist:by[0]||artistId(t.artist),name:songName(t,by)};
  }
  function recordingKey(t){
    const {artist,name}=recordingParts(t);
    return artist+"|"+name;
  }
  const quality=(t,playable)=>preference(t)+(playable(t)?6:0);
  function discography(tracks,playable){
    const rows=new Map();
    for(const t of tracks){
      const id=recordingKey(t), old=rows.get(id);
      if(!old || quality(t,playable)>quality(old,playable))rows.set(id,t);
    }
    return [...rows.values()];
  }
  function searchArtists(query,tracks,catalogue){
    const q=artistId(query), words=q.split(" "), found=new Map();
    if(!q)return [];
    function add(name,source,photo,cover,fromTitle=false){
      const id=artistId(name);
      if(!usefulArtist(id))return;
      const match=id===q?4:id.startsWith(q)?3:words.every(w=>id.includes(w))?2:fromTitle?1:0;
      if(!match)return;
      const old=found.get(id);
      const weight=preference({source})+(photo?5:0);
      if(!old || weight>old.weight){
        found.set(id,{id,name,photo:photo||old?.photo,cover:cover||old?.cover,weight,
          match:Math.max(match,old?.match||0),count:(old?.count||0)+1});
      }else{
        old.count++;
        old.match=Math.max(old.match,match);
        if(!old.cover)old.cover=cover;
      }
    }
    for(const a of catalogue)add(a.name,a.source,a.photo);
    for(const t of tracks){
      const {artist,title}=creditedTrack(t);
      const fromTitle=norm(title)===q;
      for(const name of (artist||"").split(/, | feat\.? | ft\.? | & | x /i))
        add(name.replace(/\s*[-–—]\s*Topic$/i,"").trim(),t.source,t.artistPhoto,t.cover,fromTitle);
    }
    const rows=[...found.values()];
    const min=rows.some(a=>a.match>1)?2:1;
    return rows.filter(a=>a.match>=min).sort((a,b)=>b.match-a.match || b.count-a.count ||
      b.weight-a.weight || a.name.localeCompare(b.name,"ru")).slice(0,12);
  }
  function search(tracks,query,playable=()=>true){
    const q=norm(query), terms=q.split(" "), positions=new Map(), best=new Map();
    let hasExact=false;
    for(const t of tracks){
      const source=t.source, pos=positions.get(source)||0;
      positions.set(source,pos+1);
      const {artist,name:title}=recordingParts(t), id=artist+"|"+title;
      const text=artist+" "+title;
      const exact=q===title || q===artist || q===text || q===title+" "+artist;
      if(exact)hasExact=true;
      const creditsText=text+" "+norm(t.artist);
      const coverage=terms.filter(w=>creditsText.includes(w)).length/terms.length;
      const rank=quality(t,playable);
      const score=rank+coverage*14+(exact?8:0)+(q===title?4:0)+10/(1+pos/5);
      const old=best.get(id);
      const relevant=coverage===1 || old?.relevant || (t.local && norm(t.album).includes(q));
      if(!old || rank>old.rank || (rank===old.rank && score>old.score))
        best.set(id,{t,rank,relevant,score:Math.max(score,old?.score||0)});
      else {old.score=Math.max(old.score,score);old.relevant=relevant;}
    }
    // Keep fuzzy results for typos, but drop unrelated catalogue suggestions
    // when an exact song or artist was found.
    return [...best.values()].filter(r=>!hasExact || r.relevant)
      .sort((a,b)=>b.score-a.score || a.t.source.localeCompare(b.t.source)).map(r=>r.t);
  }

  function radio(seed,groups,pools,playable,previous=new Set(),size=30){
    const artists=new Set(credits(creditedTrack(seed))), genre=genreOf(seed), album=albumOf(seed);
    const base=name=>name.replace(/\s+(?:feat|ft|featuring) .+$/,"")
      .replace(/\s+(?:original mix|radio edit|remaster(?:ed)?(?: \d{4})?|sped up|slowed(?: reverb)?|remix|live)$/,"");
    const title=base(recordingParts(seed).name), rows=new Map();
    function consider(t,related,index){
      if(!t?.title || (t.source==="demo" && seed.source!=="demo") ||
         (seed.id && seed.source===t.source && seed.id===t.id) || !playable(t))return;
      const parts=recordingParts(t), name=base(parts.name);
      if(!usefulArtist(parts.artist) || !name || name===title || /(?:^| )(snippet|preview|teaser|превью|отрывок)(?: |$)/.test(name))return;
      const artist=artists.has(parts.artist) || credits(creditedTrack(t)).some(a=>artists.has(a)), sameGenre=genre && genre===genreOf(t);
      if(!related && !artist && !sameGenre)return;
      const id=parts.artist+"|"+name, old=rows.get(id);
      const score=(related?12+6/(1+index/6):0)+(artist?7:0)+(sameGenre?5:0)+
        (artist && album && album===albumOf(t)?3:0);
      if(!old)rows.set(id,{t,artist:parts.artist,score});
      else {
        old.score=Math.max(score,old.score);
        if(preference(t)>preference(old.t))old.t=t;
      }
    }
    for(const group of groups)group.tracks.forEach((t,i)=>consider(t,group.related,i));
    for(const pool of pools)for(const t of pool)consider(t,false,0);
    const candidates=[...rows.values()], chosen=[], used=new Map();
    for(const row of candidates)if(previous.has(recordingKey(row.t)))row.score-=12;
    while(candidates.length && chosen.length<size){
      let best=-Infinity, index=0;
      candidates.forEach((r,i)=>{
        const score=r.score+preference(r.t)-(used.get(r.artist)||0)*4-(chosen.at(-1)?.artist===r.artist?10:0);
        if(score>best){best=score;index=i;}
      });
      const row=candidates.splice(index,1)[0];
      chosen.push(row);
      used.set(row.artist,(used.get(row.artist)||0)+1);
    }
    return chosen.map(r=>r.t);
  }

  function discover(groups,signals,local,current,skipped,previous,salt,size=18){
    if(!groups.some(group=>group.tracks.length))return [];
    const known=[...signals.history,...signals.liked,...signals.playlists.flatMap(p=>p.tracks),...local];
    if(current)known.push(current);
    const ids=new Set(), names=new Set(), artists=new Set(), genres=new Set();
    for(const t of known){
      if(t.id)ids.add(t.id);
      const by=credits(t);
      names.add(recordingKey(t));
      for(const artist of by)artists.add(artist);
      const genre=genreOf(t);
      if(genre)genres.add(genre);
    }
    const rows=new Map();
    for(const {seed,tracks,related} of groups){
      tracks.forEach((t,i)=>{
        const {artist,name}=recordingParts(t), id=identity(t);
        const songKey=artist+"|"+name;
        if(!usefulArtist(artist) || !name || ids.has(t.id) || names.has(songKey) || skipped.has(id) ||
           Object.hasOwn(signals.listens,id) || t.duration<35 || t.duration>900 ||
           /(?:^| )(?:snippet|preview|teaser|превью|отрывок)(?: |$)/.test(name))return;
        const score=(related?6:5)+6/(1+i/8)+(artists.has(artist)?0:2)+(genres.has(genreOf(t))?3:0)
          +digest(salt+":"+id)*5-(previous.has(id)?30:0);
        const old=rows.get(songKey);
        const waveReason=related?"Похоже на «"+seed.title+"»":"Ещё от "+seed.artist;
        if(old){
          if(preference(t)>preference(old.t))old.t=t;
          if(score>old.score)Object.assign(old,{score,waveReason,seed:identity(seed)});
          return;
        }
        rows.set(songKey,{t,artist,score,waveReason,seed:identity(seed)});
      });
    }
    const pool=[...rows.values()], chosen=[], used=new Map(), sources=new Map(), providers=new Map();
    while(pool.length && chosen.length<size){
      let best=-Infinity, index=-1;
      pool.forEach((r,i)=>{
        const n=used.get(r.artist)||0;
        if(n>=3)return;
        const value=r.score+preference(r.t)-n*3-(providers.get(r.t.source)||0)*1.3
          -(sources.get(r.seed)||0)*2-(chosen.at(-1)?.artist===r.artist?20:0);
        if(value>best){best=value;index=i;}
      });
      if(index<0)break;
      const r=pool.splice(index,1)[0];
      chosen.push(r);
      used.set(r.artist,(used.get(r.artist)||0)+1);
      sources.set(r.seed,(sources.get(r.seed)||0)+1);
      providers.set(r.t.source,(providers.get(r.t.source)||0)+1);
    }
    return chosen.map(({t,waveReason})=>({...t,waveReason}));
  }

  function choose({history = [], liked = [], playlists = [], likedArtists = [], listens = {}, pools = [], salt = 0, size = 20, current, playable = () => true, bonus}) {
    const artists = new Map(), genres = new Map(), records = new Map(), words = new Map();
    const saved = new Map(), follows = new Set(likedArtists.map(norm).filter(usefulArtist));
    const seen = new Map(), favourites = new Set(liked.map(identity));
    const bump = (m, id, n) => { if (id) m.set(id, (m.get(id) || 0) + n); };
    const learn = (t, weight) => {
      credits(t).forEach((artist, i) => bump(artists, artist, i ? weight * 0.75 : weight));
      bump(genres, genreOf(t), weight);
      if (albumOf(t)) bump(records, albumOf(t), weight);
      for (const w of tagWords(t)) bump(words, w, weight * 0.45);
    };
    history.slice(0, 80).forEach((t, i) => {
      if (!seen.has(identity(t))) seen.set(identity(t), i);
      const count = Math.max(1, Number(listens[identity(t)]?.count) || 1);
      const visits = Math.min(3, Math.log2(count));
      learn(t, (3 + visits * 1.5) / (1 + i * 0.11));
    });
    liked.slice(0, 150).forEach((t, i) => learn(t, 4 / (1 + i * 0.04)));
    // A liked track and a recent listen in the same playlist strengthen the
    // neighbours. Normalise large imported playlists so they cannot dominate.
    const lists = playlists.filter(p => Array.isArray(p?.tracks) && p.tracks.length);
    for (const p of lists) {
      const unique = new Map(p.tracks.filter(Boolean).map(t => [identity(t), t]));
      let overlap = 0;
      for (const id of unique.keys()) {
        if (favourites.has(id)) overlap += 1.4;
        if (seen.has(id)) overlap += 1 / (1 + seen.get(id) * 0.1);
      }
      const strength = (1 + Math.min(2.5, overlap)) / Math.sqrt(Math.max(1, unique.size / 18));
      for (const [id, t] of unique) {
        bump(saved, id, strength * 2.4);
        learn(t, strength * 0.85);
      }
    }
    const candidates = new Map();
    for (const pool of [...pools, ...lists.map(p => p.tracks), liked, history]) {
      for (const t of pool || []) {
        if (!t || !t.title || !playable(t)) continue;
        const id = recordingKey(t);
        const old = candidates.get(id);
        if (!old || preference(t) > preference(old)) candidates.set(id, t);
      }
    }
    const scored = [], currentId=current && recordingKey(current);
    for (const [recording, t] of candidates) {
      if (current && recording === currentId && candidates.size > 1) continue;
      const id=identity(t);
      const names = credits(t), artist = names[0] || id, pos = seen.get(id);
      const affinity = Math.max(0, ...names.map(name => artists.get(name) || 0));
      const scores = [
        [names.some(name => follows.has(name)) ? 10 : 0, "Любимый исполнитель"],
        [Math.min(8, saved.get(id) || 0), "Из ваших плейлистов"],
        [Math.min(5, Math.log2(Math.max(1, Number(listens[id]?.count) || 1))), "Часто слушаете"],
        [Math.min(11, affinity * 1.65), "Ещё от " + t.artist],
        [Math.min(8, (genres.get(genreOf(t)) || 0) * 1.2), "Похоже по жанру"],
        [Math.min(6, records.get(albumOf(t)) || 0), "Из знакомого альбома"],
        [Math.min(3, [...tagWords(t)].reduce((sum, w) => sum + (words.get(w) || 0), 0)), "Похоже на ваш выбор"]
      ];
      scores.sort((a,b) => b[0] - a[0]);
      const likedTrack = favourites.has(id);
      const reason = likedTrack ? "Из любимых" : scores[0][0] > 0 ? scores[0][1] :
        pos !== undefined ? "Слушали раньше" : "Новое для вас";
      const score = scores.reduce((s, [w]) => s + w, 0) + (bonus?bonus(t):0) + (likedTrack ? 1.5 : 0) +
        (pos === undefined ? 3 : -12 / (1 + pos / 3)) + digest(salt + ":" + id) * 4.5 + (t.local?0:preference(t));
      scored.push({t, artist, score, reason, fresh:pos === undefined && !likedTrack, recent:pos < 3});
    }
    const selected = [], used = new Map();
    while (scored.length && selected.length < size) {
      let best = -Infinity, index = 0;
      for (let i = 0; i < scored.length; i++) {
        const c = scored[i];
        const repeats = (used.get(c.artist) || 0) * 2.7 + (selected.at(-1)?.artist === c.artist ? 12 : 0);
        const variety = c.fresh && selected.length % 4 === 3 ? 5 : 0;
        const rank = c.score + variety - repeats - (c.recent && selected.length < 3 ? 18 : 0);
        if (rank > best) { best = rank; index = i; }
      }
      const c = scored.splice(index, 1)[0];
      selected.push(c); bump(used, c.artist, 1);
    }
    return selected.map(({t, reason}) => ({...t, waveReason:reason}));
  }
  // A reset is a learning boundary, not a destructive library edit. Only
  // post-reset actions enter this small index. No copies of the old library.
  function freshSession(seed=Date.now()){
    return {version:1,seed,likes:[],artists:[],lists:[],additions:[]};
  }
  function validSession(s){
    return s?.version===1 && Number.isSafeInteger(s.seed) &&
      ["likes","artists","lists","additions"].every(name=>Array.isArray(s[name]));
  }
  const trackKey=t=>String(t.source)+":"+String(t.id);
  const addedKey=(id,t)=>JSON.stringify([String(id),identity(t)]);
  function mark(session,kind,value,on=true){
    if(!session)return;
    const entries=session[kind], index=entries.indexOf(value);
    if(on && index<0)entries.push(value);
    if(!on && index>=0)entries.splice(index,1);
  }
  function listChanges(session,list,previous){
    if(!session || !list)return;
    const id=String(list.id);
    if(!previous){mark(session,"lists",id);return;}
    if(session.lists.includes(id))return;
    const old=new Set(previous.tracks.map(identity)), additions=new Set(session.additions);
    for(const t of list.tracks)if(!old.has(identity(t)))additions.add(addedKey(id,t));
    session.additions=[...additions];
  }
  function signals(library,session){
    const {history,liked,likedArtists,playlists,listens}=library;
    if(!validSession(session))return {history,liked,likedArtists,playlists,listens};
    const likes=new Set(session.likes), artists=new Set(session.artists);
    const lists=new Set(session.lists), additions=new Set(session.additions);
    return {
      history:history.filter(t=>Object.hasOwn(listens,identity(t))),
      liked:liked.filter(t=>likes.has(trackKey(t))),
      likedArtists:likedArtists.filter(name=>artists.has(norm(name))),
      playlists:playlists.map(p=>lists.has(String(p.id))?p:
        {tracks:p.tracks.filter(t=>additions.has(addedKey(p.id,t)))}).filter(p=>p.tracks.length),
      listens
    };
  }
  root.Wave = {seeds,discover,choose,search,searchArtists,artistId,discography,radio,recordingKey,creditedTrack,identity,norm,credits,freshSession,validSession,mark,listChanges,signals,addedKey};
})(typeof module === "object" ? module.exports : window);
