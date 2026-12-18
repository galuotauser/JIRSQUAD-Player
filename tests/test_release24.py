"""Provider boundary and public playback contracts; no user credentials."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import audio_catalog
import desktop
import spotify_links


class SpotifyCardTests(unittest.TestCase):
    def setUp(self):
        self.conn = self.enterContext(patch.object(spotify_links, "HTTPSConnection")).return_value
        self.response = self.conn.getresponse.return_value
        self.response.status = 200
        self.link, self.playlist = spotify_links.EXAMPLES

    def card(self, href=None):
        data = {"html": '<iframe src="'+(href or self.link.replace("track/", "embed/track/"))+'?si=discard"></iframe>',
                "thumbnail_url": "https://i.scdn.co/image/audio24", "title": "   Track   Name "}
        self.response.read.return_value = json.dumps(data).encode()

    def test_canonical(self):
        self.card()
        card = spotify_links.metadata(self.link+"?si=removed#skip")
        self.assertEqual(card["url"], self.link)
        self.assertEqual(card["title"], "Track Name")
        self.assertEqual(card["kind"], "track")
        self.assertNotIn("html", card)
        request = urlsplit(self.conn.request.call_args.args[1])
        self.assertEqual(request.path, "/oembed")
        self.assertEqual(parse_qs(request.query), {"url":[self.link]})
        self.assertEqual(spotify_links.canonical("spotify:track:"+card["id"])["url"], self.link)
        self.assertEqual(spotify_links.canonical(self.link.replace("/track/", "/intl-ru/track/"))["url"], self.link)

    def test_contract(self):
        for value in [self.link.replace("open.spotify.com","open.spotify.com.evil.example"),
                      self.link.replace("https:", "http:"), self.link+"/extra", "spotify:track:x",
                      "https://example.com", self.link.replace("track/", "episode/")]:
            with self.assertRaises(ValueError):
                spotify_links.metadata(value)
        self.conn.request.assert_not_called()

    def test_short_link_only_contacts_oembed(self):
        self.card()
        self.assertEqual(spotify_links.metadata("https://spotify.link/Example123")["url"], self.link)
        spotify_links.HTTPSConnection.assert_called_once_with("open.spotify.com", timeout=10)

    def test_unrelated_frame(self):
        self.card(self.playlist.replace("playlist/", "embed/playlist/"))
        with self.assertRaises(ValueError):
            spotify_links.metadata(self.link)

    def test_rate_limit(self):
        self.response.status = 429
        with self.assertRaisesRegex(ValueError, "ограничил"):
            spotify_links.metadata(self.link)

    def test_liked_tracks_are_read_only(self):
        self.assertIn("user-library-read", desktop.SPOTIFY_SCOPES.split())
        with tempfile.TemporaryDirectory() as folder, patch.object(desktop,"HTTPSConnection") as htt:
            account = desktop.Spotify(Path(folder))
            res = htt.return_value.getresponse.return_value
            res.status = 200
            res.read.return_value = b'{"items":[]}'
            with patch.object(account,"access",return_value="test"):
                self.assertEqual(account.api({"path":"/v1/me/tracks?limit=50"})["data"],{"items":[]})
                with self.assertRaises(desktop.PlayerError):
                    account.api({"path":"/v1/me/tracks", "method":"PUT"})


class AudiusTests(unittest.TestCase):
    def setUp(self):
        self.item = dict(id="QxamW", title="Track", user={"name":"Artist"}, duration=362,
                         is_streamable=True, is_stream_gated=False, is_unlisted=False,
                         access={"stream":True}, permalink="/artist/music")

    def test_stream_not_download(self):
        track = audio_catalog.public_track(self.item)
        self.assertEqual(track["duration"], 362)
        self.assertEqual(track["external"]["audius"], "https://audius.co/artist/music")
        self.assertEqual(track["preview"],"https://api.audius.co/v1/tracks/QxamW/stream?app_name=JIRSQUADPlayer")

    def test_unavailable_never_offered(self):
        for overrides in [dict(is_streamable=False),dict(is_stream_gated=True),dict(is_unlisted=True),
                          dict(stream_conditions={"price":1}),dict(access={"stream":False}),dict(access=None),
                          dict(is_hidden=True),dict(is_delete=True),dict(duration=0),dict(id="/other/"),
                          dict(permalink="//other.example/track")]:
            self.assertIsNone(audio_catalog.public_track({**self.item,**overrides}))

    def test_only_user_text(self):
        with patch.object(audio_catalog,"HTTPSConnection") as htt:
            for query in [spotify_links.EXAMPLES[0], "spotify:track:fake", "https://example.com", " "]:
                with self.assertRaises(ValueError):
                    audio_catalog.search(query)
            htt.assert_not_called()
            res = htt.return_value.getresponse.return_value
            res.status = 200
            res.read.return_value = json.dumps({"data":[self.item,{**self.item, "is_stream_gated":True}]}).encode()
            self.assertEqual(len(audio_catalog.search("Artist Track")), 1)
            htt.assert_called_once_with("api.audius.co",timeout=9)

    def test_network_failure(self):
        with patch.object(audio_catalog,"HTTPSConnection") as htt:
            htt.return_value.getresponse.side_effect = TimeoutError()
            with self.assertRaisesRegex(ValueError,"не отвечает"):
                audio_catalog.search("Artist")
            htt.return_value.close.assert_called_once()
