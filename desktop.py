"""MACLOURIER: private stdio bridge between Python and the embedded desktop window."""
import base64
import ctypes
from ctypes import wintypes
import hashlib
import hmac
from http.server import BaseHTTPRequestHandler, HTTPServer as BaseServer
from http.client import HTTPSConnection, HTTPException
import socket
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import tempfile
import threading
import time
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, urlopen
import webbrowser

from app_paths import DATA_ROOT as PREFS

BASE = Path(getattr(sys, "_MEIPASS", None) or Path(__file__).resolve().parent)
# WebView2 storage is scoped to the original origin, including offline files.
ORIGIN = "https://jirsquad.invalid"
REDIRECT = "http://127.0.0.1:8765/callback"
SPOTIFY_SCOPES = "user-library-read streaming user-read-playback-state user-modify-playback-state playlist-read-private playlist-read-collaborative"
LOGIN_SECONDS = 180.0
CLIENT_ID = re.compile("[0-9a-fA-F]{32}")
# Public application identifiers provided by the publisher. No client secret.
DEFAULT_SPOTIFY_CLIENT_ID = "598566062b944838b637e7eb1afd6978"
DEFAULT_DISCORD_APP_ID = "1581930618101702729"


def default_app_ids():
    return dict(spotifyClientId=DEFAULT_SPOTIFY_CLIENT_ID, discordApplicationId=DEFAULT_DISCORD_APP_ID)


class PlayerError(Exception):
    """Only these messages are forwarded to the interface."""


class ReconnectRequired(PlayerError):
    """The owner may reconnect, without silently deleting the saved session."""


def protect(data, decrypt=False):
    """DPAPI, current Windows user. No keys stored in the renderer or config."""
    class Blob(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("data", ctypes.c_void_p)]
    buf = ctypes.create_string_buffer(data)
    source, target = Blob(len(data), ctypes.addressof(buf)), Blob()
    api = ctypes.windll.crypt32
    fn = api.CryptUnprotectData if decrypt else api.CryptProtectData
    if not fn(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(target)):
        raise ctypes.WinError()
    try:
        return ctypes.string_at(target.data, target.size)
    finally:
        ctypes.windll.kernel32.LocalFree(ctypes.c_void_p(target.data))


def public_config(directory=None):
    IDs = {}
    local = directory or (Path(sys.executable).parent if getattr(sys, "frozen", False) else BASE)
    try:
        data = json.loads((local / "integrations.json").read_text(encoding="utf-8-sig"))
        if isinstance(data, dict):
            IDs = data
    except (OSError, ValueError):
        pass
    sp = str(os.getenv("MACLOURIER_SPOTIFY_CLIENT_ID", os.getenv("JIRSQUAD_SPOTIFY_CLIENT_ID")) or IDs.get("spotifyClientId", "")).strip()
    dc = str(os.getenv("MACLOURIER_DISCORD_APP_ID", os.getenv("JIRSQUAD_DISCORD_APP_ID")) or IDs.get("discordApplicationId", "")).strip()
    return dict(spotifyClientId=sp if CLIENT_ID.fullmatch(sp) else DEFAULT_SPOTIFY_CLIENT_ID,
                discordApplicationId=dc if re.fullmatch(r"[0-9]{17,20}", dc) else DEFAULT_DISCORD_APP_ID)


def pkce_params(cid, redirect):
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).rstrip(b"=").decode()
    return verifier, dict(response_type="code", client_id=cid, redirect_uri=redirect,
                          scope=SPOTIFY_SCOPES, state=secrets.token_urlsafe(32),
                          code_challenge_method="S256", code_challenge=challenge)


class HTTPServer(BaseServer):
    # Windows may otherwise bind two processes to the previous player's port.
    allow_reuse_address = False

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


class Callback(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def setup(self):
        super().setup()
        self.connection.settimeout(3)

    def do_GET(self):
        parsed = urlsplit(self.path)
        params = parse_qs(parsed.query)
        state = (params.get("state") or [""])[0]
        if (parsed.path != "/callback" or
                self.headers.get("Host") != "127.0.0.1:%s" % self.server.server_port or
                not hmac.compare_digest(state.encode(), self.server.state.encode())):
            self.send_error(400)
            return
        code = (params.get("code") or [""])[0]
        self.server.reason = (params.get("error") or [""])[0]
        self.server.result = code if code and "error" not in params else ""
        message = "Ответ получен. Вернитесь в плеер." if self.server.result else "Spotify не завершил вход. Вернитесь в плеер."
        html = ("<!doctype html><meta charset=utf-8><title>MACLOURIER | МАКЛЮРЬЕР</title>"
                "<style>body{font:18px system-ui;background:#0d0e12;color:white;display:grid;place-items:center;height:90vh}</style>"
                "<main><strong>MACLOURIER | МАКЛЮРЬЕР</strong><p>" + message + "</p></main>").encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Length", str(len(html)))
        self.end_headers()
        self.wfile.write(html)


class Spotify:
    def __init__(self, profile_dir=None):
        self.path = (profile_dir or PREFS) / "spotify.dat"
        self.lock = threading.RLock()
        self.pending = None
        try:
            self.record = json.loads(protect(self.path.read_bytes(), decrypt=True))
            if not isinstance(self.record, dict):
                self.record = {}
        except (OSError, ValueError):
            self.record = {}

    def connected(self):
        return bool(self.record.get("access_token") and CLIENT_ID.fullmatch(str(self.record.get("client_id", ""))))

    def _save(self, record):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        sealed = protect(json.dumps(record).encode())
        with tempfile.NamedTemporaryFile(dir=self.path.parent, delete=False) as tmp:
            tmp.write(sealed)
        os.replace(tmp.name, self.path)
        self.record = record

    @staticmethod
    def _exchange(params):
        req = Request("https://accounts.spotify.com/api/token", data=urlencode(params).encode(),
                      headers={"Content-Type": "application/x-www-form-urlencoded"})
        try:
            with urlopen(req, timeout=14) as response:
                data = json.load(response)
            if not data.get("access_token"):
                raise PlayerError("Spotify не выдал доступ. Выполните вход заново.")
            return dict(client_id=params["client_id"], access_token=data["access_token"],
                        refresh_token=data.get("refresh_token") or params.get("refresh_token", ""),
                        expires=time.time() + int(data.get("expires_in", 3600)))
        except HTTPError as exc:
            if exc.code in (400, 401) and params.get("grant_type") == "refresh_token":
                raise ReconnectRequired("Сеанс Spotify истёк. Подключите аккаунт заново.") from None
            if exc.code in (400,401):
                raise PlayerError("Spotify не подтвердил вход. Войдите заново. Владелец приложения должен проверить адрес возврата " + REDIRECT) from None
            raise PlayerError(f"Spotify: ошибка {exc.code}. Не удалось подтвердить вход. Обратитесь к разработчику плеера.") from None
        except (OSError, ValueError):
            raise PlayerError("Не удалось связаться со Spotify. Проверьте соединение.") from None

    def login(self, cid):
        if not CLIENT_ID.fullmatch(cid):
            raise PlayerError("Настройки входа Spotify недоступны.")
        with self.lock:
            if self.pending is not None:
                raise PlayerError("Завершите уже открытый вход в Spotify.")
            cancel = self.pending = threading.Event()
        try:
            # One request, 3 minutes maximum. No listener before pressing Connect.
            try:
                try:
                    listener = HTTPServer(("127.0.0.1", 8765), Callback)
                except OSError:
                    # PKCE permits a dynamic loopback port with the registered path.
                    listener = HTTPServer(("127.0.0.1", 0), Callback)
            except OSError:
                raise PlayerError("Не удалось открыть локальный адрес ответа Spotify. Повторите вход.") from None
            with listener:
                redirect = "http://127.0.0.1:%s/callback" % listener.server_port
                verifier, params = pkce_params(cid, redirect)
                listener.state = params["state"]
                listener.result = None
                listener.reason = ""
                listener.timeout = .15
                if not webbrowser.open("https://accounts.spotify.com/authorize?" + urlencode(params)):
                    raise PlayerError("Не удалось открыть браузер для входа в Spotify.")
                deadline = time.monotonic() + LOGIN_SECONDS
                while listener.result is None and not cancel.is_set() and time.monotonic() < deadline:
                    listener.handle_request()
            if cancel.is_set() or listener.reason == "access_denied":
                raise PlayerError("Вход в Spotify отменён.")
            if listener.result == "":
                if listener.reason == "invalid_scope":
                    raise PlayerError("Spotify отклонил запрошенные разрешения. Проверьте доступ приложения к Web API и Web Playback SDK.")
                raise PlayerError("Spotify не подтвердил вход. Проверьте настройки приложения и повторите попытку.")
            if not listener.result:
                raise PlayerError("Время ожидания истекло. Если Spotify отклонил адрес возврата, в Dashboard нужен " + REDIRECT)
            record = self._exchange(dict(grant_type="authorization_code", code=listener.result,
                                         redirect_uri=redirect, client_id=cid, code_verifier=verifier))
            with self.lock:
                if cancel.is_set():
                    raise PlayerError("Вход в Spotify отменён.")
                self._save(record)
                return True
        finally:
            with self.lock:
                self.pending = None

    def cancel(self):
        with self.lock:
            if self.pending:
                self.pending.set()
        return True

    def access(self, force=False):
        with self.lock:
            if not self.connected():
                return None
            if force or float(self.record.get("expires") or 0) < time.time() + 60:
                if not self.record.get("refresh_token"):
                    raise ReconnectRequired("Войдите в Spotify заново.")
                record = self._exchange(dict(grant_type="refresh_token",
                                             refresh_token=self.record["refresh_token"],
                                             client_id=self.record["client_id"]))
                self._save(record)
            return self.record["access_token"]

    def api(self, args):
        """Use Spotify HTTPS directly: no local HTTP proxy or browser CORS dependency."""
        path = str(args.get("path", ""))
        method = args.get("method", "GET")
        parsed = urlsplit(path)
        allowed = {"GET": r"/v1/(?:me(?:/player(?:/devices)?|/playlists|/tracks)?|search|playlists/[a-zA-Z0-9]{22}(?:/items)?)",
                   "PUT": r"/v1/me/player/(?:play|pause|seek|volume)"}
        if (parsed.scheme or parsed.netloc or parsed.fragment or not path.startswith("/v1/") or
                len(path) > 4000 or method not in allowed or not re.fullmatch(allowed[method], parsed.path)):
            raise PlayerError("Неизвестный запрос Spotify.")
        body = args.get("body") or None
        if body is not None:
            if parsed.path != "/v1/me/player/play" or method != "PUT":
                raise PlayerError("Неизвестная команда плеера.")
            try:
                items = json.loads(body)["uris"]
                if len(items) != 1 or not re.fullmatch(r"spotify:track:[A-Za-z0-9]{22}", items[0]):
                    raise ValueError()
                body = json.dumps({"uris": items}).encode()
            except (KeyError, TypeError, ValueError):
                raise PlayerError("Проверьте ссылку на трек Spotify.") from None
        for attempt in range(2):
            try:
                token = self.access(force=bool(attempt))
            except ReconnectRequired:
                return dict(status=401)
            if not token:
                return dict(status=401)
            headers = {"Authorization": "Bearer " + token, "Accept": "application/json",
                       "User-Agent": "MACLOURIER/2.4"}
            if body is not None:
                headers["Content-Type"] = "application/json"
            # Never follow a redirect with credentials. The status check for
            # /me only evaluates HTTP status; profile details aren't needed.
            conn = HTTPSConnection("api.spotify.com", timeout=12)
            try:
                conn.request(method, path, body=body, headers=headers)
                response = conn.getresponse()
                code = response.status
                if code == 401 and not attempt:
                    continue
                if not 200 <= code < 300:
                    note = response.read(4096).lower()
                    reason = ("allowlist" if b"user may not be registered" in note else
                              "premium" if b"premium" in note else
                              "scope" if b"scope" in note else "")
                    return dict(status=code, reason=reason)
                if parsed.path == "/v1/me" or code == 204:
                    return dict(status=code)
                raw = response.read(1_800_001)
                if len(raw) > 1_800_000:
                    raise PlayerError("Слишком большой ответ Spotify. Повторите попытку.")
                return dict(status=code, data=json.loads(raw) if raw else None)
            except (OSError, HTTPException, ValueError):
                return dict(status=0)
            finally:
                conn.close()

    def disconnect(self):
        with self.lock:
            self.cancel()
            self.path.unlink(missing_ok=True)
            self.record = {}
        return True


def catalog(kind, query, offset=0, scope=""):
    offset = max(0, min(int(offset), 9975))
    apple = dict(term=query, media="music", entity="song", limit=25, offset=offset, lang="ru_ru")
    if scope == "artist":
        apple["attribute"] = "artistTerm"
    urls = {
        "chart": "https://api.deezer.com/chart/0/tracks?limit=16",
        "deezer": "https://api.deezer.com/search?" + urlencode(dict(q=query, limit=25, index=offset)),
        "artists": "https://api.deezer.com/search/artist?" + urlencode(dict(q=query, limit=12)),
        "apple": "https://itunes.apple.com/search?" + urlencode(apple),
    }
    if kind not in urls:
        raise PlayerError("Неизвестный каталог.")
    req = Request(urls[kind], headers={"User-Agent":"MACLOURIER/2.4", "Accept":"application/json"})
    with urlopen(req, timeout=7) as res:
        return json.loads(res.read(2_000_000))


def wallpaper_search(args):
    """Public Wallhaven catalog, SFW only. Never accept a caller-provided URL."""
    query = str(args.get("query", ""))[:100].strip()
    options = dict(q=query, purity="100", categories="111", order="desc",
                   page=max(1, min(500, int(args.get("page", 1)))))
    sorting = args.get("sort")
    options["sorting"] = sorting if sorting in ("toplist", "date_added", "random") else "toplist"
    if args.get("size") in ("1920x1080", "2560x1440", "3840x2160"):
        options["atleast"] = args["size"]
    if args.get("ratio") in ("16x9", "16x10", "21x9", "9x16"):
        options["ratios"] = args["ratio"]
    req = Request("https://wallhaven.cc/api/v1/search?" + urlencode(options),
                  headers={"User-Agent": "MACLOURIER/4.2", "Accept": "application/json"})
    try:
        with urlopen(req, timeout=12) as result:
            data = json.loads(result.read(1_000_000))
        rows = []
        for item in data["data"][:24]:
            if item.get("purity") != "sfw" or not re.fullmatch(r"[a-z0-9]{6}", item.get("id", "")):
                continue
            src, thumb = item["path"], item["thumbs"]["large"]
            if not (re.fullmatch(r"https://w\.wallhaven\.cc/full/[a-z0-9]{2}/wallhaven-[a-z0-9]{6}\.(?:jpg|png|webp)", src)
                    and re.fullmatch(r"https://th\.wallhaven\.cc/lg/[a-z0-9]{2}/[a-z0-9]{6}\.jpg", thumb)):
                continue
            rows.append(dict(id=item["id"], src=src, thumb=thumb, name=item["resolution"]))
        return dict(rows=rows, pages=data["meta"]["last_page"])
    except (OSError, KeyError, ValueError, TypeError) as exc:
        raise PlayerError("Wallhaven недоступен. Проверьте подключение или выберите свои обои.") from exc


class Bridge:
    def __init__(self, sc, testing, preview_check=False, profile_dir=None):
        self.profile_dir = profile_dir
        self.preview_check = preview_check
        self.sc = sc
        self.testing = testing
        self.spotify = None if testing else Spotify(profile_dir)

    def invoke(self, op, args):
        if op == "wallpapers.search":
            if self.testing:
                raise PlayerError("Офлайн-проверка")
            return wallpaper_search(args)
        if op == "network.check":
            if self.testing:
                raise PlayerError("Офлайн-проверка")
            from check_sources import check_all
            return check_all()
        if op == "lyrics.find":
            from lyrics_catalog import lookup
            if self.testing and not (self.preview_check and args.get("title")=="Бимер" and args.get("artist")=="3g0th2002"):
                return None
            try:
                return lookup(args)
            except (OSError,ValueError,TypeError):
                raise PlayerError("LRCLIB не отвечает. Проверьте подключение и повторите поиск.") from None
        if op == "sc.trends":
            if self.testing:
                return {"status": "unavailable", "tracks": []}
            from public_music import soundcloud_trends
            return soundcloud_trends(args.get("refresh") is True)
        if op == "sc.related":
            if self.testing:
                if not str(args.get("track","")).isdigit() or int(args["track"])>37:
                    return []
                return [dict(id=100+i, title="Песня "+str(i),artist="Группа "+str(i%10),
                             duration_ms=180000) for i in range(50)]
            return self.sc.soundcloud_related(str(args.get("track","")))
        if op == "sc.search":
            query = str(args["query"])[:180]
            if self.testing and (not self.preview_check or query != "3g0th2002 Бимер"):
                raise PlayerError("Офлайн-проверка")
            rows = self.sc.soundcloud_search(query)
            if self.testing:
                self.test_sc_ids = {str(r["id"]) for r in rows}
            return dict(ok=True, tracks=rows)
        if op == "sc.stream":
            tid = str(args["track"])
            if not re.fullmatch("[0-9]{1,20}", tid):
                raise PlayerError("Некорректный трек SoundCloud.")
            if self.testing and tid not in getattr(self,"test_sc_ids",set()):
                raise PlayerError("Офлайн-проверка")
            try:
                url, hls, seconds = self.sc.soundcloud_stream_url(tid, hls_only=args.get("hlsOnly") is True)
            except self.sc.SoundCloudUnavailable:
                raise PlayerError("SoundCloud: полная запись недоступна в плеере. Откройте трек на сайте.") from None
            if not hls:
                return dict(url=url)
            raw = self.sc._fetch(url)[2].decode("utf-8", "ignore")
            if re.search(r"^#EXT-X-(?:SESSION-)?KEY:(?!METHOD=NONE(?:,|\s|$))", raw, re.MULTILINE):
                raise PlayerError("SoundCloud: защищённая запись недоступна в плеере. Откройте трек на сайте.")
            lengths = re.findall(r"^#EXTINF:([0-9.]+)", raw, re.MULTILINE)
            if "#EXT-X-ENDLIST" not in raw or abs(sum(map(float, lengths)) - seconds) > 3:
                raise PlayerError("Нет полной записи SoundCloud.")
            manifest = self.sc.rewrite_hls_playlist(raw, url).replace("/api/proxy?u=", ORIGIN + "/api/proxy?u=")
            return dict(manifest=manifest)
        if op in ("riff.search", "riff.resolve", "riff.import", "riff.lyrics", "riff.translate"):
            if self.testing and not self.preview_check:
                return None
            result = self.media.worker.call(op[5:], args)
            if op == "riff.resolve":
                return self.media.register_riff(result) if result and not args.get("prefetch") else None
            return result
        if op == "audio.full":
            online_fixture = args.get("artist") == "Jacob Lee" or (
                args.get("artist") == "The Rolling Stones" and args.get("title") == "Gimme Shelter")
            if self.testing and (not self.preview_check or not online_fixture):
                return None
            return self.media.find(args)
        if op == "yandex.track":
            from public_music import yandex_track
            url = str(args.get("url") or "")
            if self.testing:
                if url != "https://music.yandex.ru/album/419460/track/71263":
                    return None
                if not self.preview_check:
                    return dict(title="Gimme Shelter", artist="The Rolling Stones", duration=271)
            try:
                return yandex_track(url)
            except (OSError, ValueError):
                raise PlayerError("Не удалось прочитать данные трека Яндекс Музыки.") from None
        if op == "spotify.public":
            from public_music import public_playlist
            from spotify_links import EXAMPLES, canonical
            try:
                link = canonical(args.get("url"))
                if link["kind"] not in ("playlist", "album", "track"):
                    raise ValueError("Вставьте ссылку на трек, альбом или плейлист.")
                if self.testing and (not self.preview_check or link["url"] not in EXAMPLES):
                    raise PlayerError("Офлайн-проверка")
                result=public_playlist(link["url"])
                if self.testing and result["tracks"]:
                    self.test_art_urls=getattr(self,"test_art_urls",set()) | {
                        "https://open.spotify.com/track/"+track["uri"].split(":")[-1]
                        for track in result["tracks"][:12] if track.get("uri")}
                return result
            except (ValueError,OSError) as exc:
                raise PlayerError("Не удалось прочитать открытый список. Для частных плейлистов войдите в Spotify.") from exc
        if op == "spotify.card":
            from spotify_links import EXAMPLES, metadata
            if self.testing and (not self.preview_check or (args.get("url") not in EXAMPLES and args.get("url") not in getattr(self,"test_art_urls",set()))):
                raise PlayerError("Офлайн-проверка")
            try:
                return metadata(args.get("url"))
            except ValueError as exc:
                raise PlayerError(str(exc)) from exc
        if op == "audio.search":
            from audio_catalog import search
            query = args.get("query")
            if self.testing and (not self.preview_check or query != "deadmau5"):
                return []
            try:
                return search(query)
            except ValueError as exc:
                raise PlayerError(str(exc)) from exc
        if op == "artist.page":
            from artist_catalog import artist_page
            if self.testing:
                if not self.preview_check or args.get("name") != "Queen":
                    return dict(artistId="", tracks=[], releases=[], next=None)
            return artist_page(args)
        if self.testing:
            if op=="sc.resolve" and args.get("url")=="https://soundcloud.com/test/sets/sample":
                return dict(ok=True, playlistId=12, title="Sample", total=37, partial=False,
                            tracks=[dict(id=i, title="Трек "+str(i), artist="Тест") for i in range(1,38)])
            if op == "config":
                return dict(connected=False, **default_app_ids())
            if op == "catalog":
                if self.preview_check and args.get("kind") in ("deezer", "apple") and args.get("query") == "Bach":
                    return catalog(args["kind"], "Bach")
                return {"data":[]}
            raise PlayerError("Офлайн-проверка")
        if op == "config":
            config = public_config() if self.profile_dir is None else default_app_ids()
            stored = self.spotify.connected()
            config["connected"] = stored and self.spotify.record.get("client_id") == config["spotifyClientId"]
            config["reconnect"] = stored and not config["connected"]
            return config
        if op == "spotify.api":
            return self.spotify.api(args)
        if op == "spotify.login":
            return self.spotify.login(public_config()["spotifyClientId"])
        if op == "spotify.cancel":
            return self.spotify.cancel()
        if op == "spotify.token":
            return self.spotify.access(bool(args.get("force")))
        if op == "spotify.disconnect":
            return self.spotify.disconnect()
        if op == "catalog":
            return catalog(args["kind"], str(args.get("query", ""))[:180], args.get("offset", 0), args.get("scope"))
        if op == "playlist.read":
            from public_music import public_playlist
            try:
                return public_playlist(str(args.get("url", "")))
            except ValueError as exc:
                raise PlayerError(str(exc)) from exc
            except OSError as exc:
                raise PlayerError("Площадка не отдала список. Скопируйте треки из плейлиста и вставьте ниже.") from exc
        if op == "sc.resolve":
            url = str(args["url"])
            parsed = urlsplit(url)
            if parsed.scheme != "https" or not ((parsed.hostname or "") == "soundcloud.com" or
                                                (parsed.hostname or "").endswith(".soundcloud.com")):
                raise PlayerError("Вставьте ссылку SoundCloud.")
            return self.sc.soundcloud_resolve(url)
        raise PlayerError("Команда не поддерживается.")


def run(sc, smoke=False, preview_check=False, startup_check=False):
    from full_audio import AudioServer
    with AudioServer() as media:
        return run_window(sc, smoke, preview_check, startup_check, media)


def run_window(sc, smoke, preview_check, startup_check, media):
    if getattr(sys, "frozen", False):
        host = BASE / "MACLOURIER.Host.exe"
    else:
        from desktop_build import build
        host = build()
    args = [str(host), str(BASE)]
    if smoke or startup_check:
        root = Path.cwd() / "build"
        root.mkdir(exist_ok=True)
        temporary = Path(tempfile.mkdtemp(prefix="ui-check-", dir=root))
        media.worker.data = temporary / "riff"
        args.append(str(temporary))
        if startup_check:
            args.append("--startup-check")
        elif preview_check:
            args.append("--preview-check")
        if sys.stdout:
            print(temporary, flush=True)
    bridge = Bridge(sc, smoke, preview_check, temporary / "profile" if startup_check else None)
    bridge.media = media
    output_lock = threading.Lock()
    slots = threading.BoundedSemaphore(10)

    def reply(message):
        with output_lock:
            try:
                proc.stdin.write(json.dumps(message, ensure_ascii=True) + "\n")
                proc.stdin.flush()
            except (OSError, ValueError):
                pass

    def respond(message):
        try:
            result = bridge.invoke(message["op"], message.get("args") or {})
            reply(dict(id=message["id"], result=result))
        except PlayerError as exc:
            reply(dict(id=message["id"], error=str(exc)))
        except Exception:
            reply(dict(id=message["id"], error="Сервис не ответил. Повторите попытку."))
        finally:
            slots.release()

    # Recreate the entire WebView host on the same isolated test profile.
    for phase in range(2 if smoke else 1):
        if phase:
            args.append("--restart-check")
            time.sleep(.45)
        proc = subprocess.Popen(args, env=dict(os.environ, MACLOURIER_DATA=str(PREFS), MACLOURIER_AUDIO_PORT=str(media.server_port)), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                text=True, encoding="utf-8", errors="replace", creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            for line in proc.stdout:
                try:
                    request = json.loads(line.lstrip("\ufeff"))
                    if not isinstance(request, dict) or not isinstance(request.get("id"),str):
                        continue
                except ValueError:
                    continue
                if slots.acquire(blocking=False):
                    threading.Thread(target=respond, args=(request,), daemon=True).start()
                else:
                    reply(dict(id=request["id"], error="Слишком много запросов. Повторите через несколько секунд."))
        finally:
            if bridge.spotify:
                bridge.spotify.cancel()
            proc.stdin.close()
            proc.stdout.close()
        status = proc.wait()
        if status:
            break
    if smoke and not status:
        report = json.loads((temporary / "report.json").read_text(encoding="utf-8-sig"))
        checks = [json.loads(row) for row in (temporary / "layout.jsonl").read_text(encoding="utf-8-sig").splitlines()]
        restart = json.loads((temporary / "restart.json").read_text(encoding="utf-8-sig"))
        if (not report.get("done") or report["errors"] or not report["assertions"]
                or not all(report["assertions"].values()) or len(checks) != 36 or not all(c["ok"] for c in checks)
                or restart["errors"] or not restart["assertions"] or not all(restart["assertions"].values())):
            status = 1
    if startup_check and not status:
        report = json.loads((temporary / "startup.json").read_text(encoding="utf-8-sig"))
        if not report or not all(report.values()):
            status = 1
    if smoke or startup_check:
        # The profile is generated only for this check, never the real app profile.
        import shutil
        test_profile = temporary / "profile"
        if test_profile.resolve().parent == temporary.resolve() and temporary.resolve().parent == root.resolve():
            shutil.rmtree(test_profile, ignore_errors=True)
    return status
