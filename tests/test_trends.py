import io
import json
import os
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

import public_music as music


class TrendTests(unittest.TestCase):
    def setUp(self):
        patcher = patch.dict(os.environ, MACLOURIER_SOUNDCLOUD_TOKEN="test-only")
        patcher.start()
        self.addCleanup(patcher.stop)
        patcher = patch.object(music, "_buzz_cache", None)
        patcher.start()
        self.addCleanup(patcher.stop)
        patcher = patch.object(music, "build_opener")
        self.open = patcher.start().return_value.open
        self.addCleanup(patcher.stop)
        self.track = dict(title="Track", user=dict(username="Artist"),
                          permalink_url="https://soundcloud.com/artist/track", sharing="public")
        self.data = dict(user=dict(permalink_url="https://soundcloud.com/buzzing-playlists"),
                         permalink_url="https://soundcloud.com/buzzing-playlists/sets/buzzing-hip-hop",
                         sharing="public", tracks=[self.track])
        self.open.side_effect = lambda *a, **k: io.BytesIO(json.dumps(self.data).encode())

    def test_no_access_no_request(self):
        os.environ["MACLOURIER_SOUNDCLOUD_TOKEN"] = ""
        self.assertEqual(music.soundcloud_trends()["status"], "unavailable")
        self.open.assert_not_called()

    def test_oauth_redirect_rejected(self):
        req = music.Request("https://api.soundcloud.com/playlists/test",
                            headers={"Authorization": "OAuth test-only"})
        with self.assertRaises(ValueError):
            music.PublicOnly().redirect_request(req, None, 302, "", {}, "https://open.spotify.com/")

    def test_cache_refresh_expiration(self):
        with patch.object(music.time, "monotonic", side_effect=[1, 2, 100000, 100001]):
            initial = music.soundcloud_trends()
            self.assertEqual(initial["status"], "ok")
            self.assertEqual(initial["tracks"][0]["artist"], "Artist")
            self.assertNotIn("test-only", str(initial))
            self.assertEqual(self.open.call_args.args[0].get_header("Authorization"), "OAuth test-only")
            self.assertTrue(music.soundcloud_trends()["cached"])
            self.assertFalse(music.soundcloud_trends()["cached"])
            self.data["tracks"] = []
            self.assertEqual(music.soundcloud_trends(True)["status"], "empty")
            self.assertEqual(self.open.call_count, 3)

    def test_unofficial_or_private_feed_denied(self):
        for change in (dict(user=dict(permalink_url="https://soundcloud.com/other")),
                       dict(permalink_url="https://soundcloud.com/buzzing-playlists/sets/other"),
                       dict(sharing="private")):
            with patch.dict(self.data, change):
                self.assertEqual(music.soundcloud_trends(True)["status"], "denied")

    def test_untrusted_or_private_tracks_discarded(self):
        self.data["tracks"] = [dict(self.track, sharing="private"),
                               dict(self.track, permalink_url="https://soundcloud.com.evil/a/b"),
                               dict(self.track, permalink_url="https://soundcloud.com/a/b?secret=x")]
        self.assertEqual(music.soundcloud_trends()["tracks"], [])

    def test_errors(self):
        for error, status in [(TimeoutError(), "network"), (HTTPError("", 403, "", {}, None), "denied"),
                              (HTTPError("", 503, "", {}, None), "network")]:
            self.open.side_effect = error
            self.assertEqual(music.soundcloud_trends(True)["status"], status)
