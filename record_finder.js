"use strict";
// This view deliberately does not accept a Spotify track, playlist object or API result.
// The only query source is the editable text box (manual input or the user's own file).
const RecordFinder=(()=>{
  let rows=[], index=0, revision=0, files=[], originalText="";
  const labels={local:"Мой файл",audius:"Audius",soundcloud:"SoundCloud"};
  const norm=s=>String(s||"").normalize("NFKC").toLowerCase().replace(/ё/g,"е")
    .replace(/[^\p{L}\p{N}]+/gu," ").trim();
  function compare(q,t){
    const words=norm(q).split(" ").filter(Boolean);
    const artist=norm(t.artist), title=norm(t.title), credit=norm(artist+" "+title);
    const parts=q.split(/\s+[-–—]\s+/,2).map(norm);
    if(!words.length)return 0;
    if((parts.length===2 && parts[0]===artist && (parts[1]===title || norm(q)===title)) ||
        norm(q)===credit || norm(q)===norm(title+" "+artist))return 100;
    if(norm(q)===title)return 95;
    const tokens=new Set(credit.split(" "));
    const covered=words.filter(w=>tokens.has(w)).length/words.length;
    const another=["cover","remix","live","karaoke","кавер","ремикс","instrumental","slowed","sped"];
    const penalty=another.some(w=>tokens.has(w) && !words.includes(w)) ? 23 : 0;
    return Math.max(0,Math.round(covered*84)-penalty);
  }
  function ownLists(text,filename){
    if(!/\.json$/i.test(filename))return [{name:filename.replace(/\.txt$/i,""),text}];
    const json=JSON.parse(text.replace(/^\uFEFF/,""));
    const lists=Array.isArray(json?.playlists)?json.playlists:
      Array.isArray(json?.tracks)?[{name:"Мои треки",items:json.tracks}]:[];
    const field=v=>typeof v==="string"?v.replace(/\s+/g," ").trim():"";
    return lists.flatMap(p=>{
      if(!Array.isArray(p?.items))return [];
      const lines=p.items.map(item=>{
        const track=item?.track && typeof item.track==="object" ? item.track:item;
        const name=field(track?.trackName||track?.track),artist=field(track?.artistName||track?.artist);
        return artist && name ? artist+" — "+name : "";
      }).filter(Boolean);
      return lines.length?[{name:field(p.name)||"Мой список",text:lines.join("\n")}]:[];
    });
  }
  function setFile(i){
    const list=files[i];
    if(!list)return;
    $("#findInput").value=list.text;
    $("#findName").value=list.name.slice(0,90);
    $("#findInput").focus();
  }
  async function loadFile(){
    const file=$("#findFile").files[0];$("#findFile").value="";
    if(!file)return;
    try{
      if(file.size>12000000)throw Error("Файл больше 12 МБ. Разделите его на части.");
      const parsed=ownLists(await file.text(),file.name);
      if(!parsed.length)throw Error("В файле нет пар «исполнитель — название». Откройте TXT или личный экспорт JSON.");
      files=parsed;
      $("#findLists").replaceChildren(...files.map((f,i)=>new Option(f.name,i)));
      show("#findLists",files.length>1);setFile(0);
    }catch(e){toast(e instanceof SyntaxError?"Неверный формат JSON.":e.message);}
  }
  function selected(){return rows.map(r=>r.choice).filter(Boolean);}
  function controls(){
    const tracks=selected(), count=tracks.length;
    $("#findPlay").disabled=$("#findSave").disabled=!count;
    $("#findPlay").textContent=count?"Слушать · "+count+" из "+rows.length:"Выберите запись";
    $("#findPrev").disabled=index<=0;$("#findNext").disabled=index>=rows.length-1;
    show("#findNav",rows.length>1);
    $("#findRows").replaceChildren(...rows.map((r,i)=>new Option(
      (i+1)+". "+(r.choice?"✓ ":"")+r.query+(r.choice?" · "+labels[r.choice.source]:""),i)));
    $("#findRows").value=String(index);
  }
  function showRow(row){
    const status=$("#findStatus"), list=$("#findResults");
    controls();
    if(row.loading){status.textContent="Ищем варианты…";list.replaceChildren();return;}
    const tracks=row.tracks||[];
    status.textContent=(tracks.length?"Полных записей: "+tracks.length+". Сверьте исполнителя и версию.":
      "Совпадений нет. Уточните запрос или попробуйте другое название.")+
      (row.error?" "+row.error:"")+(row.choice?" Выбрано: "+labels[row.choice.source]+".":"");
    list.innerHTML=tracks.map((t,i)=>{
      const active=!!row.choice && key(row.choice)===key(t);
      const duration=availableDuration(t);
      const label=Focus.badge(t.source);
      return '<div class="hub-item'+(active?' picked':'')+'">'+coverImg(t,"hub-art")+
        '<div class="hub-copy"><strong>'+esc(t.title)+'</strong><span>'+esc(t.artist)+'</span><small>'+label+
        ' · '+(duration?fmt(Math.round(duration)):"Полная запись")+
        (compare(row.query,t)===100?' · Совпадает по названию и исполнителю':'')+'</small></div>'+
        '<button class="btn-ghost find-choice" aria-pressed="'+active+'" data-choice="'+i+'" data-id="'+esc(t.id)+'">'+
        (active?"✓ Выбрано":"Выбрать")+'</button></div>';
    }).join("");
  }
  async function visit(i,force=false){
    if(!rows[i])return;
    index=i;
    const row=rows[index], ticket=++revision, q=row.query.replace(/\s+[-–—]\s+/g," ");
    $("#findLinks").innerHTML=Focus.badge("audius")+Focus.badge("soundcloud");
    if(row.tracks && !force){showRow(row);return;}
    row.loading=true;showRow(row);
    const local=state.localTracks.filter(t=>compare(row.query,t)>=65).slice(0,40);
    const results=await Promise.allSettled([desktop("audio.search",{query:q},14000),searchSoundCloud(q)]);
    row.loading=false;
    const streams=results.flatMap(r=>r.status==="fulfilled" && Array.isArray(r.value)?r.value:[]).filter(fullSource);
    const choices=[...local,...streams].sort((a,b)=>compare(row.query,b)-compare(row.query,a));
    const seen=new Set();
    row.tracks=choices.filter(t=>!seen.has(key(t)) && seen.add(key(t)));
    row.error=results.every(r=>r.status==="rejected")?"Онлайн-каталоги не ответили.":"";
    if(row.choice && !row.tracks.some(t=>key(t)===key(row.choice)))row.choice=null;
    if(revision===ticket)showRow(row);
  }
  async function search(){
    const text=$("#findInput").value.trim();
    const lines=text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    if(!lines.length){$("#findInput").focus();toast("Введите название записи или откройте свой список.");return;}
    if(lines.length>1500){toast("Разделите список на части до 1500 строк.");return;}
    if(lines.some(s=>s.length>240 || !norm(s) || /https?:\/\/|spotify[:.]|spotify\.link/i.test(s))){
      toast("Нужны названия до 240 знаков, без ссылок. Ссылку откройте в разделе Spotify.");return;
    }
    const same=text===originalText;
    if(!same){
      const remembered=new Map(rows.map(r=>[r.query,r.choice]));
      rows=lines.map(query=>({query,choice:remembered.get(query)}));index=0;originalText=text;
    }
    show("#findSession",true);await visit(index,true);
  }
  function play(){
    const tracks=selected();
    if(!tracks.length)return;

    playFromList(tracks,0);renderQueue();
  }
  function save(){
    const tracks=selected();if(!tracks.length)return;
    const list={id:crypto.randomUUID(),name:$("#findName").value.trim()||"Моя подборка",tracks};
    const next=[list,...state.playlists];
    try{localStorage.setItem("nw_playlists",JSON.stringify(next));}
    catch{toast("Не хватает места. Подборка не сохранена.");return;}
    state.playlists=next;state.currentPlaylistId=0;
    Wave.listChanges(waveSession,list);persistWaveSession();renderUserLists();rebuildWave();
    switchView("playlist");toast(tracks.some(t=>t.local)?"После перезапуска добавьте локальные файлы заново.":"Сохранено: "+tracks.length);
  }
  function open(query){
    switchView("find");
    const field=$("#findInput");
    if(typeof query==="string" && query)field.value=query;
    field.focus({preventScroll:true});
  }
  function init(){
    $("#findSubmit").onclick=search;
    $("#findInput").onkeydown=e=>{if(e.key==="Enter" && !e.shiftKey && !e.isComposing && (!e.target.value.includes("\n") || e.ctrlKey)){e.preventDefault();search();}};
    $("#findResults").onclick=e=>{
      const btn=e.target.closest("[data-choice]");if(!btn)return;
      const row=rows[index],t=row.tracks[Number(btn.dataset.choice)];
      if(!t)return;
      row.choice=row.choice && key(row.choice)===key(t)?null:{...t,chosenSource:true};
      showRow(row);
    };
    $("#findPrev").onclick=()=>visit(index-1);$("#findNext").onclick=()=>visit(index+1);
    $("#findRows").onchange=e=>visit(Number(e.target.value));
    $("#findBack").onclick=()=>SpotifyHub.open();
    $("#findImport").onclick=()=>$("#findFile").click();$("#findFile").onchange=loadFile;
    $("#findLists").onchange=e=>setFile(Number(e.target.value));
    $("#findPlay").onclick=play;$("#findSave").onclick=save;
    $("#spFinder").onclick=open;
  }
  return {init,open,search,visit,compare,ownLists};
})();
