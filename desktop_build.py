"""Build the native view with Windows' .NET Framework compiler; no global installs."""
from pathlib import Path
from urllib.request import urlopen
import hashlib
import io
import os
import subprocess
import zipfile

ROOT = Path(__file__).resolve().parent
VERSION = "1.0.3856.49"
BIN = ROOT / "build" / ("webview2-" + VERSION)
COMPILER = Path(os.environ.get("WINDIR", "C:/Windows")) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
SDK = {
    "lib/net462/Microsoft.Web.WebView2.Core.dll": "Microsoft.Web.WebView2.Core.dll",
    "lib/net462/Microsoft.Web.WebView2.WinForms.dll": "Microsoft.Web.WebView2.WinForms.dll",
    "runtimes/win-x64/native/WebView2Loader.dll": "WebView2Loader.dll",
    "LICENSE.txt": "WebView2.LICENSE.txt",
    "NOTICE.txt": "WebView2.NOTICE.txt",
}
HLS = {
    "dist/hls.min.js": ("hls.min.js", "e5753b10fc65eae35f21883e684d22c43ce66de968d35166792585b9b8a3f1a2"),
    "LICENSE": ("hls.LICENSE.txt", "ca8773cf798c7ed997d4dd7c8e23c348699f8d5b7462636694cc14de6cda12db"),
}
BUNDLE = [*SDK.values(), "hls.min.js", "hls.LICENSE.txt", "MACLOURIER.Host.exe"]
ASSETS = ["horizon.jpg", *(f"print-{i}.jpg" for i in range(1,11)), "palette.js", "local-playback.js", "app-icon.ico", "window-icon.ico", "app-icon.svg", "app-icon.png", "tabler.LICENSE.txt", "cinema.css", "cinema.js", "atlas.css", "atlas.js", "local-media.js", "provider-links.js", "music-index.js", "index.html", "style.css", "wave.js", "app.js", "integrations.js", "smoke.js",
          "studio.js", "studio.css", "lyrics.js", "lyrics.css", "riff/exports.js", "riff/english.js", "library.js", "effects.js", "spotify_hub.js", "record_finder.js",
          "signal.css", "stage.css", "signal.webp", "signal.js"]
ASSETS.extend(["focus.js", "focus.css", "folio.css", "score.css", "score.js", *(f"waves/{name}.png" for name in ("amber","gold","jade","blue","violet","rose","silver")),
               "fonts/Onest.ttf", "fonts/Onest-OFL.txt",
               "fonts/LibertinusSerif-Regular.ttf", "fonts/LibertinusSerif-Bold.ttf", "fonts/LibertinusSerif-OFL.txt",
               "brands/SOURCES.txt", "brands/SIMPLE-ICONS-LICENSE.md", "brands/deezer.png",
               *(f"brands/{brand}.svg" for brand in ("spotify", "soundcloud", "applemusic", "audius", "youtube",
                                                    "youtubemusic", "yandexmusic", "vk"))])
# 4.2 ships only the active fonts. Legacy family files remain in the checkout.
ASSETS.extend(["fonts/Unbounded.ttf", "fonts/Unbounded-OFL.txt"])
ASSETS.extend(["personal.css", "listening.js", "workshop.js", "twilight-lake.png"])


def download(url, digest):
    with urlopen(url, timeout=30) as response:
        payload = response.read()
    if hashlib.sha256(payload).hexdigest() != digest:
        raise ValueError("Unexpected checksum for " + url)
    return payload


def build():
    BIN.mkdir(parents=True, exist_ok=True)
    if not all((BIN / name).is_file() for name in SDK.values()):
        url = f"https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/{VERSION}/microsoft.web.webview2.{VERSION}.nupkg"
        data = download(url, "bc0f76eb911b569838dc4aa8f8d325269b966bedb592863d26211aef3a099f1a")
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            for path, dest in SDK.items():
                (BIN / dest).write_bytes(archive.read(path))
    for url, (dest, digest) in HLS.items():
        path = BIN / dest
        if not path.exists() or hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            path.write_bytes(download("https://cdn.jsdelivr.net/npm/hls.js@1.5.13/" + url, digest))
    output = BIN / "MACLOURIER.Host.exe"
    src = ROOT / "DesktopHost.cs"
    reader = ROOT / "PlaylistView.cs"
    if not output.is_file() or output.stat().st_mtime < max(src.stat().st_mtime, reader.stat().st_mtime, (ROOT / "window-icon.ico").stat().st_mtime):
        result = subprocess.run([
            str(COMPILER), "/nologo", "/target:winexe", "/platform:x64", "/codepage:65001",
            "/win32icon:" + str(ROOT / "window-icon.ico"), "/out:" + str(output),
            "/r:" + str(BIN / "Microsoft.Web.WebView2.Core.dll"),
            "/r:" + str(BIN / "Microsoft.Web.WebView2.WinForms.dll"),
            "/r:System.Net.Http.dll", "/r:System.Web.Extensions.dll",
            "/r:System.Drawing.dll", "/r:System.Windows.Forms.dll", str(src), str(reader)
        ], capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW)
        if result.returncode:
            raise RuntimeError(result.stdout.decode(errors="replace") + result.stderr.decode(errors="replace"))
    return output


if __name__ == "__main__":
    print(build())
