"""Tkinter front-end for Crypto Miner."""

from __future__ import annotations

import os
import queue
import threading
import time
import tkinter as tk
from datetime import timedelta
from tkinter import messagebox, ttk
from tkinter.scrolledtext import ScrolledText

from . import xmrig
from .config import Settings, data_dir, load_settings, save_settings
from .pools import (
    CUSTOM_CHOICE,
    CUSTOM_ID,
    choice_for_id,
    id_for_choice,
    parse_custom,
    pool_choices,
    pool_from_settings,
    validate_address,
)

STATE_COLORS = {
    "Idle": "#6b7280",
    "Preparing": "#b45309",
    "Mining": "#15803d",
    "Error": "#b91c1c",
}


def format_hashrate(value: float) -> str:
    units = ["H/s", "kH/s", "MH/s", "GH/s"]
    index = 0
    while value >= 1000 and index < len(units) - 1:
        value /= 1000.0
        index += 1
    return f"{value:,.0f} H/s" if index == 0 else f"{value:,.2f} {units[index]}"


class App(tk.Tk):
    def __init__(self) -> None:
        super().__init__()
        self.title("Crypto Miner — Monero (XMR)")
        self.geometry("880x700")
        self.minsize(820, 640)

        self.settings = load_settings()
        self.miner = xmrig.MinerProcess()
        self.events: queue.Queue = queue.Queue()
        self.stop_stats = threading.Event()
        self.state = "Idle"
        self._last_percent = 0

        self._build()
        self._fill_form()
        self.protocol("WM_DELETE_WINDOW", self._on_close)
        self.after(200, self._pump)

        if not xmrig.SUPPORTED:
            self._log(
                "Automatic XMRig download only works on Windows. Install XMRig yourself "
                f"and run it with {data_dir() / 'xmrig' / 'config.json'}."
            )
        elif self.settings.autostart and self.settings.wallet:
            self.after(900, self.start_mining)

    # ---------------------------------------------------------------- layout
    def _build(self) -> None:
        style = ttk.Style(self)
        for theme in ("vista", "winnative", "clam"):
            if theme in style.theme_names():
                style.theme_use(theme)
                break

        header = ttk.Frame(self, padding=(16, 14, 16, 4))
        header.pack(fill="x")
        ttk.Label(header, text="Crypto Miner", font=("Segoe UI Semibold", 20)).pack(side="left")
        ttk.Label(
            header, text="Monero (XMR) · CPU mining with XMRig", foreground="#6b7280"
        ).pack(side="left", padx=(10, 0), pady=(10, 0))
        self.state_label = tk.Label(
            header,
            text="Idle",
            fg="#ffffff",
            bg=STATE_COLORS["Idle"],
            padx=12,
            pady=3,
            font=("Segoe UI", 9, "bold"),
        )
        self.state_label.pack(side="right")

        form = ttk.LabelFrame(self, text="Mining settings", padding=12)
        form.pack(fill="x", padx=16, pady=(8, 8))
        form.columnconfigure(1, weight=1)

        ttk.Label(form, text="Monero wallet address").grid(row=0, column=0, sticky="w", pady=4)
        self.wallet_var = tk.StringVar()
        self.wallet_entry = ttk.Entry(form, textvariable=self.wallet_var)
        self.wallet_entry.grid(row=0, column=1, columnspan=3, sticky="ew", padx=(10, 0), pady=4)
        self.wallet_hint = ttk.Label(
            form,
            text="Your receiving address: 95 characters, starts with 4 (8 for a subaddress)",
            foreground="#6b7280",
        )
        self.wallet_hint.grid(row=1, column=1, columnspan=3, sticky="w", padx=(10, 0))
        self.wallet_var.trace_add("write", lambda *_: self._update_hint())

        ttk.Label(form, text="Pool").grid(row=2, column=0, sticky="w", pady=4)
        self.pool_var = tk.StringVar()
        self.pool_box = ttk.Combobox(
            form, textvariable=self.pool_var, values=pool_choices(), state="readonly", width=32
        )
        self.pool_box.grid(row=2, column=1, sticky="w", padx=(10, 0), pady=4)
        self.pool_box.bind("<<ComboboxSelected>>", lambda _e: self._update_custom_state())

        ttk.Label(form, text="Custom pool").grid(row=3, column=0, sticky="w", pady=4)
        self.custom_var = tk.StringVar()
        self.custom_entry = ttk.Entry(form, textvariable=self.custom_var)
        self.custom_entry.grid(row=3, column=1, columnspan=2, sticky="ew", padx=(10, 0), pady=4)
        self.custom_tls_var = tk.BooleanVar(value=False)
        self.tls_check = ttk.Checkbutton(form, text="TLS", variable=self.custom_tls_var)
        self.tls_check.grid(row=3, column=3, sticky="w", padx=(10, 0), pady=4)

        ttk.Label(form, text="Worker name").grid(row=4, column=0, sticky="w", pady=4)
        self.worker_var = tk.StringVar()
        ttk.Entry(form, textvariable=self.worker_var, width=30).grid(
            row=4, column=1, sticky="w", padx=(10, 0), pady=4
        )

        cpu = os.cpu_count() or 1
        ttk.Label(form, text="CPU threads").grid(row=5, column=0, sticky="w", pady=4)
        self.threads_var = tk.StringVar()
        self.threads_spin = ttk.Spinbox(
            form, from_=1, to=cpu, textvariable=self.threads_var, width=6
        )
        self.threads_spin.grid(row=5, column=1, sticky="w", padx=(10, 0), pady=4)
        ttk.Label(form, text=f"of {cpu} logical CPUs", foreground="#6b7280").grid(
            row=5, column=2, sticky="w", padx=(10, 0), pady=4
        )

        self.autostart_var = tk.BooleanVar(value=False)
        ttk.Checkbutton(
            form,
            text="Start mining as soon as the app opens",
            variable=self.autostart_var,
        ).grid(row=6, column=0, columnspan=4, sticky="w", pady=(6, 0))

        buttons = ttk.Frame(self, padding=(16, 0, 16, 8))
        buttons.pack(fill="x")
        self.start_btn = ttk.Button(buttons, text="Start mining", command=self.start_mining)
        self.start_btn.pack(side="left")
        self.stop_btn = ttk.Button(
            buttons, text="Stop", command=self.stop_mining, state="disabled"
        )
        self.stop_btn.pack(side="left", padx=(8, 0))
        ttk.Button(buttons, text="Save settings", command=self._save_clicked).pack(
            side="left", padx=(8, 0)
        )
        ttk.Button(buttons, text="Open data folder", command=self._open_folder).pack(side="right")

        stats = ttk.LabelFrame(self, text="Live stats", padding=12)
        stats.pack(fill="x", padx=16, pady=(0, 8))
        self.stat_values: dict[str, ttk.Label] = {}
        columns = (
            ("h10", "Hashrate (10s)"),
            ("h15", "Hashrate (15m)"),
            ("shares", "Accepted / rejected"),
            ("uptime", "Uptime"),
            ("pool", "Pool"),
        )
        for index, (key, label) in enumerate(columns):
            ttk.Label(stats, text=label, foreground="#6b7280").grid(
                row=0, column=index, sticky="w", padx=(0, 28)
            )
            value = ttk.Label(stats, text="—", font=("Consolas", 13, "bold"))
            value.grid(row=1, column=index, sticky="w", padx=(0, 28))
            self.stat_values[key] = value

        log_frame = ttk.LabelFrame(self, text="Miner log", padding=8)
        log_frame.pack(fill="both", expand=True, padx=16, pady=(0, 16))
        self.log = ScrolledText(
            log_frame, height=12, wrap="none", font=("Consolas", 9), state="disabled"
        )
        self.log.pack(fill="both", expand=True)

    # ------------------------------------------------------------------ form
    def _fill_form(self) -> None:
        self.wallet_var.set(self.settings.wallet)
        self.pool_var.set(choice_for_id(self.settings.pool_id))
        self.custom_var.set(self.settings.custom_pool)
        self.custom_tls_var.set(self.settings.custom_tls)
        self.worker_var.set(self.settings.worker)
        self.threads_var.set(str(self.settings.threads))
        self.autostart_var.set(self.settings.autostart)
        self._update_custom_state()
        self._update_hint()

    def _update_custom_state(self) -> None:
        custom = id_for_choice(self.pool_var.get()) == CUSTOM_ID
        self.custom_entry.configure(state="normal" if custom else "disabled")
        self.tls_check.configure(state="normal" if custom else "disabled")

    def _update_hint(self) -> None:
        wallet = self.wallet_var.get().strip()
        if not wallet:
            self.wallet_hint.configure(
                text="Your receiving address: 95 characters, starts with 4 (8 for a subaddress)",
                foreground="#6b7280",
            )
            return
        ok, message = validate_address(wallet)
        self.wallet_hint.configure(
            text=("✓ " + message) if ok else ("✗ " + message),
            foreground="#15803d" if ok else "#b91c1c",
        )

    def _collect(self) -> tuple[Settings | None, str]:
        wallet = self.wallet_var.get().strip()
        ok, message = validate_address(wallet)
        if not ok:
            return None, message

        pool_id = id_for_choice(self.pool_var.get())
        custom = self.custom_var.get().strip()
        tls = bool(self.custom_tls_var.get())
        if pool_id == CUSTOM_ID and parse_custom(custom, tls) is None:
            return None, "Custom pool must look like host:port, for example pool.example.org:3333."

        try:
            threads = int(self.threads_var.get())
        except (TypeError, ValueError):
            return None, "CPU threads must be a whole number."
        cpu = os.cpu_count() or 1
        if not 1 <= threads <= cpu:
            return None, f"CPU threads must be between 1 and {cpu}."

        settings = Settings(
            wallet=wallet,
            pool_id=pool_id,
            custom_pool=custom,
            custom_tls=tls,
            worker=self.worker_var.get().strip(),
            threads=threads,
            autostart=bool(self.autostart_var.get()),
        )
        return settings.normalized(), ""

    # --------------------------------------------------------------- actions
    def start_mining(self) -> None:
        if self.miner.running or self.state == "Preparing":
            return
        settings, error = self._collect()
        if settings is None:
            messagebox.showerror("Check your settings", error, parent=self)
            self.wallet_entry.focus_set()
            return
        self.settings = settings
        self._fill_form()
        save_settings(settings)
        self._set_state("Preparing")
        self._last_percent = 0
        threading.Thread(target=self._launch, daemon=True).start()

    def _launch(self) -> None:
        try:
            if not xmrig.is_installed():
                self._log(f"Downloading XMRig {xmrig.XMRIG_VERSION} (first run only)…")
                xmrig.install(progress=self._download_progress)
                self._log("XMRig ready — SHA-256 verified.")
            pool = pool_from_settings(self.settings)
            config = xmrig.write_config(self.settings)
            self._log(f"Pool   : {pool.endpoint}  TLS: {'on' if pool.tls else 'off'}")
            self._log(
                f"Wallet : {self.settings.wallet[:10]}…{self.settings.wallet[-6:]}"
                f"  worker: {self.settings.worker}"
            )
            self._log(f"Threads: {self.settings.threads}   config: {config}")
            self.miner.start(config, self.settings.threads, on_line=self._log)
            self.events.put(("state", "Mining"))
            self.stop_stats.clear()
            threading.Thread(target=self._stats_loop, daemon=True).start()
        except Exception as exc:  # surfaced in the window, not swallowed
            self.events.put(("error", str(exc)))

    def _download_progress(self, done: int, total: int) -> None:
        if total <= 0:
            return
        percent = int(done * 100 / total)
        if percent >= self._last_percent + 25:
            self._last_percent = percent
            self._log(f"… {percent}% of {total / 1048576:.1f} MB")

    def _stats_loop(self) -> None:
        while not self.stop_stats.is_set():
            if not self.miner.running:
                break
            stats = xmrig.read_stats()
            if stats:
                self.events.put(("stats", stats))
            self.stop_stats.wait(2.0)

    def stop_mining(self) -> None:
        self.stop_stats.set()
        self._log("Stopping miner…")
        threading.Thread(target=self._stop_worker, daemon=True).start()

    def _stop_worker(self) -> None:
        self.miner.stop()
        self.events.put(("state", "Idle"))

    def _save_clicked(self) -> None:
        settings, error = self._collect()
        if settings is None:
            messagebox.showerror("Check your settings", error, parent=self)
            return
        self.settings = settings
        self._fill_form()
        path = save_settings(settings)
        messagebox.showinfo("Saved", f"Settings saved to\n{path}", parent=self)

    def _open_folder(self) -> None:
        try:
            if os.name == "nt":
                os.startfile(str(data_dir()))  # noqa: S606 - opening the user's own folder
            else:
                messagebox.showinfo("Data folder", str(data_dir()), parent=self)
        except OSError as exc:
            messagebox.showerror("Could not open folder", str(exc), parent=self)

    # ------------------------------------------------------------------ pump
    def _pump(self) -> None:
        try:
            while True:
                kind, payload = self.events.get_nowait()
                if kind == "log":
                    self._append_log(payload)
                elif kind == "state":
                    self._set_state(payload)
                elif kind == "stats":
                    self._apply_stats(payload)
                elif kind == "error":
                    self._append_log(f"ERROR: {payload}")
                    self._set_state("Error")
                    messagebox.showerror("Mining could not start", payload, parent=self)
        except queue.Empty:
            pass

        if self.state == "Mining" and not self.miner.running:
            self._set_state("Idle")
        self.after(300, self._pump)

    def _set_state(self, name: str) -> None:
        self.state = name
        self.state_label.configure(text=name, bg=STATE_COLORS.get(name, "#374151"))
        busy = name in ("Preparing", "Mining")
        self.start_btn.configure(state="disabled" if busy else "normal")
        self.stop_btn.configure(state="normal" if name == "Mining" else "disabled")

    def _apply_stats(self, stats: dict) -> None:
        self.stat_values["h10"].configure(text=format_hashrate(stats.get("hashrate_10s", 0.0)))
        self.stat_values["h15"].configure(text=format_hashrate(stats.get("hashrate_15m", 0.0)))
        self.stat_values["shares"].configure(
            text=f"{stats.get('accepted', 0)} / {stats.get('rejected', 0)}"
        )
        self.stat_values["uptime"].configure(
            text=str(timedelta(seconds=max(0, int(stats.get("uptime", 0)))))
        )
        self.stat_values["pool"].configure(text=stats.get("pool") or "—")

    def _log(self, message: str) -> None:
        """Thread-safe: every caller pushes onto the queue the GUI drains."""
        self.events.put(("log", message))

    def _append_log(self, message: str) -> None:
        self.log.configure(state="normal")
        self.log.insert("end", f"{time.strftime('%H:%M:%S')}  {message}\n")
        self.log.see("end")
        self.log.configure(state="disabled")

    def _on_close(self) -> None:
        try:
            self.stop_stats.set()
            self.miner.stop(timeout=8)
        finally:
            self.destroy()


def main() -> None:
    if os.name == "nt":
        try:
            from ctypes import windll

            windll.shcore.SetProcessDpiAwareness(1)
        except Exception:
            pass
    App().mainloop()
