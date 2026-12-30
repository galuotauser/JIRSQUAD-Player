import io
import socket
import ssl
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError

from check_sources import PROBES, probe


class NetworkTests(unittest.TestCase):
    def test_errors_without_private_details(self):
        for error, label in [(socket.gaierror(), "DNS"), (ssl.SSLError(), "TLS"),
                             (TimeoutError(), "Тайм-аут"), (ConnectionResetError(), "Ошибка соединения")]:
            with self.subTest(label=label), patch("check_sources.urlopen", side_effect=URLError(error)):
                row = probe(("SoundCloud", PROBES["SoundCloud"]))
                self.assertFalse(row["ok"])
                self.assertEqual(row["result"], label)
        with patch("check_sources.urlopen", side_effect=HTTPError("private", 403, "private", {}, None)):
            self.assertEqual(probe(("Audius", PROBES["Audius"]))["result"], "HTTP 403")

    def test_search_needs_results(self):
        for body, ok in [(b'{"data":[{}]}', True), (b'{"data":[]}', False), (b'html', False)]:
            response = io.BytesIO(body)
            response.status = 200
            with patch("check_sources.urlopen", return_value=response):
                self.assertEqual(probe(("Deezer", PROBES["Deezer"]))["ok"], ok)
