"""Use the existing profile in place so upgrades keep WebView2 and offline media."""
import os
from pathlib import Path


def data_root(local):
    current = local / "MACLOURIER"
    previous = local / "JIRSQUADPlayer"
    return previous if previous.is_dir() and not current.is_dir() else current


DATA_ROOT = data_root(Path(os.getenv("LOCALAPPDATA") or Path.home()))
