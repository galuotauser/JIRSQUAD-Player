"""On-demand LRCLIB lookups. Keep the playing identity independent of the audio provider."""
import json
import re
import unicodedata
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from urllib.error import HTTPError


def norm(s):
    return " ".join(re.findall(r"[^\W_]+", unicodedata.normalize("NFKC", str(s or "")).casefold().replace("ё","е")))


def clean(title):
    title = re.sub(r"[\[(](?:feat\.?|ft\.?|prod\.?|official\b|lyrics\b|текст\b|клип\b)[^\])]*[\])]", "", title, flags=re.I)
    return re.split(r"\s+(?:feat\.?|ft\.?|prod\.)\s+", title, flags=re.I)[0].strip()


def best_match(rows, title, artist, duration, album):
    best, high = None, -1
    for row in rows:
        if not isinstance(row, dict) or norm(clean(str(row.get("trackName") or ""))) != norm(title):
            continue
        by = norm(row.get("artistName"))
        if artist and (" "+norm(artist)+" ") not in (" "+by+" "):
            continue
        try:
            length = float(row.get("duration") or 0)
        except (ValueError,TypeError):
            continue
        delta = abs(length-duration) if length and duration else 0
        if delta > min(15, max(5, duration*.055)):
            continue
        synced = str(row.get("syncedLyrics") or "").strip()
        plain = str(row.get("plainLyrics") or "").strip()
        instrumental = bool(row.get("instrumental"))
        if not (synced or plain or instrumental):
            continue
        score = (100 if synced else 20 if plain else 10) - delta
        if album and norm(album)==norm(row.get("albumName")):
            score += 3
        if score>high:
            high=score
            best=dict(synced=synced[:120000], plain=plain[:120000] if not synced else "",
                      instrumental=instrumental and not (synced or plain))
    return best


def lookup(args):
    title, artist, album = (str(args.get(k) or "").strip()[:200] for k in ("title","artist","album"))
    duration = max(0, min(86400, float(args.get("duration") or 0)))
    if not title or not artist:
        return None
    pair = re.split(r"\s+[-–—]\s+",title,1)
    names = [(title,artist)]
    if len(pair)==2 and (args.get("source")=="soundcloud" or norm(pair[0])==norm(artist)):
        names.insert(0,(pair[1],pair[0]))
    fallback = None
    for name, by in names:
        name=clean(name)
        by=re.split(r",| feat\.? | ft\.? | & | x ",by,flags=re.I)[0].strip()
        if not norm(name) or not norm(by):
            continue
        query=urlencode(dict(track_name=name, artist_name=by))
        request=Request("https://lrclib.net/api/search?"+query,headers={
            "User-Agent":"JIRSQUAD PLAYER/3.1 (Windows desktop)", "Accept":"application/json"})
        try:
            with urlopen(request,timeout=7) as res:
                raw=res.read(3000001)
        except HTTPError as exc:
            if exc.code==404:
                continue
            raise
        if len(raw)>3000000:
            raise ValueError("Lyrics response too large")
        rows=json.loads(raw)
        if not isinstance(rows,list):
            raise ValueError("Invalid LRCLIB response")
        match=best_match(rows,name,by,duration,album)
        if match and match["synced"]:
            return match
        fallback=fallback or match
    return fallback
