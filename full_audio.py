"""Resolve public recordings and serve seekable audio only to the desktop host."""
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import re
import secrets
import threading
import time
import unicodedata
from urllib.parse import urlsplit, parse_qs
from pathlib import Path
from riff_bridge import Worker
from urllib.request import Request, urlopen


def words(text):
    return re.findall(r"[^\W_]+", unicodedata.normalize("NFKC", text).casefold().replace("ё","е"))


def match_score(title, artist, duration, result):
    if not result or result.get("is_live") or not result.get("duration"):
        return 0
    seconds = result["duration"]
    delta = abs(seconds-duration) if duration else 0
    if delta > max(6, min(15, duration*.045)) or (not duration and seconds < 35):
        return 0
    name = set(words(result.get("title") or ""))
    credits = name | set(words(result.get("channel") or result.get("uploader") or ""))
    main = re.split(r",| feat\.? | ft\.? | & ",artist,flags=re.I)[0]
    song = set(words(re.split(r"\s*[(\[]?(?:feat\.|ft\.)\s",title,flags=re.I)[0]))
    singer = set(words(main))
    if not song or not singer or not song <= name or not singer <= credits:
        return 0
    versions = set("cover remix live acoustic sped slowed karaoke instrumental nightcore кавер ремикс концерт mashup reverb preview snippet teaser отрывок превью".split())
    if (versions & name) != (versions & set(words(title+" "+artist))):
        return 0
    extras = name-song-set(words(artist))-set("official music video audio lyrics lyric visualizer hd hq feat ft topic records".split())
    if len(extras)>3:
        return 0
    return 100-delta-4*len(extras)+3*int("audio" in name)


class Quiet:
    def debug(self, *_): pass
    warning = error = debug


def resolve(title, artist, duration):
    from yt_dlp import YoutubeDL
    from yt_dlp.extractor.youtube import YoutubeIE, YoutubeSearchIE
    opts = dict(quiet=True, logger=Quiet(), cachedir=False, socket_timeout=6, retries=0,
                extractor_retries=0, extract_flat=True, noplaylist=True, js_runtimes={},
                format="bestaudio[protocol=https]", plugin_dirs=[])
    query = artist.split(",")[0] + " " + title
    with YoutubeDL(opts,auto_init=False) as yt:
        yt.add_info_extractor(YoutubeSearchIE())
        yt.add_info_extractor(YoutubeIE())
        found = yt.extract_info("ytsearch6:"+query,download=False)
        score = lambda row: match_score(title,artist,duration,row)
        hits = sorted((r for r in found["entries"] if score(r)), key=score, reverse=True)
        for hit in hits[:2]:
            identifier = hit.get("id","")
            if not re.fullmatch(r"[a-zA-Z0-9_-]{11}",identifier):
                continue
            try:
                item = yt.extract_info("https://www.youtube.com/watch?v="+identifier,download=False)
                url = urlsplit(item["url"])
                if (url.scheme=="https" and url.hostname.endswith(".googlevideo.com") and
                        item.get("ext") in ("m4a","webm") and score(item)):
                    return item
            except Exception:
                continue
    return None


class AudioHandler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def setup(self):
        super().setup()
        self.connection.settimeout(12)

    def do_GET(self):
        if self.headers.get("Host")!="127.0.0.1:"+str(self.server.server_port):
            self.send_error(404)
            return
        with self.server.lock:
            stream = self.server.streams.get(self.path)
        if not stream or stream[0] < time.monotonic():
            self.send_error(404)
            return
        byte_range = self.headers.get("Range","bytes=0-")
        m = re.fullmatch(r"bytes=(\d{1,12})-(\d{0,12})",byte_range)
        if not m:
            self.send_error(416)
            return
        start = int(m[1])
        end = min(start+2097151,int(m[2] or start+2097151))
        try:
            if isinstance(stream[1], Path):
                size = stream[1].stat().st_size
                end = min(end, size-1)
                if start > end:
                    self.send_error(416)
                    return
                with stream[1].open("rb") as f:
                    f.seek(start)
                    data = f.read(end-start+1)
                content_range = f"bytes {start}-{end}/{size}"
            else:
                req = Request(stream[1],headers={"Range":f"bytes={start}-{end}"})
                with urlopen(req, timeout=12) as res:
                    if res.status!=206 or not res.headers.get("Content-Range","").startswith(f"bytes {start}-"):
                        raise ValueError()
                    data=res.read(2097153)
                    if not data or len(data)>2097152:
                        raise ValueError()
                    content_range=res.headers["Content-Range"]
        except (OSError,ValueError):
            self.send_error(502)
            return
        self.send_response(206)
        self.send_header("Content-Type",stream[2])
        self.send_header("Content-Length",str(len(data)))
        self.send_header("Content-Range",content_range)
        self.send_header("Accept-Ranges","bytes")
        self.send_header("Cache-Control","no-store")
        try:
            self.end_headers()
            self.wfile.write(data)
        except OSError:
            pass


class AudioServer(ThreadingHTTPServer):
    allow_reuse_address = False

    def __init__(self):
        super().__init__(("127.0.0.1",0), AudioHandler)
        self.streams = OrderedDict()
        self.lock = threading.Lock()
        self.jobs = threading.BoundedSemaphore(3)
        self.recent = {}
        self.worker = Worker()

    def __enter__(self):
        threading.Thread(target=self.serve_forever,args=(.15,),daemon=True).start()
        return self

    def __exit__(self, *args):
        self.worker.close()
        self.shutdown()
        self.server_close()

    def register_riff(self, item):
        provider = item["provider"]
        if item.get("file"):
            target = Path(item["file"]).resolve()
            mime = {".m4a":"audio/mp4", ".mp4":"audio/mp4", ".webm":"audio/webm",
                    ".opus":"audio/ogg", ".ogg":"audio/ogg", ".mp3":"audio/mpeg",
                    ".flac":"audio/flac", ".wav":"audio/wav"}.get(target.suffix.lower())
            if not mime or not target.is_file() or not any(
                    target.is_relative_to(self.worker.data.resolve() / folder) for folder in ("tracks","library")):
                return None
        elif provider == "soundcloud" and re.fullmatch(r"[0-9]+", item["id"]):
            return dict(source="soundcloud", provider=provider, id="sc"+item["id"])
        else:
            target = item["stream"]
            url = urlsplit(target)
            if (url.scheme != "https" or url.port or url.username or url.password or
                    not (url.hostname or "").endswith((".googlevideo.com",".sndcdn.com",".tiktokcdn.com",".tiktokv.com",".tiktokcdn-us.com"))):
                return None
            mime = parse_qs(url.query).get("mime", ["audio/mp4"])[0]
            if mime not in ("audio/mp4","audio/webm","audio/mpeg","video/mp4"):
                return None
        path = "/"+secrets.token_hex(24)
        with self.lock:
            self.streams[path] = (time.monotonic()+3600,target,mime)
            while len(self.streams)>32:
                self.streams.popitem(last=False)
        return dict(source="riff", provider=provider, id=item["id"], preview="/api/full"+path)

    def find(self, args):
        title, artist = (str(args.get(k) or "").strip()[:180] for k in ("title","artist"))
        duration = min(86400,max(0,int(args.get("duration") or 0)))
        key = (title, artist, duration)
        with self.lock:
            cached = self.recent.get(key)
            if cached and cached[0] > time.monotonic():
                return cached[1]
        if not title or not artist or not self.jobs.acquire(blocking=False):
            return None
        try:
            item = resolve(title,artist,duration)
        finally:
            self.jobs.release()
        if not item:
            return None
        path = "/"+secrets.token_hex(24)
        with self.lock:
            self.streams[path] = (time.monotonic()+3600,item["url"],
                                  "audio/mp4" if item["ext"]=="m4a" else "audio/webm")
            while len(self.streams)>32:
                self.streams.popitem(last=False)
        result = dict(source="youtube",id=item["id"],duration=item["duration"],preview="/api/full"+path,
                    cover="https://i.ytimg.com/vi/"+item["id"]+"/hqdefault.jpg")
        with self.lock:
            self.recent = {k:v for k,v in self.recent.items() if v[0] > time.monotonic() and
                           v[1]["preview"][9:] in self.streams}
            self.recent[key] = (time.monotonic()+300, result)
        return result
