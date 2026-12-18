"""Model Spotify replies without a real login; exercise actual loopback sockets."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch, Mock
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import build_opener, ProxyHandler

import desktop
try:
    import psutil
except ImportError:
    psutil = None


class TestProfile(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.enterContext(patch.object(desktop, "PREFS", Path(directory.name)))
        self.account = desktop.Spotify()
        self.cid = desktop.DEFAULT_SPOTIFY_CLIENT_ID


class SpotifyWebAPI(TestProfile):
    def setUp(self):
        super().setUp()
        self.conn = self.enterContext(patch.object(desktop, "HTTPSConnection")).return_value
        self.access = self.enterContext(patch.object(self.account, "access", return_value="offline-test"))

    def reply(self, status, data=b''):
        response = Mock(status=status)
        response.read.return_value = data
        return response

    def request(self, path="/v1/me", **extra):
        return self.account.api(dict(path=path, **extra))

    def test_check_does_not_read_profile(self):
        res = self.reply(200)
        self.conn.getresponse.return_value = res
        self.assertEqual(self.request(), dict(status=200))
        res.read.assert_not_called()
        self.conn.close.assert_called_once()

    def test_unauthorized_refresh_once(self):
        self.conn.getresponse.side_effect = [self.reply(401), self.reply(200, b'{"devices":[]}')]
        self.assertEqual(self.request("/v1/me/player/devices")["data"], {"devices":[]})
        self.assertEqual([c.kwargs["force"] for c in self.access.call_args_list], [False, True])
        self.assertEqual(self.conn.close.call_count, 2)

    def test_expired_login(self):
        self.access.side_effect = desktop.ReconnectRequired()
        self.assertEqual(self.request()["status"], 401)
        self.conn.request.assert_not_called()

    def test_denial_vs_premium(self):
        for note,reason in [(b"Check settings, the user may not be registered.","allowlist"),
                            (b"Premium required","premium"),(b"Insufficient client scope","scope")]:
            self.conn.getresponse.return_value = self.reply(403, note)
            self.assertEqual(self.request(), dict(status=403, reason=reason))

    def test_unavailable_or_rate_limited(self):
        self.conn.getresponse.side_effect = [TimeoutError(), self.reply(429)]
        self.assertEqual(self.request()["status"], 0)
        self.assertEqual(self.request()["status"], 429)
        self.assertEqual(self.conn.close.call_count, 2)

    def test_playback_command(self):
        self.conn.getresponse.return_value = self.reply(204)
        result = self.request("/v1/me/player/play?device_id=unit",method="PUT",
                              body='{"uris":["spotify:track:0123456789ABCDEFGHIJKL"]}')
        self.assertEqual(result["status"],204)
        self.assertEqual(self.conn.request.call_args.args,("PUT","/v1/me/player/play?device_id=unit"))

    def test_expected_routes_only(self):
        with self.assertRaises(desktop.PlayerError):
            self.request("/v1/me/library",method="DELETE")
        self.access.assert_not_called()


class Loopback(TestProfile):
    def sockets(self):
        if not psutil:
            return set()
        return {(s.laddr.ip,s.laddr.port) for s in psutil.Process().net_connections(kind="tcp")
                if s.status==psutil.CONN_LISTEN}

    def run_flow(self, outcome,occupied=False):
        before = self.sockets()
        issued = []
        snapshots = []
        real_server = desktop.HTTPServer
        def factory(address,handler):
            self.assertEqual(address[0],"127.0.0.1")
            if occupied and address[1]==8765:
                # The outer test owns this bound socket and makes the first bind fail.
                address = ("127.0.0.1",self.occupied_port)
            server=real_server(address,handler)
            issued.append(server)
            return server
        def browse(url):
            params=parse_qs(urlsplit(url).query)
            self.assertEqual(params["code_challenge_method"],["S256"])
            self.assertEqual(params["client_id"],[self.cid])
            self.assertNotIn("user-read-email",params["scope"][0].split())
            callback=params["redirect_uri"][0]
            target=urlsplit(callback)
            self.assertEqual(target.hostname,"127.0.0.1")
            self.assertEqual(target.path,"/callback")
            if occupied:self.assertNotEqual(target.port,self.occupied_port)
            sockets=self.sockets()-before
            if psutil:self.assertEqual(sockets,{("127.0.0.1",target.port)})
            snapshots.append(sockets)
            if outcome=="open_failed":return False
            if outcome=="cancel":self.account.cancel()
            if outcome in ["success","denied","scope"]:
                args=dict(state=params["state"][0])
                if outcome=="success":args["code"]="test"
                else:args["error"]="access_denied" if outcome=="denied" else "invalid_scope"
                def callback_request():
                    with build_opener(ProxyHandler({})).open(callback+"?"+urlencode(args),timeout=3) as reply:
                        self.assertEqual(reply.status,200)
                self.future=pool.submit(callback_request)
            return True
        with ThreadPoolExecutor(max_workers=1) as pool, patch.object(desktop,"HTTPServer",factory), \
                patch.object(desktop.webbrowser,"open",side_effect=browse), \
                patch.object(desktop,"LOGIN_SECONDS",.25 if outcome=="timeout" else 3), \
                patch.object(self.account,"_exchange",return_value={"client_id":self.cid,"access_token":"unit"}):
            if outcome=="success":self.assertTrue(self.account.login(self.cid))
            else:
                message={"timeout":"истекло","denied":"отменён","scope":"разрешения",
                         "cancel":"отменён","open_failed":"браузер"}[outcome]
                with self.assertRaisesRegex(desktop.PlayerError,message):
                    self.account.login(self.cid)
            if hasattr(self,"future"):self.future.result()
        self.assertTrue(snapshots)
        self.assertEqual(issued[0].fileno(),-1)
        self.assertIsNone(self.account.pending)
        self.assertEqual(self.sockets(),before)
        if psutil:print("Loopback",outcome,"occupied" if occupied else "",len(before),sorted(snapshots[0]),len(self.sockets()))

    def test_return(self):self.run_flow("success")
    def test_denied(self):self.run_flow("denied")
    def test_invalid_scope(self):self.run_flow("scope")
    def test_cancel(self):self.run_flow("cancel")
    def test_timeout(self):self.run_flow("timeout")
    def test_browser_unavailable(self):self.run_flow("open_failed")

    def test_busy_port(self):
        with desktop.HTTPServer(("127.0.0.1",0),desktop.Callback) as occupied:
            self.occupied_port=occupied.server_port
            self.run_flow("success",occupied=True)
