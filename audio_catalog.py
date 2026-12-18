"""Independent, user-initiated search through the public Audius API.

Return a stable official streaming route, never a CDN address or a download.
No Spotify SDK / API results or identifiers are inputs to this module.
"""
from http.client import HTTPSConnection, HTTPException
import json
import re
from urllib.parse import urlencode

APP = "JIRSQUADPlayer"


def public_track(row):
    if not isinstance(row, dict):
        return None
    access = row.get("access")
    if (row.get("is_streamable") is not True or row.get("is_stream_gated") is not False
            or row.get("is_unlisted") is not False or row.get("is_delete") or row.get("is_hidden")
            or row.get("stream_conditions") or not isinstance(access, dict) or access.get("stream") is not True):
        return None
    identifier = str(row.get("id") or "")
    path = str(row.get("permalink") or "")
    user = row.get("user") or {}
    title = str(row.get("title") or "").strip()[:300]
    artist = str(user.get("name") or "").strip()[:180] if isinstance(user, dict) else ""
    duration = row.get("duration")
    if not (re.fullmatch(r"[a-zA-Z0-9_-]{3,48}", identifier)
            and re.fullmatch(r"/[\w.-]+/[\w.%-]{1,500}", path)
            and title and artist and isinstance(duration, (float, int)) and 0 < duration <= 86400):
        return None
    artwork = row.get("artwork") or {}
    cover = str(artwork.get("480x480") or "") if isinstance(artwork, dict) else ""
    if not re.fullmatch(r"https://[a-zA-Z0-9.-]+/content/[a-zA-Z0-9]+/480x480\.jpg", cover):
        cover = ""
    return dict(id="au"+identifier, source="audius", title=title, artist=artist, cover=cover,
                duration=round(duration), external={"audius": "https://audius.co"+path},
                preview=f"https://api.audius.co/v1/tracks/{identifier}/stream?app_name={APP}")


def search(value):
    query = " ".join(str(value or "").split())
    if not query or len(query) > 240 or re.search(r"https?://|spotify[:.]|spotify\.link", query, re.I):
        raise ValueError("Введите имя исполнителя или название записи вместо ссылки.")
    client = HTTPSConnection("api.audius.co", timeout=9)
    try:
        path = "/v1/tracks/search?" + urlencode(dict(query=query, limit=15, app_name=APP))
        client.request("GET", path, headers={"Accept": "application/json", "User-Agent": APP+"/2.4"})
        response = client.getresponse()
        if response.status == 429:
            raise ValueError("Audius временно ограничил запросы. Повторите позже.")
        if response.status != 200:
            raise ValueError("Каталог Audius временно недоступен.")
        body = response.read(2_000_001)
        if len(body) > 2_000_000:
            raise ValueError("Слишком большой ответ Audius.")
        data = json.loads(body)
        if not isinstance(data, dict) or not isinstance(data.get("data"), list):
            raise ValueError("Audius не вернул список записей.")
        return [track for row in data["data"][:15] if (track := public_track(row))]
    except (OSError, HTTPException, json.JSONDecodeError):
        raise ValueError("Audius не отвечает. Проверьте подключение к интернету.") from None
    finally:
        client.close()
