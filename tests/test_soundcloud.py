"""Only full, publicly playable recordings may enter the resolver."""
import json
import unittest
from unittest.mock import Mock, patch

import desktop
import server


class SoundCloudTests(unittest.TestCase):
    def setUp(self):
        self.stream = dict(url="https://example.invalid/audio", snipped=False, duration=147000)
        self.track = dict(kind="track", id=7, streamable=True, policy="MONETIZE",
                          duration=147000, full_duration=147000, media=dict(transcodings=[self.stream]))

    def test_allowed(self):
        self.assertEqual(server.normalize_sc_track(self.track)["duration_ms"], 147000)
        self.assertEqual(server.full_transcodings(dict(self.track, policy="ALLOW")), [self.stream])

    def test_restricted_tracks(self):
        for changed in [dict(streamable=False), dict(policy="SNIP"), dict(policy="BLOCK"),
                        dict(access="preview"), dict(duration=30000)]:
            with self.subTest(changed):
                self.assertIsNone(server.normalize_sc_track({**self.track, **changed}))

    def test_snippets_and_unknown_transcodings(self):
        for changed in [dict(snipped=True), dict(snipped=None), dict(duration=30000)]:
            with self.subTest(changed):
                mixed = [{**self.stream, **changed}, self.stream]
                self.assertEqual(server.full_transcodings(dict(self.track, media=dict(transcodings=mixed))),
                                 [self.stream])

    def test_recheck_at_play_time(self):
        with patch.object(server, "get_soundcloud_client_id", return_value="example"), \
             patch.object(server, "_fetch", return_value=(200, {}, b'{"policy":"SNIP"}')), \
             patch.object(server, "_resolve_transcoding") as resolve:
            with self.assertRaises(RuntimeError):
                server.soundcloud_stream_url(7)
            resolve.assert_not_called()

    def test_supported_fallbacks(self):
        def rendition(protocol, mime):
            return dict(self.stream, format=dict(protocol=protocol, mime_type=mime),
                        url="https://example.invalid/"+protocol+"/"+mime)
        mp3 = rendition("hls", "audio/mpeg")
        mp4 = rendition("hls", 'audio/mp4; codecs="mp4a.40.2"')
        direct = rendition("progressive", "audio/mpeg")
        track = dict(self.track, media=dict(transcodings=[mp3, mp4, direct]))
        with patch.object(server, "get_soundcloud_client_id", return_value="example"), \
             patch.object(server, "_fetch", return_value=(200, {}, json.dumps(track).encode())), \
             patch.object(server, "_resolve_transcoding", side_effect=[OSError(), None, mp3["url"]]) as resolve:
            self.assertEqual(server.soundcloud_stream_url(7), (mp3["url"], True, 147))
            self.assertEqual([call.args[0] for call in resolve.call_args_list], [direct["url"], mp4["url"], mp3["url"]])
            resolve.side_effect = [mp4["url"]]
            self.assertEqual(server.soundcloud_stream_url(7, hls_only=True), (mp4["url"], True, 147))

    def test_protected_renditions_not_requested(self):
        drm = dict(self.stream, format=dict(protocol="ctr-encrypted-hls", mime_type="audio/mp4"))
        track = dict(self.track, media=dict(transcodings=[drm]))
        bridge = desktop.Bridge(server, testing=True)
        bridge.test_sc_ids = {"7"}
        with patch.object(server, "get_soundcloud_client_id", return_value="example"), \
             patch.object(server, "_fetch", return_value=(200, {}, json.dumps(track).encode())), \
             patch.object(server, "_resolve_transcoding") as resolve:
            with self.assertRaisesRegex(desktop.PlayerError, "SoundCloud:"):
                bridge.invoke("sc.stream", {"track":"7"})
            resolve.assert_not_called()

    def test_protected_hls_is_not_forwarded(self):
        sc = Mock()
        sc.soundcloud_stream_url.return_value = ("https://example.invalid/list", True, 147)
        sc._fetch.return_value = (200, {}, b"#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES\n#EXTINF:147,\nsegment\n#EXT-X-ENDLIST")
        bridge = desktop.Bridge(sc, testing=True)
        bridge.test_sc_ids = {"7"}
        with self.assertRaisesRegex(desktop.PlayerError, "SoundCloud:"):
            bridge.invoke("sc.stream", {"track":"7"})
        sc.rewrite_hls_playlist.assert_not_called()

    def test_short_hls_blocked(self):
        sc = Mock()
        sc.soundcloud_stream_url.return_value = ("https://example.invalid/list", True, 147)
        sc._fetch.return_value = (200, {}, b"#EXTM3U\n#EXTINF:30,\nsegment\n#EXT-X-ENDLIST")
        bridge = desktop.Bridge(sc, testing=True)
        bridge.test_sc_ids = {"7"}
        with self.assertRaises(desktop.PlayerError):
            bridge.invoke("sc.stream", {"track":"7"})
        sc.rewrite_hls_playlist.assert_not_called()


class PlaylistTests(unittest.TestCase):
    @patch("server._fetch")
    def test_partial_objects_and_repeats(self, fetch):
        import json
        items = [dict(id=i, title=str(i), user=dict(username="artist")) if i<=5 else dict(id=i)
                 for i in range(1,38)] + [dict(id=11)]
        rest = [dict(id=i,title=str(i),user=dict(username="artist")) for i in range(37,5,-1)]
        fetch.return_value = (200,{},json.dumps(rest).encode())
        rows = server.playlist_tracks(items,"mock")
        self.assertEqual([x["id"] for x in rows], list(range(1,38))+[11])
        self.assertEqual(fetch.call_count,1)

    @patch("server._fetch")
    def test_multiple_batches(self, fetch):
        fetch.side_effect=[(200,{},b'[{"id":2,"title":"A"}]'),(200,{},b'[{"id":51,"title":"B"}]')]
        rows=server.playlist_tracks([dict(id=i) for i in range(1,52)],"mock")
        self.assertEqual([r["id"] for r in rows],[2,51])
        self.assertEqual(fetch.call_count,2)
