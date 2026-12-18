"""Exercise the desktop login against an isolated callback and a fake Spotify."""
from http.server import HTTPServer
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit, urlencode
from urllib.request import build_opener, ProxyHandler

urlopen = build_opener(ProxyHandler({})).open

import desktop


class LoginTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.enterContext(patch.object(desktop, "PREFS", Path(directory.name)))
        self.enterContext(patch.object(desktop, "HTTPServer",
                                       lambda addr, cls: HTTPServer((addr[0], 0), cls)))
        self.cid = "a"*32
        self.client = desktop.Spotify()
        self.exchange = self.enterContext(patch.object(desktop.Spotify, "_exchange"))
        self.exchange.return_value = dict(client_id=self.cid, access_token="test-access",
                                          refresh_token="test-refresh", expires=0)

    def visit(self, url):
        params = parse_qs(urlsplit(url).query)
        self.assertEqual(params["code_challenge_method"], ["S256"])
        self.assertEqual(params["client_id"], [self.cid])
        self.assertNotIn("client_secret", params)
        self.redirect = params["redirect_uri"][0]
        self.assertEqual(urlsplit(self.redirect).hostname, "127.0.0.1")
        self.assertEqual(urlsplit(self.redirect).path, "/callback")
        def receive():
            with self.assertRaises(HTTPError) as err:
                urlopen(self.redirect+"?state=different&code=test", timeout=4)
            self.assertEqual(err.exception.code, 400)
            query = urlencode(dict(state=params["state"][0], **self.answer))
            with urlopen(self.redirect+"?"+query, timeout=4) as response:
                self.assertEqual(response.status, 200)
        from concurrent.futures import ThreadPoolExecutor
        pool = ThreadPoolExecutor(1)
        self.addCleanup(pool.shutdown)
        self.request = pool.submit(receive)
        self.request.add_done_callback(lambda f: self.client.cancel() if f.exception() else None)
        return True

    @patch.object(desktop.webbrowser, "open")
    def test_return_refresh_disconnect(self, browser):
        browser.side_effect = self.visit
        self.answer = {"code":"offline-code"}
        self.assertTrue(self.client.login(self.cid))
        self.request.result()
        args = self.exchange.call_args.args[0]
        self.assertEqual(args["redirect_uri"], self.redirect)
        self.assertEqual(args["code"], "offline-code")
        self.assertGreaterEqual(len(args["code_verifier"]), 43)
        self.assertNotIn(b"test-access", self.client.path.read_bytes())
        reopened = desktop.Spotify()
        self.assertTrue(reopened.connected())
        self.assertEqual(reopened.access(), "test-access")
        self.assertEqual(self.exchange.call_args.args[0]["grant_type"], "refresh_token")
        reopened.disconnect()
        self.assertFalse(desktop.Spotify().connected())

    @patch.object(desktop.webbrowser, "open")
    def test_denial(self, browser):
        browser.side_effect = self.visit
        self.answer = {"error":"access_denied"}
        with self.assertRaises(desktop.PlayerError):
            self.client.login(self.cid)
        self.request.result()
        self.exchange.assert_not_called()
        self.assertFalse(self.client.connected())
        self.assertIsNone(self.client.pending)


if __name__ == "__main__":
    unittest.main()
