"""The desktop bridge only returns SFW wallpapers served by Wallhaven."""
import io
import json
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from desktop import PlayerError, wallpaper_search


class WallpaperTests(unittest.TestCase):
    def test_search_filters_and_response(self):
        item = dict(id="ab1234", purity="sfw", resolution="3840x2160",
                    path="https://w.wallhaven.cc/full/ab/wallhaven-ab1234.jpg",
                    thumbs={"large": "https://th.wallhaven.cc/lg/ab/ab1234.jpg"})
        bad_host = dict(item, path="https://example.org/image.jpg")
        response = dict(data=[item, bad_host, dict(item, purity="sketchy")],
                        meta={"last_page": 2})
        with patch("desktop.urlopen", return_value=io.BytesIO(json.dumps(response).encode())) as fetch:
            result = wallpaper_search(dict(query="sky & sea", purity="111", page=2,
                                           sort="date_added", size="3840x2160", ratio="16x9"))
        url = urlsplit(fetch.call_args.args[0].full_url)
        self.assertEqual(url.hostname, "wallhaven.cc")
        params = parse_qs(url.query)
        self.assertEqual(params["purity"], ["100"])
        self.assertEqual(params["q"], ["sky & sea"])
        self.assertEqual(params["atleast"], ["3840x2160"])
        self.assertEqual(params["ratios"], ["16x9"])
        self.assertEqual(params["sorting"], ["date_added"])
        self.assertEqual(params["page"], ["2"])
        self.assertEqual(result["pages"], 2)
        self.assertEqual([row["id"] for row in result["rows"]], ["ab1234"])

    def test_network_failure(self):
        with patch("desktop.urlopen", side_effect=TimeoutError()):
            with self.assertRaisesRegex(PlayerError, "Wallhaven"):
                wallpaper_search({})
