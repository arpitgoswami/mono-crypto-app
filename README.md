# Crypto Miner — Monero (XMR)

A small Windows desktop app that mines **Monero (XMR)** on your own CPU.
Download one `.exe`, paste your wallet address, pick a pool and press **Start mining**.

No Python, no console commands, no installer. The app fetches the official
[XMRig](https://github.com/xmrig/xmrig) miner on first run, checks its SHA-256, and
drives it for you with a normal window, live hashrate and a log.

## Download

Grab `CryptoMiner.exe` from the [latest release](https://github.com/arpitgoswami/crypto-miner/releases/latest).

Windows 10/11, 64-bit. Nothing to install.

## Quick start

1. **Get a Monero address.** Any Monero wallet gives you one — [Monero GUI/CLI](https://www.getmonero.org/downloads/),
   Cake Wallet, Feather. It is 95 characters and starts with `4` (`8` for a subaddress).
   That address is where the pool pays you; the app never needs your private keys.
2. **Run `CryptoMiner.exe`.** On the first start it downloads XMRig (~2.8 MB) and verifies the checksum.
3. **Paste your address.** The field turns green when the format is valid.
4. **Pick a pool** (or use *Custom pool* for a `host:port` of your own) and set how many CPU threads to use.
   The default is half your cores, which keeps the PC responsive.
5. **Press Start mining.** Hashrate and accepted/rejected shares appear within a few seconds.

Settings are stored in `%APPDATA%\CryptoMiner\config.json`, next to XMRig and the generated
`xmrig` config. **Open data folder** in the app takes you there.

Press **Start mining as soon as the app opens** once, and launching the exe is all it takes after that.

## Pools

| Preset | Endpoint | Notes |
| --- | --- | --- |
| SupportXMR | `pool.supportxmr.com:3333` | 0.6% fee, long-running, PPLNS |
| MoneroOcean | `gulf.moneroocean.stream:10128` | auto-switches algo, pays in XMR |
| HashVault | `pool.hashvault.pro:443` | TLS, geo-routed |
| Nanopool EU | `xmr-eu1.nanopool.org:10343` | TLS |
| Custom pool | `host:port` (+ TLS) | any Monero stratum pool |

The login the pool sees is `wallet.worker`, matching the per-worker statistics most
pools show on their dashboards. Pool fees, payout thresholds and payout schemes are set
by the pool, not by this app.

If a pool refuses to connect, the port is probably blocked by your network or ISP — port
3333 in particular is filtered on some connections. Pools on port 443 (HashVault) get
through almost everywhere, and *Custom pool* accepts any other `host:port`.

## What it actually does

- Downloads `xmrig-6.27.0-windows-x64.zip` from the official XMRig GitHub release and
  refuses to run it unless the SHA-256 matches `9511d0a0…b74f34` (pinned in `miner/xmrig.py`).
- Writes a minimal XMRig config: `rx/0` (RandomX), your address and worker, the chosen pool,
  optional TLS, and a **read-only loopback API** on `127.0.0.1:18080` that only feeds the stats panel.
- Starts `xmrig.exe` hidden, streams its output into the log, and stops it when you close the window.

## Things worth knowing

- **Your antivirus may complain.** Miners are frequently flagged; that is a category-level
  heuristic, not a verdict on this app. The release is built from this repo by GitHub Actions —
  build it yourself from source if you would rather verify it.
- **XMRig's own 1% dev fee is left in place** (`donate-level: 1`). It is part of the miner, not this app.
- **Mining uses real electricity** and earns very little on a desktop CPU. Compare your results
  with your power bill before running it for days.
- **Mine only on hardware you own or have permission to use.** Pool mining with someone else's
  machine or account is not what this is for.
- The exe is unsigned, so Windows SmartScreen shows *More info → Run anyway* on first launch.

## Build from source

```bash
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
.venv\Scripts\pyinstaller --noconfirm --onefile --windowed --name CryptoMiner app.py
# -> dist\CryptoMiner.exe
```

To run it without building: `python app.py`.

Pushing a tag like `v1.0.0` makes `.github/workflows/build-windows.yml` build the exe and
attach it to that release.

Automatic XMRig download is Windows-only; on other systems the app still writes the config
so you can point your own XMRig install at it.

## Layout

```
app.py                 entry point
miner/config.py        settings in %APPDATA%\CryptoMiner\config.json
miner/pools.py         pool presets + Monero address validation
miner/xmrig.py         download/verify, config generation, process + stats
miner/gui.py           the window
```

## Website

The dashboard lives in `public/` only. Both hosts serve that one folder, so you
edit a file once:

- Freebuff deploy: `sites.manifest.json` uses `public/` as the assets folder.
- GitHub Pages: `.github/workflows/pages.yml` uploads `public/`.

Links are relative, so the site works at a domain root and under
`/mono-crypto-app/`. On `github.io` the scripts call the deployed API at
`mono-terminal-crypto-tracker-q7kuvk.freebuff.site`; anywhere else they use the
same origin. Preview locally with `node dev-server.mjs` (port 3000).

## License

MPL-2.0 — see [LICENSE](LICENSE).
