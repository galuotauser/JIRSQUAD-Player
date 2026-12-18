"""Public metadata only. Fixtures never need a login, cookies or real accounts."""
import unittest
from public_music import parse_page, parse_yandex_track, source


class PublicMusicTests(unittest.TestCase):
    def test_yandex_track_metadata(self):
        page = """<meta property="og:url" content="http://music.yandex.ru/track/71263">
        <meta property="og:title" content="Gimme Shelter">
        <meta property="og:description" content="The Rolling Stones • Трек • 1971">
        <meta name="description" content="Длительность дорожки 04:31, год выхода 1971.">"""
        self.assertEqual(parse_yandex_track(page, "71263"),
                         dict(title="Gimme Shelter", artist="The Rolling Stones", duration=271))
        with self.assertRaises(ValueError):
            parse_yandex_track(page, "123")

    def test_yandex_visible(self):
        page = """<meta property="og:title" content="Мой плейлист">
        <div class="TrackMeta_title__d"><a>Тень</a></div>
        <div class="TrackMeta_artists__d"><a>Лес</a>, <a>Море</a></div>"""
        result = parse_page(page, "yandex")
        self.assertEqual(result["name"], "Мой плейлист")
        self.assertEqual(result["tracks"][0]["title"], "Тень")
        self.assertIn("Лес", result["tracks"][0]["artist"])

    def test_vk_visible(self):
        page = """<div class="audio_row__performers"><a>Север</a></div>
        <span class="audio_row__title_inner">Берег</span>
        <div class="audio_row__performers">Дом</div>
        <span class="audio_row__title_inner">Крыша</span>"""
        self.assertEqual(parse_page(page, "vk")["tracks"], [
            {"title":"Берег", "artist":"Север"}, {"title":"Крыша", "artist":"Дом"}])

    def test_structured_music(self):
        page = """<script type="application/ld+json">
          {"@type":"MusicPlaylist","name":"В пути","numTracks":3,
           "track":[{"@type":"MusicRecording","name":"След","byArtist":[{"name":"Ночь"}]}]}
        </script>"""
        result = parse_page(page, "yandex")
        self.assertEqual(result["name"], "В пути")
        self.assertEqual(result["tracks"], [{"title":"След","artist":"Ночь"}])
        self.assertTrue(result["partial"])

    def test_spotify_public(self):
        page = """<script id="__NEXT_DATA__" type="application/json">
        {"props":{"pageProps":{"state":{"data":{"entity":{"name":"Mix",
        "trackList":[{"title":"Titel","subtitle":"Band","uri":"spotify:track:1234567890123456789012",
                      "audioPreview":{"url":"not-used"}}]}}}}}}</script>"""
        result = parse_page(page, "spotify")
        self.assertEqual(result["tracks"], [
            {"title":"Titel", "artist":"Band", "uri":"spotify:track:1234567890123456789012"}])

    def test_private_or_not_supported(self):
        for url in ["http://vk.com/music/", "https://example.com/", "https://music.yandex.ru.example.org/"]:
            with self.assertRaises(ValueError):
                source(url)
        with self.assertRaises(ValueError):
            parse_page("<div>Войдите</div>", "vk")
