from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import tempfile
import unittest
from urllib.request import Request, urlopen

from full_audio import AudioServer
from riff_bridge import Worker


class RiffTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.server = AudioServer().__enter__()
        self.addCleanup(self.server.__exit__)
        self.server.worker = Worker(self.root)
        (self.root / "tracks").mkdir()

    def test_isolated_cache_and_concurrent_replies(self):
        def read(index):
            tid = f"tt_{index}"
            data = bytes([index]) * 20000
            file = self.root / "tracks" / (tid + ".mp3")
            file.write_bytes(data)
            result = self.server.worker.call("resolve", dict(
                title=tid, artist="Тест", origin="tiktok", id=tid))
            self.assertEqual(Path(result["file"]), file)
            media = self.server.register_riff(result)
            path = media["preview"].removeprefix("/api/full")
            self.assertRegex(path, r"^/[a-f0-9]{48}$")
            url = f"http://127.0.0.1:{self.server.server_port}{path}"
            with urlopen(Request(url, headers={"Range":"bytes=120-179"})) as response:
                self.assertEqual(response.status, 206)
                self.assertEqual(response.headers["Content-Range"], "bytes 120-179/20000")
                self.assertEqual(response.read(), data[120:180])
        with ThreadPoolExecutor(4) as pool:
            list(pool.map(read, range(1,5)))

    def test_reject_foreign_files_and_hosts(self):
        file = self.root / "other.mp3"
        file.write_bytes(b"private")
        self.assertIsNone(self.server.register_riff(dict(provider="tiktok", file=file)))
        for host in ["localhost", "googlevideo.com.example.org", "127.0.0.1"]:
            self.assertIsNone(self.server.register_riff(dict(provider="youtube",stream="https://"+host)))
        for url in ["https://localhost/", "https://music.yandex.ru.example.org/album/1",
                    "https://user@open.spotify.com/playlist/1", "file:///C:/test.mp3"]:
            with self.assertRaisesRegex(RuntimeError, "Unsupported playlist URL"):
                self.server.worker.call("import", dict(url=url))

