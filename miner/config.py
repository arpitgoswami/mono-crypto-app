"""Persistent settings for Crypto Miner."""

from __future__ import annotations

import json
import os
import sys
from dataclasses import asdict, dataclass
from pathlib import Path

APP_NAME = "CryptoMiner"
DEFAULT_POOL = "moneroocean"


def data_dir() -> Path:
    """Per-user folder where the config and XMRig live."""
    if sys.platform == "win32":
        base = os.environ.get("APPDATA") or str(Path.home() / "AppData" / "Roaming")
    elif sys.platform == "darwin":
        base = str(Path.home() / "Library" / "Application Support")
    else:
        base = os.environ.get("XDG_CONFIG_HOME") or str(Path.home() / ".config")
    path = Path(base) / APP_NAME
    path.mkdir(parents=True, exist_ok=True)
    return path


def config_path() -> Path:
    return data_dir() / "config.json"


def default_threads() -> int:
    """Half of the logical CPUs, so the desktop stays usable while mining."""
    return max(1, (os.cpu_count() or 4) // 2)


def default_worker_name() -> str:
    host = os.environ.get("COMPUTERNAME") or "rig"
    cleaned = "".join(c if c.isalnum() or c in "-_" else "-" for c in host.lower())
    return cleaned.strip("-") or "rig"


@dataclass
class Settings:
    wallet: str = ""
    pool_id: str = DEFAULT_POOL
    custom_pool: str = ""
    custom_tls: bool = False
    worker: str = ""
    threads: int = 0
    autostart: bool = False

    def normalized(self) -> "Settings":
        """Clamp values so a hand-edited config can never break the miner."""
        worker = "".join(
            c if c.isalnum() or c in "-_." else "-" for c in (self.worker or "")
        ).strip("-")
        cpu = max(1, os.cpu_count() or 1)
        threads = int(self.threads or 0)
        return Settings(
            wallet=(self.wallet or "").strip(),
            pool_id=self.pool_id or DEFAULT_POOL,
            custom_pool=(self.custom_pool or "").strip(),
            custom_tls=bool(self.custom_tls),
            worker=worker or default_worker_name(),
            threads=min(max(threads, 1), cpu) if threads else default_threads(),
            autostart=bool(self.autostart),
        )


def load_settings() -> Settings:
    path = config_path()
    if not path.is_file():
        return Settings().normalized()
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return Settings().normalized()
    if not isinstance(raw, dict):
        return Settings().normalized()
    known = {f for f in Settings.__dataclass_fields__}
    return Settings(**{k: v for k, v in raw.items() if k in known}).normalized()


def save_settings(settings: Settings) -> Path:
    path = config_path()
    path.write_text(
        json.dumps(asdict(settings.normalized()), indent=2) + "\n", encoding="utf-8"
    )
    return path
