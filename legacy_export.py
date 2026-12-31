"""One-shot loopback for explicit migration from the old browser version. Never imported during normal app startup."""
import os
import secrets
import shutil
import subprocess
import sys
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

BASE = Path(getattr(sys, "_MEIPASS", None) or Path(__file__).resolve().parent)
HOST = "127.0.0.1"

BROWSER_CANDIDATES = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
]
def find_browser():
    cands = list(BROWSER_CANDIDATES)
    la = os.environ.get("LOCALAPPDATA", "")
    if la:
        cands += [os.path.join(la, r"Google\Chrome\Application\chrome.exe"),
                  os.path.join(la, r"Microsoft\Edge\Application\msedge.exe")]
    for name in ("chrome", "msedge"):
        p = shutil.which(name)
        if p:
            cands.append(p)
    for p in cands:
        if p and os.path.exists(p):
            return p
    return None
def _profile_dir():
    if getattr(sys, "frozen", False):
        root = Path(os.environ.get("LOCALAPPDATA") or str(Path.home()))
        prof = root / "JIRSQUADPlayer" / "profile"
    else:
        prof = BASE / ".nw-profile"
    prof.mkdir(parents=True, exist_ok=True)
    return prof
def open_app_window(url):
    exe = find_browser()
    if not exe:
        return False
    profile = _profile_dir()
    args = [exe, "--app=" + url, "--window-size=1320,900", "--user-data-dir=" + str(profile), "--no-first-run", "--disable-features=Translate"]
    try:
        subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return True
    except OSError:
        return False


def export_previous_library():
    """Opt-in, single-page export from the previous Chrome/Edge origin."""
    route = "/export/" + secrets.token_urlsafe(24)
    html = """<!doctype html><meta charset="utf-8"><title>MACLOURIER | МАКЛЮРЬЕР</title>
    <style>body{font:18px system-ui;background:#0d0e12;color:white;margin:10vw}
    button{padding:14px 18px;font:inherit;border:0;border-radius:20px;cursor:pointer;background:#d4fc73}</style>
    <h1>Перенос медиатеки</h1><p>Лайки, история и плейлисты из прежней версии. Без данных входа и аудиофайлов.</p>
    <button>Сохранить JSON</button><p id="result"></p>
    <script>
    document.querySelector("button").onclick=function(){
      const data={format:"maclourier-library-1"};
      for (const key of ["liked","history","playlists"]) data[key]=JSON.parse(localStorage.getItem("nw_"+key)||"[]");
      if(!data.liked.length&&!data.history.length&&!data.playlists.length){
        document.querySelector("#result").textContent="В этом профиле нет записей. Убедитесь, что выбрали ту же версию плеера.";return;
      }
      const a=document.createElement("a");
      a.href=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:"application/json"}));
      a.download="maclourier-library.json"; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),5000);
      document.querySelector("#result").textContent="В новом плеере: Настройки → Моя медиатека → Загрузить JSON.";
    };
    </script>""".encode()

    class Export(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def setup(self):
            super().setup()
            self.connection.settimeout(3)

        def do_GET(self):
            if self.path != route or self.headers.get("Host") != "127.0.0.1:8765":
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type","text/html; charset=utf-8")
            self.send_header("Cache-Control","no-store")
            self.send_header("Content-Length",str(len(html)))
            self.end_headers()
            self.wfile.write(html)
            self.server.exported = True

    with HTTPServer((HOST,8765),Export) as server:
        server.timeout = 1
        server.exported = False
        if not open_app_window("http://127.0.0.1:8765" + route):
            raise RuntimeError("Для переноса нужен браузер прежней версии (Chrome или Edge).")
        deadline = time.monotonic() + 60
        while not server.exported and time.monotonic() < deadline:
            server.handle_request()
