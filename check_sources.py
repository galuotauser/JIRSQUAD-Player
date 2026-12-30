"""Run without third-party packages. Never collect profile data or download media."""
from concurrent.futures import ThreadPoolExecutor
from time import monotonic
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError
import json
from http.client import HTTPException
import socket
import ssl

PROBES = {
    "Deezer": ("https://api.deezer.com/search?q=Bach&limit=1", "data"),
    "Apple": ("https://itunes.apple.com/search?term=Bach&entity=song&limit=1", "results"),
    "Audius": ("https://api.audius.co/v1/tracks/search?query=Bach&limit=5&app_name=JIRSQUADPlayer", "data"),
    "SoundCloud": ("https://soundcloud.com/", None),
    "YouTube Music": ("https://music.youtube.com/", None),
    "LRCLIB": ("https://lrclib.net/", None),
}

def probe(entry):
    name, (url, key) = entry
    start = monotonic()
    ok = False
    try:
        req = Request(url, headers={"User-Agent": "JIRSQUADPlayer/4.2.2"})
        with urlopen(req, timeout=9) as response:
            status = response.status
            result = f"HTTP {status}"
            if status == 200 and key:
                payload = json.loads(response.read(1_000_000))
                rows = payload.get(key) if isinstance(payload, dict) else None
                ok = isinstance(rows, list) and bool(rows)
                if not ok:
                    result = "Пустой ответ" if rows == [] else "Неожиданный ответ"
            elif status == 200:
                ok = bool(response.read(1))
                if not ok:
                    result = "Пустой ответ"
    except HTTPError as exc:
        result = f"HTTP {exc.code}"
        exc.close()
    except (OSError, HTTPException, ValueError) as exc:
        reason = getattr(exc, "reason", exc)
        result = ("DNS" if isinstance(reason, socket.gaierror) else "TLS" if isinstance(reason, ssl.SSLError)
                  else "Тайм-аут" if isinstance(reason, TimeoutError) else
                  "Неожиданный ответ" if isinstance(reason, ValueError) else "Ошибка соединения")
    return dict(name=name, ok=ok, result=result, ms=round((monotonic()-start)*1000))


def check_all():
    with ThreadPoolExecutor(max_workers=len(PROBES)) as pool:
        return list(pool.map(probe, PROBES.items()))


if __name__ == "__main__":
    for row in check_all():
        scope = "search" if PROBES[row["name"]][1] else "website only"
        print(f"{row['name']} ({scope}): {row['result']} ({row['ms']} ms)")
