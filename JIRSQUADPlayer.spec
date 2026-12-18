# -*- mode: python ; coding: utf-8 -*-


import sys, shutil
from pathlib import Path
sys.path.insert(0, SPECPATH)
from desktop_build import ASSETS, BUNDLE, BIN, build

build()
assets = [(name, str(Path(name).parent)) for name in ASSETS] + [(str(BIN / name), ".") for name in BUNDLE]

assets.extend([("riff", "riff"), ("build/riff-tools/ffmpeg.exe", "riff"), (shutil.which("node"), "riff"),
               ("build/riff-tools/yt-dlp.exe", "riff")])
a = Analysis(
    ['server.py'],
    pathex=[],
    binaries=[],
    datas=assets,
    hiddenimports=[],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=['desktop_build'],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name='JIRSQUADPlayer',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=False,
    version='installer/version.txt',
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    icon=['app-icon.ico'],
)
