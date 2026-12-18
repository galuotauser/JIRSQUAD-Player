"""Read public track and album labels using the artist's catalog identifier.

Apple song search repeats page one for an offset. Use artist and album
lookups instead. Deezer has separate result cursors for search and albums.
"""
import json
import re
import unicodedata
from urllib.parse import urlencode
from urllib.request import Request, urlopen


def normalized(value):
    name = unicodedata.normalize("NFKC", str(value)).casefold().replace("ё", "е")
    return " ".join(re.sub(r"[^\w]+", " ", name).split())


def get_json(host, path, **params):
    url = "https://" + host + "/" + path + "?" + urlencode(params)
    req = Request(url, headers={"User-Agent": "JIRSQUADPlayer/2.2", "Accept": "application/json"})
    with urlopen(req, timeout=8) as response:
        payload = json.loads(response.read(4000000))
    if not isinstance(payload, dict) or payload.get("error"):
        raise ValueError("Каталог не ответил.")
    return payload


def deezer(path, **params):
    return get_json("api.deezer.com", path, **params)


def apple(path, **params):
    return get_json("itunes.apple.com", path, **params).get("results") or []


def numeric(value):
    return str(value) if re.fullmatch(r"[1-9]\d{0,17}", str(value)) else ""


def identify(provider, query):
    if provider == "deezer":
        rows = deezer("search/artist", q=query, limit=12).get("data") or []
        pairs = ((row.get("name"), row.get("id")) for row in rows)
    else:
        rows = apple("search", term=query, entity="musicArtist", limit=12)
        pairs = ((row.get("artistName"), row.get("artistId")) for row in rows)
    return next((numeric(i) for label, i in pairs if normalized(label) == normalized(query)), "")


def song(row, provider, album=None):
    if provider == "apple":
        if not row.get("trackName") or not row.get("trackId"):
            return None
        return dict(id="ap" + str(row["trackId"]), source=provider, artist=row.get("artistName", ""),
                    title=row["trackName"], album=row.get("collectionName", ""),
                    cover=(row.get("artworkUrl100") or "").replace("100x100bb", "600x600bb"),
                    preview="", genre=row.get("primaryGenreName", ""),
                    duration=round((row.get("trackTimeMillis") or 0) / 1000),
                    artistId=numeric(row.get("artistId")))
    album = row.get("album") or album or {}
    artist = row.get("artist") or {}
    if not row.get("title") or not row.get("id"):
        return None
    return dict(id="dz" + str(row["id"]), source=provider, title=row["title"], artist=artist.get("name", ""),
                album=album.get("title", ""), cover=album.get("cover_medium") or artist.get("picture_medium", ""),
                duration=row.get("duration") or 0, preview="", artistId=numeric(artist.get("id")))


def next_index(page, offset, limit):
    rows = page.get("data") or []
    if not rows:
        return None
    count = page.get("total")
    if page.get("next") or (isinstance(count, int) and count > offset + len(rows)) or (count is None and len(rows) >= limit):
        return offset + len(rows)
    return None


def artist_page(args):
    provider = args["provider"]
    query = " ".join(str(args.get("name", "")).split())[:160]
    stage = args.get("stage", "start")
    if provider not in ("apple", "deezer") or not query:
        raise ValueError("Выберите исполнителя.")
    aid = numeric(args.get("artistId")) or (identify(provider, query) if stage == "start" else "")
    offset = max(0, min(int(args.get("offset") or 0), 9999))
    album = None
    page = dict(artistId=aid, tracks=[], releases=[], next=None)
    if stage == "releases" and aid:
        if provider == "apple":
            rows = apple("lookup", id=aid, entity="album", limit=200)
            page["releases"] = [dict(id=str(row["collectionId"]), title=row.get("collectionName", ""))
                                for row in rows if numeric(row.get("collectionId"))]
        else:
            albums = deezer("artist/" + aid + "/albums", limit=50, index=offset)
            page["releases"] = [dict(id=str(row["id"]), title=row.get("title", ""), cover=row.get("cover_medium", ""))
                                for row in albums.get("data", []) if numeric(row.get("id"))]
            page["next"] = next_index(albums, offset, 50)
        return page
    if stage == "album":
        album_id = numeric(args.get("albumId"))
        if not album_id or not aid:
            raise ValueError("Неверный релиз.")
        if provider == "apple":
            rows = apple("lookup", id=album_id, entity="song", limit=200)
        else:
            album = dict(title=str(args.get("title", ""))[:200], cover_medium="")
            payload = deezer("album/" + album_id + "/tracks", limit=100, index=offset)
            rows = payload.get("data", [])
            page["next"] = next_index(payload, offset, 100)
    elif stage == "start" and aid:
        if provider == "apple":
            rows = apple("lookup", id=aid, entity="song", limit=200)
        else:
            rows = deezer("artist/" + aid + "/top", limit=100).get("data", [])
    elif stage in ("start", "search"):
        if provider == "apple":
            rows = apple("search", term=query, entity="song", attribute="artistTerm", limit=200)
        else:
            payload = deezer("search", q=query, limit=75, index=offset)
            rows = payload.get("data", [])
            page["next"] = next_index(payload, offset, 75)
    else:
        raise ValueError("Неизвестный запрос каталога.")
    page["tracks"] = [track for row in rows if (track := song(row, provider, album))]
    return page
