import io
import json
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlparse
import lyrics_catalog as catalog


class LyricsTests(unittest.TestCase):
    song = dict(trackName="Полёт", artistName="Север", duration=210, plainLyrics="Песня")

    def test_prefers_synchronized_within_duration_window(self):
        rows = [self.song, dict(self.song, syncedLyrics="[00:02]Песня",duration=213)]
        self.assertEqual(catalog.best_match(rows, "Полет", "Север", 210, "")["synced"], "[00:02]Песня")

    def test_skips_other_recordings(self):
        for changes in (dict(artistName="Северный"), dict(trackName="Полёт (live)"),dict(duration=170)):
            self.assertIsNone(catalog.best_match([dict(self.song,**changes)], "Полёт","Север",210,""))

    @patch("lyrics_catalog.urlopen")
    def test_soundcloud(self, http):
        http.return_value = io.BytesIO(json.dumps([dict(self.song, syncedLyrics="[00:02]Песня")]).encode())
        match = catalog.lookup(dict(title="Север — Полёт (feat. Юг)",artist="label",source="soundcloud",duration=210))
        self.assertTrue(match["synced"])
        self.assertEqual(parse_qs(urlparse(http.call_args.args[0].full_url).query),
                         {"artist_name":["Север"],"track_name":["Полёт"]})

    def test_instrumental(self):
        row = dict(self.song, plainLyrics=None, instrumental=True)
        self.assertTrue(catalog.best_match([row],"Полёт","Север",210,"")["instrumental"])
