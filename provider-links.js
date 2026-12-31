/* Open a provider’s own public page. No scraping, authentication or stream URL. */
"use strict";
const ProviderLinks=(()=>{
  const definitions=Object.freeze({
    youtubeMusic:Object.freeze({
      name:"YouTube Music",host:"music.youtube.com",query:"q",
      notice:"Поиск откроется на YouTube Music. MACLOURIER не воспроизводит эту выдачу внутри приложения."
    }),
    yandex:Object.freeze({
      name:"Яндекс Музыка",host:"music.yandex.ru",query:"text",
      notice:"Поиск откроется в Яндекс Музыке. Результаты других каталогов не выдаются за её каталог."
    }),
  });
  const register={youtubeMusic:definitions.youtubeMusic.host,yandex:definitions.yandex.host};
  const idFor=url=>Object.keys(register).find(id=>register[id]===url.hostname)||null;
  const browse="/browse/[A-Za-z0-9_-]{2,96}";
  const pathOK={
    youtubeMusic:new RegExp("^(?:/|/search|/playlist|/watch|/channel/[A-Za-z0-9_-]{12,96}|"+browse+")$"),
    yandex:/^(?:\/|\/search|\/track\/\d+|\/artist\/\d+|\/album\/\d+(?:\/track\/\d+)?|\/(?:playlists?|users\/[A-Za-z0-9_][\w.-]{0,80}\/playlists)\/[A-Za-z0-9_-]{1,96})$/,
  };
  function queryHref(id,q){
    if(!Object.hasOwn(definitions,id))return "";
    const p=definitions[id], value=String(q||"").trim().slice(0,200);
    const url=new URL("https://"+p.host+(value?"/search":"/"));
    if(value)url.searchParams.set(p.query,value);
    return url.href;
  }
  function direct(raw){
    let base=String(raw||"").trim();
    if(/^(?:music\.youtube\.com|music\.yandex\.ru)(?:\/|$)/i.test(base))base="https://"+base;
    if(base.length>2048)return null;
    let url;
    try{url=new URL(base);}catch{return null;}
    const id=idFor(url);
    if(!id || url.protocol!=="https:" || url.port || url.username || url.password)return null;
    const path=url.pathname.length>1?url.pathname.replace(/\/$/,""):url.pathname;
    if(!pathOK[id].test(path))return null;
    const result=new URL("https://"+url.hostname+path);
    if(path==="/search"){
      const term=url.searchParams.get(definitions[id].query);
      return term?{id,href:queryHref(id,term),kind:"search"}:null;
    }
    if(id==="youtubeMusic"){
      const value=path==="/watch"?url.searchParams.get("v"):url.searchParams.get("list");
      if(path==="/watch"){
        if(!/^[A-Za-z0-9_-]{11}$/.test(value||""))return null;
        result.searchParams.set("v",value);
      }
      if(path==="/playlist"){
        if(!/^[A-Za-z0-9_-]{10,100}$/.test(value||""))return null;
        result.searchParams.set("list",value);
      }
    }
    const kind=path==="/playlist" || /^\/(?:users\/[\w.-]+\/)?playlists?\//.test(path)?"playlist":"official";
    return {id,href:result.href,kind};
  }
  // An unsupported pasted URL must not be sent as a search term to other providers.
  const looksLikeLink=s=>/^(?:[a-z][a-z\d+.-]*:\/\/|https?:|spotify:|javascript:|file:|data:|mailto:|\/\/|www\.|(?:music\.youtube\.com|music\.yandex\.ru|soundcloud\.com|open\.spotify\.com)(?:\/|$))/i.test(String(s||"").trim());
  return {definitions,queryHref,direct,looksLikeLink};
})();
if(typeof module==="object")module.exports=ProviderLinks;
