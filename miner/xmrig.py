"""XMRig download, configuration, process control and live stats."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import sys
import threading
import urllib.request
import zipfile
from pathlib import Path
from typing import Callable, Optional

from .config import Settings, data_dir
from .pools import pool_from_settings

# Pinned so a compromised or half-published upstream release cannot slip in.
XMRIG_VERSION = "6.27.0"
XMRIG_URL = (
    "https://github.com/xmrig/xmrig/releases/download/"
    f"v{XMRIG_VERSION}/xmrig-{XMRIG_VERSION}-windows-x64.zip"
)
XMRIG_SHA256 = "9511d0a00da3e7474e81bd7fb12ad58a8c95853cbd51fdc198fd2a05b6b74f34"

# Read-only API on loopback; the GUI reads hashrate and shares from it.
API_PORT = 18080

SUPPORTED = sys.platform == "win32"


def install_dir() -> Path:
    path = data_dir() / "xmrig"
    path.mkdir(parents=True, exist_ok=True)
    return path


def exe_path() -> Path:
    return install_dir() / "xmrig.exe"


def is_installed() -> bool:
    return exe_path().is_file()


def install(progress: Optional[Callable[[int, int], None]] = None) -> Path:
    """Download the pinned XMRig build, verify it and unpack it next to the config."""
    if not SUPPORTED:
        raise RuntimeError(
            "Automatic XMRig setup is Windows-only. On other systems, install XMRig "
            "yourself and use the generated config.json."
        )
    target = install_dir()
    archive = target / "xmrig.zip"
    request = urllib.request.Request(XMRIG_URL, headers={"User-Agent": "CryptoMiner"})
    with urllib.request.urlopen(request, timeout=60) as response, open(archive, "wb") as fh:
        total = int(response.headers.get("Content-Length") or 0)
        done = 0
        while True:
            chunk = response.read(65536)
            if not chunk:
                break
            fh.write(chunk)
            done += len(chunk)
            if progress:
                progress(done, total)

    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    if digest != XMRIG_SHA256:
        archive.unlink(missing_ok=True)
        raise RuntimeError(
            "The downloaded XMRig archive does not match the expected SHA-256 "
            f"({digest}). Delete the xmrig folder and try again."
        )

    with zipfile.ZipFile(archive) as zf:
        for member in zf.infolist():
            if member.is_dir():
                continue
            name = Path(member.filename).name
            if not name:
                continue
            with zf.open(member) as src, open(target / name, "wb") as dst:
                shutil.copyfileobj(src, dst)
    archive.unlink(missing_ok=True)

    if not exe_path().is_file():
        raise RuntimeError("xmrig.exe was not found in the downloaded archive.")
    return exe_path()


def build_config(settings: Settings) -> dict:
    settings = settings.normalized()
    pool = pool_from_settings(settings)
    if pool is None:
        raise ValueError("No pool selected. Pick a preset or enter host:port.")

    login = settings.wallet
    if settings.worker:
        login = f"{login}.{settings.worker}"

    return {
        "api": {"id": None, "worker-id": settings.worker},
        "http": {
            "enabled": True,
            "host": "127.0.0.1",
            "port": API_PORT,
            "access-token": None,
            "restricted": True,
        },
        "autosave": False,
        "background": False,
        "colors": False,
        "title": False,
        "randomx": {
            "init": -1,
            "numa": True,
            "1gb-pages": False,
            "rdmsr": False,
            "wrmsr": False,
            "cache_qos": False,
        },
        "cpu": {
            "enabled": True,
            "huge-pages": True,
            "huge-pages-jit": False,
            "hw-aes": None,
            "priority": None,
            "memory-pool": False,
            "yield": True,
            "max-threads-hint": 100,
            "asm": True,
        },
        "opencl": {"enabled": False},
        "cuda": {"enabled": False},
        "log-file": None,
        "donate-level": 1,
        "pools": [
            {
                "algo": "rx/0",
                "coin": "monero",
                "url": pool.endpoint,
                "user": login,
                "pass": "x",
                "rig-id": None,
                "nicehash": False,
                "keepalive": True,
                "enabled": True,
                "tls": pool.tls,
                "tls-fingerprint": None,
                "daemon": False,
                "socks5": None,
                "self-select": None,
                "submit-to-origin": False,
            }
        ],
        "retries": 5,
        "retry-pause": 5,
        "print-time": 20,
        "health-print-time": 60,
        "dns": {"ttl": 30},
        "user-agent": None,
        "verbose": False,
        "watch": True,
        "pause-on-battery": False,
        "pause-on-active": False,
    }


def write_config(settings: Settings, path: Optional[Path] = None) -> Path:
    config_path = path or (install_dir() / "config.json")
    config_path.parent.mkdir(parents=True, exist_ok=True)
    config_path.write_text(
        json.dumps(build_config(settings), indent=2) + "\n", encoding="utf-8"
    )
    return config_path


def read_stats(timeout: float = 2.0) -> Optional[dict]:
    """Hashrate/shares from XMRig's loopback API, or None while it boots."""
    url = f"http://127.0.0.1:{API_PORT}/2/summary"
    try:
        with urllib.request.urlopen(url, timeout=timeout) as response:
            data = json.load(response)
    except Exception:
        return None

    hashrate = (data.get("hashrate") or {}).get("total") or []
    hashrate = list(hashrate) + [0.0, 0.0, 0.0]
    results = data.get("results") or {}
    connection = data.get("connection") or {}
    good = int(results.get("shares_good") or 0)
    total = int(results.get("shares_total") or 0)
    return {
        "hashrate_10s": float(hashrate[0]),
        "hashrate_60s": float(hashrate[1]),
        "hashrate_15m": float(hashrate[2]),
        "accepted": good,
        "rejected": max(0, total - good),
        "uptime": int(connection.get("uptime") or 0),
        "pool": str(connection.get("pool") or ""),
        "algo": str(data.get("algo") or ""),
        "version": str(data.get("version") or ""),
    }


class MinerProcess:
    """Thin wrapper around the xmrig.exe subprocess."""

    def __init__(self) -> None:
        self._proc: Optional[subprocess.Popen] = None
        self._reader: Optional[threading.Thread] = None

    @property
    def running(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    def start(
        self,
        config_path: Path,
        threads: int,
        on_line: Optional[Callable[[str], None]] = None,
    ) -> None:
        if self.running:
            return
        exe = exe_path()
        if not exe.is_file():
            raise FileNotFoundError("xmrig.exe is missing. Delete the xmrig folder and retry.")
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
        args = [str(exe), "-c", str(config_path), "-t", str(max(1, int(threads))), "--no-color"]
        self._proc = subprocess.Popen(
            args,
            cwd=str(exe.parent),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            creationflags=flags,
        )
        self._reader = threading.Thread(
            target=self._read_loop, args=(self._proc, on_line), daemon=True
        )
        self._reader.start()

    @staticmethod
    def _read_loop(proc: subprocess.Popen, on_line: Optional[Callable[[str], None]]) -> None:
        if proc.stdout is not None:
            for line in proc.stdout:
                line = line.rstrip()
                if line and on_line:
                    on_line(line)
        code = proc.wait()
        if on_line:
            on_line(f"[xmrig exited with code {code}]")

    def stop(self, timeout: float = 10.0) -> None:
        proc = self._proc
        self._proc = None
        if proc is None or proc.poll() is not None:
            return
        proc.terminate()
        try:
            proc.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            proc.kill()
