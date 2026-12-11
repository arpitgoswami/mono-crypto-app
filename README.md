# MONO/TERMINAL

A small black and white crypto dashboard. It shows live prices, 7-day charts, a
Bitcoin block clock, and a simulated trading bot. No account, no tracking pixels,
no build step.

**Live site:**
[mono-terminal-crypto-tracker-q7kuvk.freebuff.site](https://mono-terminal-crypto-tracker-q7kuvk.freebuff.site)
· mirror on [GitHub Pages](https://arpitgoswami.github.io/mono-crypto-app/)

## Pages

| Page | What it shows |
| --- | --- |
| `/` | BTC, ETH, USDT, BNB and BUSD spot prices, 7-day price chart, 24h high and low, market metrics, and a live Bitcoin block clock with halving and difficulty retarget info |
| `/ai` | **Xepton**, a paper trading bot: a virtual ₹10,000 account trading long and short with 2x leverage on 2h/8h trend signals. It never places a real order |
| `/visitor` | A count of unique devices that opened the site |

Data refreshes every 30 seconds on the dashboard and every 15 seconds on the bot
page. Everything is readable without JavaScript except the live numbers.

## Where the data comes from

| Source | Used for |
| --- | --- |
| [DefiLlama](https://defillama.com) | Spot prices, BUSD history, total value locked |
| [Coinbase Exchange](https://docs.cdp.coinbase.com/exchange) | Hourly and 15 minute candles, 24h volume |
| [Blockstream](https://blockstream.info) and [mempool.space](https://mempool.space) | Bitcoin block height, block time, difficulty |
| [alternative.me](https://alternative.me/crypto/fear-and-greed-index/) | Fear and greed index |
| [frankfurter.app](https://frankfurter.app), [open.er-api.com](https://open.er-api.com) | USD to INR rate for the bot |

The worker keeps short snapshots in D1, so all visitors share about one upstream
call per minute instead of one call each. If an upstream fails, the last good
snapshot is served and marked stale.

## API

All routes return JSON and allow cross-origin reads, because the GitHub Pages
copy calls them from another host.

| Route | Method | Returns |
| --- | --- | --- |
| `/api/markets` | GET | Prices, 7-day series, 24h high and low, market metrics |
| `/api/bitcoin` | GET | Block height, block time, reward, halving, retarget |
| `/api/xepton` | GET | Bot account: equity, positions, latest 10 trades |
| `/api/visit` | GET, POST | Unique visitor count. POST body: `{"id":"<device id>"}` |

## Run it locally

You need Node 18 or newer. No install step.

```bash
node dev-server.mjs
# http://127.0.0.1:3000
```

`dev-server.mjs` serves `public/` and runs the same `worker.js` fetch handler for
`/api/*`. Without a D1 database the bot uses in-memory state and the visitor
counter reports itself as unavailable, so the page falls back to a local count.

## Deploy

There is one copy of the site, in `public/`. Both hosts publish that folder:

- **Freebuff Sites** uses `sites.manifest.json`: worker `worker.js`, assets
  `public/`. The `DB` D1 binding is optional but needed for snapshots, the bot
  state and the visitor count. The worker creates its tables on first use.
- **GitHub Pages** runs `.github/workflows/pages.yml`, which uploads `public/` on
  every push to `main`.

Links inside `public/` are relative, so the site works at a domain root and under
the `/mono-crypto-app/` subpath. `public/config.js` holds the single API origin
used when the page runs on `github.io`; everywhere else the API is on the same
origin.

```bash
node --check worker.js && node --check public/app.js
```

## Layout

```
worker.js               routes, upstream fetch, snapshots, paper trading bot
dev-server.mjs          local preview: static files plus the worker
sites.manifest.json     Freebuff deploy manifest
public/                 the whole website (one copy)
  index.html            market dashboard
  ai.html               Xepton bot page
  visitor.html          visitor count page
  config.js             API origin shared by the three scripts
  favicon.svg           the 8-bit mark
.github/workflows/      Pages deploy, Windows miner build
app.py, miner/          optional Windows XMRig desktop app (see below)
```

## Desktop miner (optional)

`app.py` and `miner/` are a separate small Windows app that runs the XMRig
Monero miner with a window, a live hashrate and a log. It needs Python 3 and
`pip install -r requirements.txt`. Pushing a `v*` tag makes
`.github/workflows/build-windows.yml` build `CryptoMiner.exe` and attach it to
the release. The website does not use it.

## Notes

- Xepton is simulated. There are no real orders, no deposits and no keys.
- Nothing on the site is financial advice.
- Data is provided by third parties and can be late or wrong.

## License

MPL-2.0. See [LICENSE](LICENSE).
