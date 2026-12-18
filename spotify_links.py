"""Spotify's documented oEmbed endpoint. Only validated public link metadata.
No browser state, streaming URLs, account credentials or page-data scraping.
"""
from html.parser import HTMLParser
from http.client import HTTPSConnection, HTTPException
import json
import re
from urllib.parse import urlsplit, urlencode

DIRECT = re.compile(r"/(?:intl-[a-zA-Z0-9_-]+/)?(?:embed/)?(track|album|playlist|artist)/([A-Za-z0-9]{22})/?")
SHORT = re.compile(r"/[A-Za-z0-9_-]{3,72}/?")
EXAMPLES = ("https://open.spotify.com/track/0Lr4kGOYn9l83EjuK6cZFQ",
            "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M")


def canonical(value):
    text = str(value).strip()
    if not text or len(text) > 2048 or any(ord(c) < 33 or c == "\\" for c in text):
        raise ValueError("Вставьте ссылку на музыку из Spotify.")
    if text.startswith("spotify:"):
        text = "https://open.spotify.com/" + text[8:].replace(":", "/")
    parts = urlsplit(text)
    if parts.scheme == "https" and parts.netloc.lower() == "open.spotify.com":
        direct = DIRECT.fullmatch(parts.path)
        if direct:
            kind, identifier = direct.groups()
            return dict(kind=kind, id=identifier, url="https://open.spotify.com/" + kind + "/" + identifier)
    if parts.scheme == "https" and parts.netloc.lower() == "spotify.link" and SHORT.fullmatch(parts.path):
        return dict(kind="short", id="", url="https://spotify.link" + parts.path)
    raise ValueError("Нужна ссылка Spotify на трек, плейлист, исполнителя или альбом.")


class Frame(HTMLParser):
    def __init__(self):
        super().__init__()
        self.link = None

    def handle_starttag(self, name, attrs):
        if name != "iframe" or self.link:
            return
        src = dict(attrs).get("src") or ""
        if not src.startswith("https://open.spotify.com/embed/"):
            return
        try:
            self.link = canonical(src)
        except ValueError:
            pass


def metadata(value):
    direct = canonical(value)
    client = HTTPSConnection("open.spotify.com", timeout=10)
    try:
        # Only Spotify's public oEmbed API is contacted, even for short links.
        # Never follow account redirects or execute the returned HTML.
        client.request("GET", "/oembed?" + urlencode({"url": direct["url"]}),
                       headers={"User-Agent": "JIRSQUADPlayer/2.4", "Accept": "application/json"})
        response = client.getresponse()
        if response.status == 429:
            raise ValueError("Spotify временно ограничил запросы. Повторите позже.")
        if response.status != 200:
            raise ValueError("Открытая карточка недоступна. Проверьте ссылку или войдите для доступа к своему плейлисту.")
        raw = response.read(40001)
        if len(raw) > 40000:
            raise ValueError("Spotify вернул слишком большую карточку.")
        data = json.loads(raw)
    except (OSError, HTTPException, json.JSONDecodeError):
        raise ValueError("Spotify не отвечает. Проверьте сеть или повторите позже.") from None
    finally:
        client.close()
    if not isinstance(data, dict):
        raise ValueError("Не удалось прочитать карточку Spotify.")
    frame = Frame()
    frame.feed(str(data.get("html") or ""))
    link = frame.link
    if not link or (direct["kind"] != "short" and link != direct):
        raise ValueError("Карточка не соответствует ссылке. Вставьте полную ссылку open.spotify.com.")
    title = " ".join(str(data.get("title") or "").split())[:220]
    cover = str(data.get("thumbnail_url") or "")
    if not re.fullmatch(r"https://(?:i\.scdn\.co|image-cdn-ak\.spotifycdn\.com|image-cdn-fa\.spotifycdn\.com)/[a-zA-Z0-9_/.-]{1,400}", cover):
        cover = ""
    return dict(**link, title=title or "Spotify", cover=cover)
