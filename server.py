#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""MACLOURIER | МАКЛЮРЬЕР: embedded Windows app; private loopback audio server."""
import argparse
import json
import re
import sys
import time
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import HTTPRedirectHandler, Request, build_opener, urlopen
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36"
_sc_client_id = {"value": None, "at": 0.0}
def _fetch(url, timeout=20):
    req = Request(url, headers={"User-Agent": UA})
    with urlopen(req, timeout=timeout) as resp:
        return resp.status, resp.headers, resp.read()
def get_soundcloud_client_id():
    if _sc_client_id["value"] and time.time() - _sc_client_id["at"] < 1800:
        return _sc_client_id["value"]
    _, _, data = _fetch("https://soundcloud.com/")
    html = data.decode("utf-8", "ignore")
    found = re.search(r'client_id["\']?\s*[:=]\s*["\']([A-Za-z0-9]{16,})["\']', html)
    if not found:
        scripts = re.findall(r'src="([^"]+\.js[^"]*)"', html)[:40]
        for src in scripts:
            try:
                _, _, js = _fetch(src)
                found = re.search(r'client_id["\']?\s*[:=]\s*["\']([A-Za-z0-9]{16,})["\']', js.decode("utf-8", "ignore"))
                if found:
                    break
            except Exception:
                continue
    if not found:
        raise RuntimeError("SoundCloud client_id not found")
    _sc_client_id["value"] = found.group(1)
    _sc_client_id["at"] = time.time()
    return _sc_client_id["value"]
def soundcloud_search(query):
    cid = get_soundcloud_client_id()
    url = "https://api-v2.soundcloud.com/search/tracks?q=" + quote(query) + "&client_id=" + cid + "&limit=25&offset=0"
    _, _, data = _fetch(url)
    payload = json.loads(data.decode("utf-8", "ignore"))
    items = payload.get("collection") or []
    return [row for t in items if (row := normalize_sc_track(t))]


def soundcloud_related(track_id):
    if not re.fullmatch(r"[0-9]{1,20}", str(track_id)):
        raise ValueError("Invalid SoundCloud track")
    cid = get_soundcloud_client_id()
    url = f"https://api-v2.soundcloud.com/tracks/{track_id}/related?limit=40&client_id={cid}"
    payload = json.loads(_fetch(url, timeout=8)[2])
    return [row for t in payload.get("collection", []) if (row := normalize_sc_track(t))]


def full_transcodings(track):
    if (track.get("streamable") is not True or track.get("policy") not in ("ALLOW","MONETIZE")
            or track.get("access") in ("preview", "blocked")):
        return []
    duration = track.get("full_duration") or track.get("duration") or 0
    if not duration or (track.get("duration") or 0) < duration - 2000:
        return []
    return [tr for tr in (track.get("media") or {}).get("transcodings", [])
            if tr.get("snipped") is False and tr.get("url")
            and (tr.get("duration") or 0) >= duration - 2000]


def normalize_sc_track(t, *, playlist=False):
    if not isinstance(t, dict) or t.get("kind", "track") != "track":
        return None
    if not playlist and not full_transcodings(t):
        return None
    if playlist and (not t.get("title") or not t.get("id")):
        return None
    return {"id": t.get("id"), "title": t.get("title") or "", "artist": ((t.get("user") or {}).get("username") or ""), "artwork_url": t.get("artwork_url") or "", "duration_ms": t.get("full_duration") or t.get("duration") or 0, "permalink_url": t.get("permalink_url") or "", "genre": t.get("genre") or ""}
def playlist_tracks(items, cid):
    # Keep the original order and duplicates when resolving ID-only entries.
    ids = [str(t["id"]) for t in items if isinstance(t, dict)
           and re.fullmatch(r"[0-9]{1,20}", str(t.get("id", "")))]
    by_id = {str(t["id"]): t for t in items if isinstance(t, dict) and t.get("id") and t.get("title")}
    missing = list(dict.fromkeys(i for i in ids if i not in by_id or not by_id[i].get("user")))
    for start in range(0, len(missing), 50):
        batch = missing[start:start+50]
        try:
            path = "https://api-v2.soundcloud.com/tracks?ids=" + ",".join(batch) + "&client_id=" + cid
            data = json.loads(_fetch(path, timeout=10)[2])
            rows = data.get("collection", []) if isinstance(data, dict) else data
            for row in rows:
                if isinstance(row, dict) and str(row.get("id")) in batch and row.get("title"):
                    by_id[str(row["id"])] = row
        except (OSError, ValueError):
            continue
    return [t for i in ids if (t := normalize_sc_track(by_id.get(i), playlist=True))]


def soundcloud_resolve(url):
    cid = get_soundcloud_client_id()
    api_url = "https://api-v2.soundcloud.com/resolve?url=" + quote(url, safe="") + "&client_id=" + cid
    _, _, data = _fetch(api_url)
    payload = json.loads(data.decode("utf-8", "ignore"))
    kind = payload.get("kind")
    if kind == "playlist":
        items = payload.get("tracks") or []
        tracks = playlist_tracks(items, cid)
        total = max(len(items), int(payload.get("track_count") or 0))
        return dict(ok=True, title=payload.get("title") or "SoundCloud playlist",
                    tracks=tracks, total=total, partial=len(tracks)<total, playlistId=payload.get("id"))
    if kind == "track":
        one = normalize_sc_track(payload)
        return {"ok": True, "title": payload.get("title") or "SoundCloud track", "tracks": [one] if one else []}
    return {"ok": False, "title": "", "tracks": []}

def _resolve_transcoding(url, cid):
    sep = "&" if "?" in url else "?"
    full = url + sep + "client_id=" + cid
    class _NoRedirect(HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            return None
    opener = build_opener(_NoRedirect)
    request = Request(full, headers={"User-Agent": UA})
    try:
        with opener.open(request, timeout=20) as resp:
            body = resp.read()
            if resp.headers.get("Location"):
                return resp.headers.get("Location")
            try:
                return json.loads(body.decode("utf-8", "ignore")).get("url")
            except Exception:
                return None
    except HTTPError as exc:
        if exc.code in (301, 302, 303, 307, 308) and exc.headers.get("Location"):
            return exc.headers.get("Location")
        raise
class SoundCloudUnavailable(RuntimeError):
    """The service offers no supported public full-length rendition."""


def soundcloud_stream_url(track_id, *, hls_only=False):
    cid = get_soundcloud_client_id()
    _, _, data = _fetch("https://api-v2.soundcloud.com/tracks/" + str(track_id) + "?client_id=" + cid)
    track = json.loads(data.decode("utf-8", "ignore"))
    # HLS.js can demux both fragmented MP4 and packed MP3/AAC audio.
    # Never attempt encrypted protocols, snippets or restricted recordings.
    formats = {"progressive": ("audio/mpeg", "audio/mp4"),
               "hls": ("audio/mp4", "audio/mpeg", "audio/aac", "audio/aacp")}
    candidates = []
    for tr in full_transcodings(track):
        fmt = tr.get("format") or {}
        protocol = fmt.get("protocol")
        mime = str(fmt.get("mime_type") or "").partition(";")[0].strip().lower()
        if tr.get("drm") or protocol not in formats or (hls_only and protocol != "hls"):
            continue
        if mime not in formats[protocol] and not (protocol == "progressive" and not mime):
            continue
        rank = (protocol == "hls", formats[protocol].index(mime) if mime else 0)
        candidates.append((rank, tr["url"]))
    if not candidates:
        raise SoundCloudUnavailable("No supported public stream")
    for (is_hls, _), endpoint in sorted(candidates, key=lambda item: item[0]):
        try:
            direct = _resolve_transcoding(endpoint, cid)
        except HTTPError as exc:
            if exc.code in (401, 403, 429):
                raise
            continue
        except (OSError, ValueError):
            continue
        if direct:
            return direct, is_hls, track["duration"]/1000
    raise RuntimeError("SoundCloud streams did not respond")


def rewrite_hls_playlist(text, base_url):
    from urllib.parse import urljoin
    out = []
    for line in text.splitlines():
        stripped = line.strip()
        if stripped.startswith("#EXT-X-MAP:") and 'URI="' in stripped:
            m = re.search(r'URI="([^"]+)"', stripped)
            if m:
                absolute = urljoin(base_url, m.group(1))
                line = stripped.replace(m.group(1), "/api/proxy?u=" + quote(absolute, safe=""))
        elif stripped and not stripped.startswith("#"):
            absolute = urljoin(base_url, stripped)
            line = "/api/proxy?u=" + quote(absolute, safe="")
        out.append(line)
    return "\n".join(out)


def main():
    parser = argparse.ArgumentParser(description="MACLOURIER | МАКЛЮРЬЕР")
    parser.add_argument("--app", action="store_true", help="Окно плеера (по умолчанию)")
    parser.add_argument("--riff-check", action="store_true", help="Проверка локального движка Riff без сети")
    parser.add_argument("--preview-check", action="store_true", help="Проверка поиска и полных записей в отдельном профиле")
    parser.add_argument("--startup-check", action="store_true", help="Проверка обычного запуска в отдельном чистом профиле")
    parser.add_argument("--smoke", action="store_true", help="Проверка в отдельном профиле, без сети")
    parser.add_argument("--export-library", action="store_true", help="Перенос из предыдущей версии")
    args = parser.parse_args()
    if args.riff_check:
        from riff_bridge import self_check
        return self_check()
    if args.startup_check and (args.smoke or args.preview_check or args.export_library):
        parser.error("--startup-check runs separately")
    if args.export_library:
        from legacy_export import export_previous_library
        export_previous_library()
        return 0
    import desktop
    return desktop.run(sys.modules[__name__], args.smoke or args.preview_check, args.preview_check, args.startup_check)


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        if sys.stderr or "--smoke" in sys.argv:
            raise
        import ctypes
        ctypes.windll.user32.MessageBoxW(0, "Не удалось запустить плеер.\n" + str(exc), "MACLOURIER | МАКЛЮРЬЕР", 16)
        raise SystemExit(1)
