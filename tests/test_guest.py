import io
import json
import socket
import unittest
from unittest.mock import patch
from urllib.request import build_opener, ProxyHandler, Request
from urllib.error import HTTPError

import full_audio
from public_music import parse_page


class GuestTests(unittest.TestCase):
    def test_public_tracking(self):
        track = dict(uri="spotify:track:"+"x"*22, title="Лето", subtitle="Море", duration=123400,
                     audioPreview={"url":"skip"})
        page = '<script id="__NEXT_DATA__">'+json.dumps({"trackList":[track,track]})+'</script>'
        result = parse_page(page,"spotify")
        self.assertEqual(len(result["tracks"]),2)
        self.assertEqual(result["tracks"][0],dict(title="Лето",artist="Море",duration=123,uri=track["uri"]))

    def test_versions(self):
        def match(label, duration=220):
            return full_audio.match_score("Summer","The Band",221,dict(title=label,duration=duration))
        self.assertGreater(match("The Band - Summer (Official Audio)"),0)
        for label in ["Summer (Cover)", "Another Band - Summer", "The Band - Summer remix",
                      "The Band - Summer (live)", "The Band - Summer Karaoke"]:
            self.assertEqual(match(label),0)
        self.assertEqual(match("The Band - Summer",30),0)

    @patch("full_audio.resolve")
    @patch("full_audio.urlopen")
    def test_seek_cache_and_shutdown(self, fetch, resolve):
        resolve.return_value=dict(id="example",duration=180,url="https://test.invalid/file",ext="webm")
        client=build_opener(ProxyHandler({}))
        with full_audio.AudioServer() as server:
            self.assertEqual(server.server_address[0],"127.0.0.1")
            params=dict(artist="A",title="B",duration=180)
            data=server.find(params)
            self.assertEqual(server.find(params),data)
            self.assertEqual(resolve.call_count,1)
            address="http://127.0.0.1:"+str(server.server_port)
            with self.assertRaises(HTTPError) as err:
                client.open(address+"/index.html",timeout=2)
            self.assertEqual(err.exception.code,404)
            fetch.assert_not_called()
            res=io.BytesIO(b"0123456789")
            res.status=206
            res.headers={"Content-Range":"bytes 80-89/500"}
            fetch.return_value=res
            url=address+data["preview"].removeprefix("/api/full")
            with client.open(Request(url,headers={"Range":"bytes=80-89"}),timeout=2) as reply:
                self.assertEqual(reply.status,206)
                self.assertEqual(reply.headers["Content-Range"],"bytes 80-89/500")
                self.assertEqual(reply.read(),b"0123456789")
            self.assertEqual(fetch.call_args.args[0].get_header("Range"),"bytes=80-89")
        with socket.socket() as sock:
            sock.settimeout(.3)
            self.assertNotEqual(sock.connect_ex(server.server_address),0)
