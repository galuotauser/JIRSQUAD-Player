"""Private, multiplexed transport for the bundled Riff worker."""
import json
import os
from concurrent.futures import Future
from pathlib import Path
import shutil
import subprocess
import sys
import threading
import uuid

BASE = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
DATA = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "JIRSQUADPlayer" / "riff"


class Worker:
    def __init__(self, data=DATA):
        self.data = data
        self.lock = threading.Lock()
        self.pending = {}
        self.proc = None
        self.closed = False

    def _start(self):
        folder = BASE / "riff"
        bundled = (folder / "node.exe").is_file()
        node = folder / "node.exe" if bundled else shutil.which("node")
        if not node:
            raise RuntimeError("Node.js unavailable")
        tools = folder if bundled else BASE / "build" / "riff-tools"
        env = dict(os.environ, RIFF_DATA_DIR=str(self.data), JIRSQUAD_TOOLS=str(tools))
        env.pop("NODE_OPTIONS", None)
        proc = subprocess.Popen([node, "--use-system-ca", folder / "worker.js"],
            cwd=folder, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, text=True, encoding="utf-8",
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.proc = proc
        threading.Thread(target=self._read, args=(proc,), daemon=True).start()

    def _read(self, proc):
        try:
            with proc.stdout:
                for line in proc.stdout:
                    try:
                        response = json.loads(line)
                    except ValueError:
                        continue
                    if not isinstance(response, dict):
                        continue
                    with self.lock:
                        item = self.pending.pop(response.get("id"), None)
                    if item:
                        future = item[1]
                        if response.get("error"):
                            future.set_exception(RuntimeError(response["error"]))
                        else:
                            future.set_result(response.get("result"))
        finally:
            with self.lock:
                for uid, (owner, future) in list(self.pending.items()):
                    if owner is proc:
                        del self.pending[uid]
                        future.set_exception(RuntimeError("Riff stopped"))

    def call(self, op, args):
        timeout = {"import": 115, "lyrics": 45, "resolve": 40, "translate": 60}[op]
        uid, future = uuid.uuid4().hex, Future()
        message = json.dumps(dict(id=uid, op=op, args=args), ensure_ascii=False)
        try:
            with self.lock:
                if self.closed:
                    raise RuntimeError("Riff closed")
                if not self.proc or self.proc.poll() is not None:
                    self._start()
                self.pending[uid] = (self.proc, future)
                self.proc.stdin.write(message + "\n")
                self.proc.stdin.flush()
            return future.result(timeout)
        finally:
            with self.lock:
                self.pending.pop(uid, None)

    def close(self):
        with self.lock:
            self.closed = True
            proc = self.proc
        if proc:
            try:
                proc.stdin.close()
                proc.wait(2)
            except (OSError, subprocess.TimeoutExpired):
                proc.kill()
                proc.wait()


def self_check():
    import tempfile
    with tempfile.TemporaryDirectory() as folder:
        worker = Worker(Path(folder))
        try:
            target = worker.data / "tracks" / "tt_test.mp3"
            target.parent.mkdir()
            target.write_bytes(bytes(16384))
            result = worker.call("resolve", dict(id="tt_test", origin="tiktok", title="Test", artist="Offline"))
            return 0 if result and result["file"] and Path(result["file"]) == target else 1
        finally:
            worker.close()
