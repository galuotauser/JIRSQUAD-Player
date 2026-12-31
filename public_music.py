"""Read public playlist labels only. No account data, scripts or streams are used."""
from html import unescape
from html.parser import HTMLParser
import json
import os
import re
import time
from threading import Lock
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request

VK = {"vk.com", "m.vk.com", "www.vk.com", "vk.ru", "m.vk.ru", "music.vk.com"}
YANDEX = {"music.yandex." + tld for tld in ("ru", "com", "by", "kz", "uz", "ua", "com.tr")}
SPOTIFY = {"open.spotify.com"}
PUBLIC = VK | YANDEX | SPOTIFY
LIMIT = 1500
MAX_BYTES = 5_000_000
YANDEX_TRACK = re.compile(r"/(?:album/[0-9]+/)?track/([0-9]+)/?")


def source(url):
    if len(url) > 2048 or any(ord(c) < 33 or c == "\\" for c in url):
        raise ValueError("Нужна публичная ссылка на плейлист.")
    parsed = urlsplit(url)
    if (parsed.scheme != "https" or parsed.hostname not in PUBLIC or
            parsed.netloc.lower() != parsed.hostname):
        raise ValueError("Поддерживаются ссылки на Spotify, Яндекс Музыку и VK Музыку.")
    return "spotify" if parsed.hostname in SPOTIFY else "vk" if parsed.hostname in VK else "yandex"


class PublicOnly(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, url):
        if source(req.full_url) != source(url):
            raise ValueError("Площадка запросила вход. Скопируйте список треков из приложения.")
        return super().redirect_request(req, fp, code, msg, headers, url)


class MusicMetadata(HTMLParser):
    def __init__(self):
        super().__init__()
        self.fields = {}

    def handle_starttag(self, tag, attrs):
        if tag != "meta":
            return
        meta = dict(attrs)
        name = meta.get("property") or meta.get("name")
        if name in ("og:url", "og:title", "og:description", "description"):
            self.fields.setdefault(name, meta.get("content") or "")


def parse_yandex_track(html, track_id):
    page = MusicMetadata()
    page.feed(html)
    page.close()
    meta = page.fields
    canonical = urlsplit(meta.get("og:url", ""))
    track = YANDEX_TRACK.fullmatch(canonical.path)
    title = label(meta.get("og:title"))
    credit = re.fullmatch(r"(.+?)\s+•\s+(?:Трек|Track)(?:\s+•\s+.*)?", label(meta.get("og:description")), re.I)
    if canonical.hostname not in YANDEX or not track or track[1] != track_id or not title or not credit:
        raise ValueError("Яндекс Музыка не показала название и исполнителя.")
    duration = re.search(r"(?:Длительность дорожки|Track duration)\s+(\d{1,4}):(\d{2})(?::(\d{2}))?",
                         meta.get("description", ""), re.I)
    seconds = 0
    if duration:
        for part in duration.groups():
            if part is not None:
                seconds = seconds * 60 + int(part)
    return dict(title=title, artist=credit[1], duration=seconds if seconds <= 86400 else 0)


def yandex_track(url):
    match = YANDEX_TRACK.fullmatch(urlsplit(url).path)
    if source(url) != "yandex" or not match:
        raise ValueError("Вставьте публичную ссылку на трек Яндекс Музыки.")
    request = Request(url, headers={"User-Agent": "MACLOURIER/4.1", "Accept": "text/html",
                                    "Accept-Language": "ru,en;q=0.8"})
    with build_opener(PublicOnly()).open(request, timeout=9) as response:
        body = response.read(MAX_BYTES + 1)
        if len(body) > MAX_BYTES:
            raise ValueError("Страница трека слишком большая.")
        return parse_yandex_track(body.decode(response.headers.get_content_charset() or "utf-8", "replace"), match[1])


def label(x):
    if isinstance(x, dict):
        return label(x.get("name") or x.get("title"))
    if isinstance(x, list):
        return ", ".join(filter(None, (label(a) for a in x[:16])))[:200]
    return " ".join(unescape(x).split())[:200] if isinstance(x, str) else ""


_buzz_owner = "https://soundcloud.com/buzzing-playlists"
_buzz_cache = None
_buzz_lock = Lock()


def soundcloud_trends(refresh=False):
    global _buzz_cache
    token = os.getenv("MACLOURIER_SOUNDCLOUD_TOKEN", os.getenv("JIRSQUAD_SOUNDCLOUD_TOKEN", "")).strip()
    result = dict(status="unavailable", tracks=[], updated=0, cached=False)
    if not token:
        return result
    with _buzz_lock:
        now = time.monotonic()
        if not refresh and _buzz_cache and now < _buzz_cache[0]:
            return dict(_buzz_cache[1], cached=True)
        _buzz_cache = None
        req = Request("https://api.soundcloud.com/playlists/soundcloud:playlists:1780168467?show_tracks=true",
                      headers={"Authorization": "OAuth " + token, "Accept": "application/json"})
        try:
            with build_opener(PublicOnly()).open(req, timeout=8) as response:
                body = response.read(MAX_BYTES + 1)
            if len(body) > MAX_BYTES:
                return dict(result, status="network")
            data = json.loads(body)
        except HTTPError as exc:
            exc.close()
            return dict(result, status="denied" if exc.code in (401, 403, 404) else "network")
        except (ValueError, OSError, RecursionError):
            return dict(result, status="network")
        if not isinstance(data, dict) or not isinstance(data.get("tracks"), list):
            return dict(result, status="network")
        owner = data.get("user")
        if (not isinstance(owner, dict) or owner.get("permalink_url") != _buzz_owner or
                data.get("permalink_url") != _buzz_owner + "/sets/buzzing-hip-hop" or
                data.get("sharing") != "public"):
            return dict(result, status="denied")
        for item in data["tracks"]:
            if not isinstance(item, dict) or item.get("sharing") != "public":
                continue
            user = item.get("user")
            artist = label(user.get("username")) if isinstance(user, dict) else ""
            title, url = label(item.get("title")), str(item.get("permalink_url"))
            if not title or not artist or not re.fullmatch(r"https://soundcloud\.com/[\w-]+/[\w-]+", url):
                continue
            cover = str(item.get("artwork_url"))
            if not re.fullmatch(r"https://i\d+\.sndcdn\.com/[\w.-]+", cover):
                cover = ""
            result["tracks"].append(dict(artist=artist, title=title, url=url, cover=cover))
            if len(result["tracks"]) == 12:
                break
        result.update(status="ok" if result["tracks"] else "empty", updated=int(time.time()))
        _buzz_cache = (now + 900, result)
        return result


class Page(HTMLParser):
    # Capture only public track names, artist credits and page titles.
    def __init__(self):
        super().__init__()
        self.title, self.tracks, self.partial = "", [], False
        self.row, self.tag, self.body = {}, None, []
        self.depth, self.start = 0, 0
        self.total = 0
        self.track_path = ""

    def append(self, title, artist, uri=None, path=None, duration=None):
        title, artist = label(title), label(artist)
        if not title or not artist:
            return
        if len(self.tracks) >= LIMIT:
            self.partial = True
            return
        entry = dict(title=title, artist=artist)
        if isinstance(uri, str) and re.fullmatch(r"spotify:track:[A-Za-z0-9]{22}", uri):
            entry["uri"] = uri
            if isinstance(duration, (float, int)) and 0 < duration < 86400000:
                entry["duration"] = round(duration / 1000)
        if path:
            entry["path"] = path
        self.tracks.append(entry)

    def structure(self, obj, depth=0):
        if depth > 16:
            return
        if isinstance(obj, list):
            for entry in obj[:LIMIT + 1]:
                self.structure(entry, depth + 1)
            if len(obj) > LIMIT:
                self.partial = True
            return
        if not isinstance(obj, dict):
            return
        kind = str(obj.get("@type", ""))
        if kind in ("MusicPlaylist", "MusicAlbum") or any(k in obj for k in ("tracks", "trackList")):
            self.title = label(obj) or self.title
            total = obj.get("totalCount") or obj.get("numTracks") or obj.get("trackCount")
            items = obj.get("trackList") or obj.get("tracks") or obj.get("track")
            if str(total).isdecimal():
                self.total = max(self.total, int(total))
        uri = obj.get("uri")
        performers = obj.get("byArtist") or obj.get("artists") or obj.get("artist")
        if isinstance(uri, str) and uri.startswith("spotify:track:"):
            self.append(obj, performers or obj.get("subtitle"), uri, duration=obj.get("duration"))
        elif performers and (obj.get("title") or kind == "MusicRecording"):
            self.append(obj, performers)
        # Whitelist the public music fields. Never evaluate page scripts.
        for k in ("@graph", "mainEntity", "itemListElement", "item", "track", "tracks", "trackList",
                  "playlist", "album", "props", "pageProps", "state", "data", "entity"):
            if k in obj:
                self.structure(obj[k], depth + 1)

    def handle_starttag(self, tag, attrs):
        at = dict(attrs)
        if tag == "a":
            href = (at.get("href") or "").split("?")[0].split("#")[0]
            if re.fullmatch(r"/(?:(?:album/\d+/)?track/\d+|audio-?\d+_\d+)", href):
                self.track_path = href
        if tag == "meta" and at.get("property") == "og:title":
            self.title = label(at.get("content")) or self.title
        if tag in {"img","br","input","meta","link","hr","source","area","base","col","embed","param","track","wbr"}:
            return
        self.depth += 1
        if self.tag:
            return
        css = (at.get("class") or "").lower()
        field = ""
        if tag == "script" and (at.get("type") == "application/ld+json" or
                                at.get("id") in ("__NEXT_DATA__", "__NUXT_DATA__")):
            field = "json"
        elif tag == "title" and not self.title:
            field = "name"
        elif re.search(r"audio_row__performers|audio_row__artist|track__artists|trackartists_|trackmeta_artists|trackartist_|trackartists|d-track__artists|track__artist|(?:^| )meta_artists__", css):
            field = "artist"
        elif re.search(r"audio_row__title_inner|audio_row__title(?!_)|trackmeta_title|tracktitle_|track__title|d-track__title|track_title|(?:^| )meta_title__", css):
            field = "title"
        if field:
            self.tag, self.start, self.body = field, self.depth, []

    def handle_data(self, data):
        if self.tag:
            self.body.append(data)

    def handle_endtag(self, tag):
        if self.tag and self.start == self.depth:
            field, self.tag = self.tag, None
            if field == "json":
                try:
                    self.structure(json.loads("".join(self.body)))
                except (ValueError, RecursionError):
                    pass
            elif field == "name":
                self.title = label(" ".join(self.body))
            else:
                self.row[field] = re.sub(r"\s+,", ",", label(" ".join(self.body)))
                if len(self.row) == 2:
                    self.append(**self.row, path=self.track_path)
                    self.track_path = ""
                    self.row = {}
        self.depth = max(0, self.depth - 1)


def parse_page(html, platform):
    page = Page()
    page.feed(html)
    page.close()
    if not page.tracks:
        raise ValueError("Площадка не показала треки. Откройте плейлист, скопируйте список и вставьте ниже.")
    if platform=="spotify":
        # Public embeds can stop at 100 songs. Preserve order and intentional repeats.
        songs=[t for t in page.tracks if t.get("uri")]
        if songs:
            return dict(name=page.title, tracks=songs, platform=platform, total=page.total,
                        partial=page.partial or page.total>len(songs) or (not page.total and len(songs)>=100))
    # Pages can present the same track both in markup and in structured data.
    unique = {}
    for entry in page.tracks:
        key = (entry["title"].casefold(), entry["artist"].casefold())
        if key not in unique or entry.get("uri"):
            unique[key] = entry
    return dict(name=page.title, tracks=list(unique.values()), platform=platform,
                total=page.total, partial=page.partial or page.total > len(unique))


def public_playlist(url):
    platform = source(url)
    parsed = urlsplit(url)
    if platform == "spotify":
        match = re.fullmatch(r"/(?:intl-[\w-]+/)?(?:embed/)?(playlist|track|album)/([A-Za-z0-9]{22})/?", parsed.path)
        if not match:
            raise ValueError("Вставьте полную ссылку Spotify на трек, альбом или плейлист.")
        url = "https://open.spotify.com/embed/%s/%s" % match.groups()
    elif platform == "yandex" and not re.search(r"/(?:playlists?|album)/", parsed.path):
        raise ValueError("Вставьте ссылку на плейлист Яндекс Музыки.")
    elif platform == "vk" and not re.search(r"/(?:music|audio|playlist|audios)", parsed.path):
        raise ValueError("Вставьте ссылку на музыкальный плейлист VK.")
    req = Request(url, headers={"User-Agent": "MACLOURIER/2.1", "Accept": "text/html",
                                "Accept-Language": "ru,en;q=0.8"})
    with build_opener(PublicOnly()).open(req, timeout=9) as res:
        data = res.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise ValueError("Плейлист слишком большой. Вставьте список частями.")
        enc = res.headers.get_content_charset() or "utf-8"
        return parse_page(data.decode(enc, "replace"), platform)
