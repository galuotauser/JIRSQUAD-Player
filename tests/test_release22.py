"""Regression tests for the shipped IDs, pagination and public recording links."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import artist_catalog
import desktop
from public_music import parse_page


class AppDefaults(unittest.TestCase):
    def test_bundled_ids(self):
        self.assertRegex(desktop.DEFAULT_SPOTIFY_CLIENT_ID, r"^[0-9a-f]{32}$")
        self.assertRegex(desktop.DEFAULT_DISCORD_APP_ID, r"^[0-9]{17,20}$")
        cfg = desktop.Bridge(None, True).invoke("config", {})
        self.assertFalse(cfg.pop("connected"))
        self.assertEqual(cfg, desktop.default_app_ids())

    @patch.dict("os.environ", {"MACLOURIER_SPOTIFY_CLIENT_ID": "", "MACLOURIER_DISCORD_APP_ID": ""})
    def test_missing_blank_and_legacy_configs(self):
        with tempfile.TemporaryDirectory() as output:
            here = Path(output)
            cfg = here / "integrations.json"
            self.assertEqual(desktop.public_config(here), desktop.default_app_ids())
            for content in ("", "{}", "[]", "not-json", '{"spotifyClientId":"","discordApplicationId":""}',
                            '{"spotifyClientId":null,"discordApplicationId":"invalid"}'):
                cfg.write_text(content, encoding="utf-8")
                self.assertEqual(desktop.public_config(here), desktop.default_app_ids())
            manual = dict(spotifyClientId="f"*32, discordApplicationId="1"*18)
            cfg.write_text(json.dumps(manual), encoding="utf-8")
            self.assertEqual(desktop.public_config(here), manual)

    def test_public_track_paths(self):
        html = """<a href="/album/222/track/1?from=share"><span class="Meta_title__A">Трек</span></a>
                  <span class="Meta_artists__X">Группа</span>"""
        self.assertEqual(parse_page(html, "yandex")["tracks"][0]["path"], "/album/222/track/1")
        vk = """<div class="audio_row__performers">Зима</div>
          <a class="audio_row__title_inner" href="/audio-12_17">Снег</a>"""
        self.assertEqual(parse_page(vk, "vk")["tracks"][0]["path"], "/audio-12_17")


class ArtistCatalog(unittest.TestCase):
    @patch("artist_catalog.deezer")
    def test_release_pagination_and_order(self, api):
        api.side_effect = [
            {"data":[dict(id=123, name="Небо")]},
            {"data":[dict(id=i, title="Песня "+str(i),artist=dict(name="Небо", id=123)) for i in range(1,65)]},
            {"total":70, "data":[dict(id=i, title="Диск "+str(i)) for i in range(1,25)]},
            {"total":70, "data":[dict(id=i, title="Диск "+str(i)) for i in range(25,71)]},
        ]
        q=dict(provider="deezer",name="Небо")
        start=artist_catalog.artist_page(q)
        self.assertEqual(len(start["tracks"]),64)
        self.assertEqual(start["artistId"],"123")
        first=artist_catalog.artist_page(dict(q,stage="releases",artistId="123"))
        self.assertEqual(first["next"],24)
        second=artist_catalog.artist_page(dict(q,stage="releases",artistId="123",offset=first["next"]))
        self.assertIsNone(second["next"])
        self.assertEqual(len(second["releases"])+len(first["releases"]),70)
        self.assertEqual(api.call_args.kwargs["index"],24)

    @patch("artist_catalog.apple")
    def test_apple_album_lookup_not_repeated_search(self, api):
        api.side_effect=[
            [dict(artistName="Лето",artistId=44)],
            [dict(trackName="Море",trackId=22,artistId=44,artistName="Лето")],
            [dict(artistName="Лето",collectionId=45,collectionName="Альбом")],
            [dict(trackName="Луна",trackId=24,artistId=44,artistName="Лето")],
        ]
        q=dict(provider="apple",name="Лето")
        first=artist_catalog.artist_page(q)
        q["artistId"]=first["artistId"]
        albums=artist_catalog.artist_page(dict(q,stage="releases"))
        album=artist_catalog.artist_page(dict(q,stage="album",albumId=albums["releases"][0]["id"]))
        self.assertEqual(first["tracks"][0]["title"],"Море")
        self.assertEqual(album["tracks"][0]["title"],"Луна")
        self.assertEqual(api.call_args.kwargs["id"],"45")
        self.assertNotIn("offset",api.call_args.kwargs)
