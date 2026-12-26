"""Run without third-party packages. Never collect profile data or download media."""
from concurrent.futures import ThreadPoolExecutor
from time import monotonic
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError
import json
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
    try:
        req = Request(url, headers={"User-Agent": "JIRSQUADPlayer/4.2.2"})
        with urlopen(req, timeout=9) as response:
            result = "HTTP " + str(response.status)
            if key:
                rows = json.loads(response.read(1000000)).get(key)
                result += " / " + ("results" if isinstance(rows, list) and rows else "empty or unexpected response")
            else:
                result += " / website only"
    except HTTPError as exc:
        result = "HTTP " + str(exc.code)
    except (OSError, URLError, ValueError, AttributeError) as exc:
        reason = getattr(exc, "reason", exc)
        result = ("DNS" if isinstance(reason, socket.gaierror) else "TLS" if isinstance(reason, ssl.SSLError)
                  else "timeout" if isinstance(reason, TimeoutError) else type(reason).__name__)
    return f"{name}: {result} ({monotonic()-start:.2f}s)"

if __name__ == "__main__":
    with ThreadPoolExecutor(max_workers=6) as pool:
        for report in pool.map(probe, PROBES.items()):
            print(report)
