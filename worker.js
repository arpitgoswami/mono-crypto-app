/**
 * MONO / TERMINAL — worker
 *
 * Serves the static site plus JSON endpoints:
 *   /api/markets  -> live USD prices + 7 day hourly chart series for BTC, ETH, USDT, BNB, BUSD
 *   /api/bitcoin  -> block height, block time, reward, halving + difficulty data
 *   /api/xepton   -> paper trading portfolio + latest trades for the Xepton bot
 *
 * Every request may run in a fresh isolate, so short-lived shared snapshots are kept
 * in a tiny D1 table. That keeps upstream traffic to roughly one price call per
 * minute and one set of chart calls every five minutes, for all visitors combined.
 */

const COIN_IDS = ['bitcoin', 'ethereum', 'tether', 'binancecoin', 'binance-usd'];

const COIN_META = {
  bitcoin: { symbol: 'BTC', name: 'Bitcoin' },
  ethereum: { symbol: 'ETH', name: 'Ethereum' },
  tether: { symbol: 'USDT', name: 'Tether' },
  binancecoin: { symbol: 'BNB', name: 'BNB' },
  'binance-usd': { symbol: 'BUSD', name: 'Binance USD' },
};

/** Coinbase Exchange products for the coins it still trades. BUSD is delisted there. */
const COINBASE_PAIRS = {
  bitcoin: 'BTC-USD',
  ethereum: 'ETH-USD',
  tether: 'USDT-USD',
  binancecoin: 'BNB-USD',
};

const BUSD_ID = 'binance-usd';
const COINBASE = 'https://api.exchange.coinbase.com';

const LLAMA_PRICES =
  'https://coins.llama.fi/prices/current/' + COIN_IDS.map((id) => `coingecko:${id}`).join(',');

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };

/** The GitHub Pages copy of this site calls these endpoints from another origin. */
const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'access-control-max-age': '86400',
};
const HOUR = 3600 * 1000;

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, ...JSON_HEADERS, 'cache-control': 'no-store', ...extra },
  });
}

async function getJson(url, ms = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { accept: 'application/json', 'user-agent': 'mono-terminal/1.0' },
    });
    if (!res.ok) throw new Error(`${url} -> ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/* ------------------------------ chart series ---------------------------- */

/** Candles from Coinbase, newest-last, trimmed to the newest `limit` rows. */
async function coinbaseSeries(pair, limit = 168, granularity = 3600) {
  const rows = await getJson(
    `${COINBASE}/products/${pair}/candles?granularity=${granularity}`,
    9000
  );
  if (!Array.isArray(rows) || rows.length < 12) throw new Error(`no candles for ${pair}`);

  const series = rows
    .map((row) => [num(row[0]) * 1000, num(row[4])])
    .filter(([t, p]) => t && p && p > 0)
    .sort((a, b) => a[0] - b[0]);

  if (series.length < 12) throw new Error(`thin series for ${pair}`);

  const last = series[series.length - 1][0];
  if (Date.now() - last > 6 * HOUR) throw new Error(`stale candles for ${pair}`);

  return series.slice(-limit);
}

/** BUSD no longer trades, so its history comes from DefiLlama's daily series. */
async function busdSeries() {
  const data = await getJson(`https://coins.llama.fi/chart/coingecko:${BUSD_ID}?span=7d`, 9000);
  const rows = data && data.coins && data.coins[`coingecko:${BUSD_ID}`]
    ? data.coins[`coingecko:${BUSD_ID}`].prices
    : null;
  if (!Array.isArray(rows) || !rows.length) throw new Error('no BUSD history');
  return rows
    .map((p) => [num(p.timestamp) * 1000, num(p.price)])
    .filter(([t, v]) => t && v && v > 0)
    .sort((a, b) => a[0] - b[0]);
}

async function fetchCharts() {
  const results = await Promise.all(
    Object.entries(COINBASE_PAIRS).map(async ([id, pair]) => {
      try {
        return [id, await coinbaseSeries(pair)];
      } catch (_) {
        return [id, null];
      }
    })
  );

  const series = {};
  for (const [id, rows] of results) if (rows) series[id] = rows;

  try {
    series[BUSD_ID] = await busdSeries();
  } catch (_) {
    /* BUSD chart is optional */
  }

  if (!Object.keys(series).length) throw new Error('no chart data available');
  return { updatedAt: Date.now(), series };
}

/* -------------------------------- prices -------------------------------- */

async function llamaPrices() {
  const data = await getJson(LLAMA_PRICES, 8000);
  const table = (data && data.coins) || {};
  const prices = {};
  for (const id of COIN_IDS) {
    const row = table[`coingecko:${id}`];
    const value = row ? num(row.price) : null;
    if (value !== null) prices[id] = value;
  }
  if (Object.keys(prices).length < 4) throw new Error('incomplete price payload');
  return { updatedAt: Date.now(), source: 'defillama', prices };
}

async function coinbasePrices() {
  const prices = {};
  await Promise.all(
    Object.entries(COINBASE_PAIRS).map(async ([id, pair]) => {
      try {
        const ticker = await getJson(`${COINBASE}/products/${pair}/ticker`, 7000);
        const value = ticker ? num(ticker.price) : null;
        if (value !== null) prices[id] = value;
      } catch (_) {
        /* skip this coin */
      }
    })
  );
  if (!Object.keys(prices).length) throw new Error('no prices available');
  return { updatedAt: Date.now(), source: 'coinbase', prices };
}

async function fetchPrices() {
  try {
    return await llamaPrices();
  } catch (_) {
    return await coinbasePrices();
  }
}

/* -------------------------------- metrics ------------------------------- */

async function fetchFearGreed() {
  const data = await getJson('https://api.alternative.me/fng/?limit=1&format=json', 8000);
  const row = data && Array.isArray(data.data) ? data.data[0] : null;
  const value = row ? num(row.value) : null;
  if (value === null) throw new Error('no fear and greed value');
  return {
    value,
    label: (row && row.value_classification) || '',
    timestamp: num(row.timestamp) ? num(row.timestamp) * 1000 : null,
  };
}

/** Total value locked across every chain DefiLlama tracks, in USD. */
async function fetchTvl() {
  const rows = await getJson('https://api.llama.fi/v2/chains', 9000);
  if (!Array.isArray(rows) || !rows.length) throw new Error('no tvl rows');
  let total = 0;
  for (const row of rows) {
    const value = num(row && row.tvl);
    if (value && value > 0) total += value;
  }
  if (!total) throw new Error('empty tvl');
  return total;
}

/** 24h traded volume in USD across the pairs this dashboard tracks. */
async function fetchVolume() {
  let total = 0;
  await Promise.all(
    Object.entries(COINBASE_PAIRS).map(async ([, pair]) => {
      try {
        const stats = await getJson(`${COINBASE}/products/${pair}/stats`, 7000);
        const volume = num(stats && stats.volume);
        const last = num(stats && stats.last);
        if (volume && last) total += volume * last;
      } catch (_) {
        /* skip this pair */
      }
    })
  );
  if (!total) throw new Error('no volume data');
  return total;
}

async function fetchMetrics() {
  const [fearGreed, tvl, volume] = await Promise.allSettled([
    fetchFearGreed(),
    fetchTvl(),
    fetchVolume(),
  ]);

  const metrics = { updatedAt: Date.now() };
  if (fearGreed.status === 'fulfilled') metrics.fearGreed = fearGreed.value;
  if (tvl.status === 'fulfilled') metrics.tvlUsd = tvl.value;
  if (volume.status === 'fulfilled') metrics.volume24hUsd = volume.value;

  if (!metrics.fearGreed && !metrics.tvlUsd && !metrics.volume24hUsd) {
    throw new Error('no market metrics available');
  }
  return metrics;
}

/* ------------------------------- snapshots ------------------------------ */

const MEM = new Map();

async function readSnapshot(env, key) {
  if (!env || !env.DB) return null;
  try {
    const row = await env.DB.prepare('SELECT body, expires FROM snapshots WHERE key = ?1')
      .bind(key)
      .first();
    if (!row || !row.body) return null;
    return { body: JSON.parse(row.body), expires: Number(row.expires) || 0 };
  } catch (_) {
    return null;
  }
}

async function writeSnapshot(env, key, body, ttl) {
  if (!env || !env.DB) return;
  const now = Date.now();
  try {
    await env.DB.prepare(
      'CREATE TABLE IF NOT EXISTS snapshots (key TEXT PRIMARY KEY, body TEXT NOT NULL, expires INTEGER NOT NULL, updated_at INTEGER NOT NULL)'
    ).run();
    await env.DB.prepare(
      'INSERT INTO snapshots (key, body, expires, updated_at) VALUES (?1, ?2, ?3, ?4) ' +
        'ON CONFLICT(key) DO UPDATE SET body = ?2, expires = ?3, updated_at = ?4'
    )
      .bind(key, JSON.stringify(body), now + ttl * 1000, now)
      .run();
  } catch (_) {
    /* storage is best-effort */
  }
}

/**
 * Fresh value for `key`, or run `producer`. Never throws: on total failure it
 * returns the previous snapshot flagged stale, or null if there is nothing.
 */
async function snapshot(key, ttlSeconds, producer, env) {
  const now = Date.now();
  const local = MEM.get(key);
  if (local && local.expires > now) {
    return { body: local.body, stale: false, updatedAt: local.expires - ttlSeconds * 1000 };
  }

  const stored = await readSnapshot(env, key);
  if (stored && stored.expires > now) {
    MEM.set(key, { body: stored.body, expires: stored.expires });
    return { body: stored.body, stale: false, updatedAt: stored.expires - ttlSeconds * 1000 };
  }

  try {
    const body = await producer();
    const expires = now + ttlSeconds * 1000;
    MEM.set(key, { body, expires });
    await writeSnapshot(env, key, body, ttlSeconds);
    return { body, stale: false, updatedAt: now };
  } catch (err) {
    const previous = (stored && stored.body) || (local && local.body) || null;
    if (previous) {
      return { body: previous, stale: true, updatedAt: previous.updatedAt || 0, warning: String((err && err.message) || err) };
    }
    return { body: null, stale: true, updatedAt: 0, warning: String((err && err.message) || err) };
  }
}

/* ------------------------------- markets -------------------------------- */

function summarise(series, price) {
  const empty = { change24h: null, high24h: null, low24h: null, spark: [], spanMs: 0 };
  if (!Array.isArray(series) || series.length < 2) return empty;

  const cutoff = Date.now() - 24 * HOUR;
  let reference = series[0][1];
  const day = [];
  for (const [time, value] of series) {
    if (time <= cutoff) reference = value;
    else day.push(value);
  }
  const window = day.length > 1 ? day : series.map(([, value]) => value);
  if (!reference) reference = series[0][1];

  const change24h =
    Number.isFinite(price) && reference > 0 ? ((price - reference) / reference) * 100 : null;

  return {
    change24h: Number.isFinite(change24h) ? change24h : null,
    high24h: Math.max(...window),
    low24h: Math.min(...window),
    spark: series.map(([, value]) => value),
    spanMs: series[series.length - 1][0] - series[0][0],
  };
}

async function buildMarkets(env) {
  const [charts, prices, metrics] = await Promise.all([
    snapshot('charts', 300, fetchCharts, env),
    snapshot('prices', 45, fetchPrices, env),
    snapshot('metrics', 600, fetchMetrics, env),
  ]);

  const series = (charts.body && charts.body.series) || {};
  const priceTable = (prices.body && prices.body.prices) || {};

  const coins = COIN_IDS.map((id) => {
    const meta = COIN_META[id];
    const rows = series[id] || [];
    const fallbackPrice = rows.length ? rows[rows.length - 1][1] : null;
    const price = Number.isFinite(priceTable[id]) ? priceTable[id] : fallbackPrice;
    return {
      id,
      symbol: meta.symbol,
      name: meta.name,
      price: Number.isFinite(price) ? price : null,
      ...summarise(rows, price),
    };
  });

  if (!coins.some((c) => Number.isFinite(c.price))) return null;

  return {
    updatedAt: Math.max(charts.updatedAt || 0, prices.updatedAt || 0) || Date.now(),
    pricesUpdatedAt: prices.updatedAt || 0,
    source: (prices.body && prices.body.source) || 'unknown',
    stale: Boolean(charts.stale || prices.stale),
    metrics: metrics.body || null,
    coins,
  };
}

/* ------------------------------- bitcoin -------------------------------- */

function normalizeTip(raw) {
  if (Array.isArray(raw) && raw.length) {
    const b = raw[0];
    return {
      height: num(b.height),
      timestamp: num(b.timestamp),
      id: b.id || b.hash || null,
      txCount: num(b.tx_count),
      size: num(b.size),
      difficulty: num(b.difficulty),
    };
  }
  if (raw && typeof raw === 'object') {
    return {
      height: num(raw.height != null ? raw.height : raw.block_index),
      timestamp: num(raw.time),
      id: raw.hash || null,
      txCount: null,
      size: null,
      difficulty: num(raw.difficulty),
    };
  }
  return null;
}

async function firstOk(urls, ms) {
  let lastError = null;
  for (const url of urls) {
    try {
      const body = await getJson(url, ms);
      if (body !== null && body !== undefined) return body;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('all block sources failed');
}

async function fetchBitcoin() {
  const [tipOutcome, diffOutcome] = await Promise.allSettled([
    firstOk(
      [
        'https://blockstream.info/api/blocks',
        'https://mempool.space/api/blocks',
        'https://blockchain.info/latestblock',
      ],
      8000
    ),
    getJson('https://mempool.space/api/v1/difficulty-adjustment', 6000),
  ]);

  if (tipOutcome.status === 'rejected') {
    throw tipOutcome.reason || new Error('block data unavailable');
  }

  const tip = normalizeTip(tipOutcome.value);
  let height = (tip && tip.height) || 0;

  if (!height) {
    const heightRaw = await firstOk(
      ['https://blockstream.info/api/blocks/tip/height', 'https://mempool.space/api/blocks/tip/height'],
      8000
    );
    height = num(heightRaw) || 0;
  }
  if (!height) throw new Error('no block height available');

  const diff = diffOutcome.status === 'fulfilled' ? diffOutcome.value : null;
  const epoch = Math.floor(height / 210000);
  const now = Date.now();
  const nextHalvingHeight = (epoch + 1) * 210000;
  const blocksToHalving = Math.max(0, nextHalvingHeight - height);
  const nextRetargetHeight = (Math.floor(height / 2016) + 1) * 2016;
  const remainingBlocks =
    diff && num(diff.remainingBlocks) != null
      ? num(diff.remainingBlocks)
      : Math.max(0, nextRetargetHeight - height);

  return {
    updatedAt: now,
    height,
    blockTime: tip && tip.timestamp ? tip.timestamp * 1000 : null,
    blockHash: tip && tip.id ? String(tip.id).slice(-10) : null,
    txCount: tip ? tip.txCount : null,
    blockSize: tip ? tip.size : null,
    reward: 50 / Math.pow(2, epoch),
    epoch,
    nextHalvingHeight,
    blocksToHalving,
    halvingEstimate: now + blocksToHalving * 600000,
    difficulty: tip ? tip.difficulty : null,
    avgBlockTimeMsg: diff ? num(diff.timeAvg) : null,
    retarget: {
      difficultyChange: diff ? num(diff.difficultyChange) : null,
      progressPercent: diff ? num(diff.progressPercent) : null,
      remainingBlocks,
      nextRetargetHeight,
      estimatedRetargetDate:
        diff && num(diff.estimatedRetargetDate)
          ? num(diff.estimatedRetargetDate)
          : now + remainingBlocks * 600000,
    },
  };
}

/* ------------------------------ xepton bot ------------------------------ */

/**
 * Xepton is a long-only paper trading bot. It never touches real money:
 * every fill is simulated against live Coinbase quotes and stored in D1.
 * Start capital is a virtual ₹10,000, the goal is ₹1,00,000.
 */
const XEPTON_START = 10000;
const XEPTON_GOAL = 100000;
const XEPTON_FEE = 0.001;
const XEPTON_LEVERAGE = 2;
const XEPTON_ALLOC = 0.3;
const XEPTON_MAX_POSITIONS = 3;
const XEPTON_TICK_MS = 60 * 1000;
const XEPTON_FAST = 8;
const XEPTON_SLOW = 32;
const XEPTON_THRESHOLD = 0.001;
const XEPTON_IDS = ['bitcoin', 'ethereum', 'binancecoin'];

/** 15 minute candles give the bot a 2h vs 8h moving average read. */
async function fetchXeptonCharts() {
  const results = await Promise.all(
    XEPTON_IDS.map(async (id) => {
      try {
        return [id, await coinbaseSeries(COINBASE_PAIRS[id], 288, 900)];
      } catch (_) {
        return [id, null];
      }
    })
  );
  const series = {};
  for (const [id, rows] of results) if (rows) series[id] = rows;
  if (!Object.keys(series).length) throw new Error('no chart data available');
  return { updatedAt: Date.now(), series };
}

async function fetchFx() {
  try {
    const data = await getJson('https://api.frankfurter.app/latest?from=USD&to=INR', 7000);
    const rate = data && data.rates ? num(data.rates.INR) : null;
    if (rate) return { rate, source: 'frankfurter' };
  } catch (_) {
    /* fall through to the backup */
  }
  const data = await getJson('https://open.er-api.com/v6/latest/USD', 7000);
  const rate = data && data.rates ? num(data.rates.INR) : null;
  if (!rate) throw new Error('no usd/inr rate');
  return { rate, source: 'er-api' };
}

function sma(closes, length) {
  if (!Array.isArray(closes) || closes.length < length) return null;
  const slice = closes.slice(-length);
  return slice.reduce((sum, value) => sum + value, 0) / length;
}

/** In-memory copy so the bot still works in local dev without D1. */
const XMEM = { state: null, trades: [] };

function defaultXState() {
  return {
    cash: XEPTON_START,
    positions: {},
    lastTick: 0,
    startAt: Date.now(),
    startValue: XEPTON_START,
    peak: XEPTON_START,
    trades: 0,
  };
}

let X_TABLES_READY = false;

async function xEnsure(env) {
  if (X_TABLES_READY) return;
  await env.DB.prepare(
    'CREATE TABLE IF NOT EXISTS xepton_state (id INTEGER PRIMARY KEY, cash REAL NOT NULL, positions TEXT NOT NULL, last_tick INTEGER NOT NULL, start_at INTEGER NOT NULL, start_value REAL NOT NULL, peak REAL NOT NULL, trades INTEGER NOT NULL DEFAULT 0)'
  ).run();
  await env.DB.prepare(
    'CREATE TABLE IF NOT EXISTS xepton_trades (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, symbol TEXT NOT NULL, side TEXT NOT NULL, qty REAL NOT NULL, price_usd REAL NOT NULL, price_inr REAL NOT NULL, value_inr REAL NOT NULL, fee_inr REAL NOT NULL, cash_after REAL NOT NULL, equity_after REAL NOT NULL, reason TEXT)'
  ).run();
  X_TABLES_READY = true;
}

async function xLoad(env) {
  if (!env || !env.DB) {
    if (!XMEM.state) XMEM.state = defaultXState();
    return XMEM.state;
  }

  await xEnsure(env);
  const row = await env.DB.prepare('SELECT * FROM xepton_state WHERE id = 1').first();
  if (!row) {
    const fresh = defaultXState();
    await env.DB.prepare(
      'INSERT OR IGNORE INTO xepton_state (id, cash, positions, last_tick, start_at, start_value, peak, trades) VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7)'
    )
      .bind(fresh.cash, '{}', 0, fresh.startAt, fresh.startValue, fresh.peak, 0)
      .run();
    return fresh;
  }

  let positions = {};
  try {
    positions = JSON.parse(row.positions) || {};
  } catch (_) {
    positions = {};
  }

  const stale = Object.values(positions).some(
    (p) => !p || typeof p !== 'object' || !p.side
  );

  if (stale) {
    // old long-only records are incompatible with the leveraged book; reset
    if (env && env.DB) {
      await env.DB.prepare('DELETE FROM xepton_state WHERE id = 1').run();
      await env.DB.prepare('DELETE FROM xepton_trades').run();
    } else {
      XMEM.state = null;
      XMEM.trades = [];
    }
    const fresh = defaultXState();
    if (env && env.DB) {
      await env.DB.prepare(
        'INSERT INTO xepton_state (id, cash, positions, last_tick, start_at, start_value, peak, trades) VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7)'
      )
        .bind(fresh.cash, '{}', 0, fresh.startAt, fresh.startValue, fresh.peak, 0)
        .run();
    } else {
      XMEM.state = fresh;
    }
    return fresh;
  }

  // migrate older long-only records into the leveraged long/short format
  for (const pos of Object.values(positions)) {
    if (!pos || typeof pos !== 'object') continue;
    if (!pos.side) pos.side = (pos.qty || 0) >= 0 ? 'long' : 'short';
    if (!Number.isFinite(pos.leverage)) pos.leverage = 1;
    if (!Number.isFinite(pos.entryPriceInr)) pos.entryPriceInr = pos.avgInr || 0;
    if (!Number.isFinite(pos.marginInr)) {
      pos.marginInr = Math.abs((pos.qty || 0) * pos.entryPriceInr) / (pos.leverage || 1);
    }
  }

  return {
    cash: Number.isFinite(num(row.cash)) ? num(row.cash) : XEPTON_START,
    positions,
    lastTick: num(row.last_tick) || 0,
    startAt: num(row.start_at) || Date.now(),
    startValue: num(row.start_value) || XEPTON_START,
    peak: num(row.peak) || XEPTON_START,
    trades: num(row.trades) || 0,
  };
}

async function xSave(env, state) {
  if (!env || !env.DB) {
    XMEM.state = state;
    return;
  }
  await env.DB.prepare(
    'UPDATE xepton_state SET cash = ?1, positions = ?2, last_tick = ?3, peak = ?4, trades = ?5 WHERE id = 1'
  )
    .bind(state.cash, JSON.stringify(state.positions), state.lastTick, state.peak, state.trades)
    .run();
}

async function xRecord(env, fill) {
  if (!env || !env.DB) {
    XMEM.trades.unshift(fill);
    XMEM.trades = XMEM.trades.slice(0, 100);
    return;
  }
  await env.DB.prepare(
    'INSERT INTO xepton_trades (ts, symbol, side, qty, price_usd, price_inr, value_inr, fee_inr, cash_after, equity_after, reason) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)'
  )
    .bind(
      fill.ts,
      fill.symbol,
      fill.side,
      fill.qty,
      fill.priceUsd,
      fill.priceInr,
      fill.valueInr,
      fill.feeInr,
      fill.cashAfter,
      fill.equityAfter,
      fill.reason
    )
    .run();
}

async function xRecentTrades(env, limit = 10) {
  if (!env || !env.DB) return XMEM.trades.slice(0, limit);
  const rows = await env.DB.prepare('SELECT * FROM xepton_trades ORDER BY id DESC LIMIT ?1')
    .bind(limit)
    .all();
  return (rows.results || []).map((row) => ({
    ts: row.ts,
    symbol: row.symbol,
    side: row.side,
    qty: row.qty,
    priceUsd: row.price_usd,
    priceInr: row.price_inr,
    valueInr: row.value_inr,
    feeInr: row.fee_inr,
    cashAfter: row.cash_after,
    equityAfter: row.equity_after,
    reason: row.reason,
  }));
}

/** Reads live prices + 15m candles, runs one strategy step, persists any fills. */
async function xeptonTick(env) {
  const state = await xLoad(env);
  const now = Date.now();

  if (now - state.lastTick < XEPTON_TICK_MS) return state;

  const [charts, prices, fx] = await Promise.all([
    snapshot('xcharts', 300, fetchXeptonCharts, env),
    snapshot('prices', 45, fetchPrices, env),
    snapshot('fx', 6 * 3600, fetchFx, env),
  ]);

  const rate = fx.body && Number.isFinite(fx.body.rate) ? fx.body.rate : null;
  if (!rate) return state;

  const series = (charts.body && charts.body.series) || {};
  const priceTable = (prices.body && prices.body.prices) || {};

  const quote = {};
  for (const id of XEPTON_IDS) {
    const rows = series[id] || [];
    const usd = Number.isFinite(priceTable[id])
      ? priceTable[id]
      : rows.length
        ? rows[rows.length - 1][1]
        : null;
    if (usd) quote[id] = { usd, inr: usd * rate };
  }
  if (!Object.keys(quote).length) return state;

  const positions = { ...state.positions };
  let cash = state.cash;
  const fills = [];

  const valuePositions = (book) => {
    let total = cash;
    for (const [id, pos] of Object.entries(book)) {
      const q = quote[id];
      const price = q ? q.inr : pos.entryPriceInr;
      const unrealized = pos.qty * (price - pos.entryPriceInr);
      total += pos.marginInr + unrealized;
    }
    return total;
  };

  let equity = valuePositions(positions);

  const signals = {};
  for (const id of XEPTON_IDS) {
    const closes = (series[id] || []).map((row) => row[1]);
    const fast = sma(closes, XEPTON_FAST);
    const slow = sma(closes, XEPTON_SLOW);
    if (fast == null || slow == null || !quote[id]) continue;
    signals[id] =
      fast > slow * (1 + XEPTON_THRESHOLD)
        ? 'bull'
        : fast < slow * (1 - XEPTON_THRESHOLD)
          ? 'bear'
          : 'flat';
  }

  // claim the tick so two visitors cannot both place the same order
  if (env && env.DB) {
    const claim = await env.DB.prepare(
      'UPDATE xepton_state SET last_tick = ?1 WHERE id = 1 AND last_tick = ?2'
    )
      .bind(now, state.lastTick)
      .run();
    if (!claim.meta || !claim.meta.changes) return state;
    state.lastTick = now;
  } else {
    state.lastTick = now;
  }

  // close positions that no longer match the market
  for (const [id, pos] of Object.entries(positions)) {
    const signal = signals[id];
    const shouldClose =
      signal === 'flat' ||
      (signal === 'bear' && pos.side === 'long') ||
      (signal === 'bull' && pos.side === 'short');
    if (!shouldClose || !quote[id]) continue;

    const price = quote[id].inr;
    const pnl = pos.qty * (price - pos.entryPriceInr);
    const fee = Math.abs(pos.qty) * price * XEPTON_FEE;
    cash += pos.marginInr + pnl - fee;
    delete positions[id];
    equity = valuePositions(positions);
    fills.push({
      symbol: COIN_META[id].symbol,
      side: pos.side === 'long' ? 'SELL' : 'COVER',
      qty: pos.qty,
      priceUsd: quote[id].usd,
      priceInr: price,
      valueInr: Math.abs(pos.qty) * price,
      feeInr: fee,
      cashAfter: cash,
      equityAfter: equity,
      reason:
        pos.side === 'long'
          ? 'trend turned: closed long'
          : 'trend turned: covered short',
    });
  }

  // open new positions on fresh crosses
  const bullish = Object.keys(signals)
    .filter((id) => signals[id] === 'bull' && !positions[id] && quote[id])
    .sort((a, b) => {
      const ra = series[a] || [];
      const rb = series[b] || [];
      const ma = ra.length > 96 ? (ra[ra.length - 1][1] - ra[ra.length - 96][1]) / ra[ra.length - 96][1] : 0;
      const mb = rb.length > 96 ? (rb[rb.length - 1][1] - rb[rb.length - 96][1]) / rb[rb.length - 96][1] : 0;
      return mb - ma;
    });

  const bearish = Object.keys(signals)
    .filter((id) => signals[id] === 'bear' && !positions[id] && quote[id])
    .sort((a, b) => {
      const ra = series[a] || [];
      const rb = series[b] || [];
      const ma = ra.length > 96 ? (ra[ra.length - 1][1] - ra[ra.length - 96][1]) / ra[ra.length - 96][1] : 0;
      const mb = rb.length > 96 ? (rb[rb.length - 1][1] - rb[rb.length - 96][1]) / rb[rb.length - 96][1] : 0;
      return ma - mb;
    });

  for (const id of [...bullish, ...bearish]) {
    if (Object.keys(positions).length >= XEPTON_MAX_POSITIONS) break;
    const side = signals[id] === 'bull' ? 'long' : 'short';
    const marginBudget = Math.min(cash, equity * XEPTON_ALLOC);
    if (marginBudget < 50) continue;
    const notional = marginBudget * XEPTON_LEVERAGE;
    const fee = notional * XEPTON_FEE;
    if (marginBudget + fee > cash) continue;

    const price = quote[id].inr;
    const qtyAbs = notional / price;
    const qty = side === 'long' ? qtyAbs : -qtyAbs;

    cash -= marginBudget + fee;
    positions[id] = {
      side,
      qty,
      entryPriceInr: price,
      marginInr: marginBudget,
      leverage: XEPTON_LEVERAGE,
      openedAt: now,
    };
    equity = valuePositions(positions);
    fills.push({
      symbol: COIN_META[id].symbol,
      side: side === 'long' ? 'BUY' : 'SHORT',
      qty,
      priceUsd: quote[id].usd,
      priceInr: price,
      valueInr: Math.abs(qty) * price,
      feeInr: fee,
      cashAfter: cash,
      equityAfter: equity,
      reason:
        side === 'long'
          ? '2h average above 8h: opened long with leverage'
          : '2h average below 8h: opened short with leverage',
    });
  }

  state.cash = cash;
  state.positions = positions;
  state.peak = Math.max(state.peak, equity);
  state.trades += fills.length;

  await xSave(env, state);
  for (const fill of fills) await xRecord(env, { ...fill, ts: now });

  return state;
}

async function buildXepton(env) {
  const state = await xeptonTick(env).catch(() => null);
  const book = state || (await xLoad(env));

  const [prices, fx, trades] = await Promise.all([
    snapshot('prices', 45, fetchPrices, env),
    snapshot('fx', 6 * 3600, fetchFx, env),
    xRecentTrades(env, 10),
  ]);

  const rate = fx.body && Number.isFinite(fx.body.rate) ? fx.body.rate : 87;
  const priceTable = (prices.body && prices.body.prices) || {};

  const positions = Object.entries(book.positions).map(([id, pos]) => {
    const usd = Number.isFinite(priceTable[id])
      ? priceTable[id]
      : pos.entryPriceInr / rate;
    const priceInr = usd * rate;
    const valueInr = Math.abs(pos.qty) * priceInr;
    const pnlInr = pos.qty * (priceInr - pos.entryPriceInr);
    const marginInr = Number.isFinite(pos.marginInr)
      ? pos.marginInr
      : Math.abs(pos.qty * pos.entryPriceInr) / (pos.leverage || 1);
    return {
      id,
      symbol: (COIN_META[id] || {}).symbol || id.toUpperCase(),
      name: (COIN_META[id] || {}).name || id,
      side: pos.side || (pos.qty >= 0 ? 'long' : 'short'),
      leverage: pos.leverage || 1,
      qty: pos.qty,
      entryPriceInr: pos.entryPriceInr,
      marginInr,
      priceUsd: usd,
      priceInr,
      valueInr,
      pnlInr,
      pnlPct: marginInr ? (pnlInr / marginInr) * 100 : null,
      openedAt: pos.openedAt || null,
    };
  });

  const marginLocked = positions.reduce((sum, p) => sum + (p.marginInr || 0), 0);
  const unrealized = positions.reduce((sum, p) => sum + (p.pnlInr || 0), 0);
  const exposure = positions.reduce((sum, p) => sum + (p.valueInr || 0), 0);
  const equity = book.cash + marginLocked + unrealized;
  const pnl = equity - book.startValue;

  return {
    bot: {
      name: 'Xepton',
      strategy: 'long/short with 2x leverage on 2h/8h trend signals, 0.1% fee, max 3 positions',
      currency: 'INR',
      simulated: true,
    },
    startValue: book.startValue,
    goal: XEPTON_GOAL,
    startedAt: book.startAt,
    equity,
    cash: book.cash,
    invested: marginLocked,
    exposure,
    pnl,
    pnlPct: book.startValue ? (pnl / book.startValue) * 100 : 0,
    peak: book.peak,
    progressPct: Math.max(
      0,
      Math.min(100, ((equity - book.startValue) / (XEPTON_GOAL - book.startValue)) * 100)
    ),
    positions,
    trades,
    totalTrades: book.trades,
    usdInr: rate,
    pricesUpdatedAt: (prices.body && prices.body.updatedAt) || 0,
    nextTickInMs: Math.max(0, XEPTON_TICK_MS - (Date.now() - book.lastTick)),
    updatedAt: Date.now(),
  };
}

/* ----------------------------- visitor count ----------------------------- */

/**
 * One row per device id in D1. POST records the device and returns the total,
 * GET only returns the total. Without a DB binding the client falls back to a
 * local count, so this answers 503 instead of failing the page.
 */
async function visitCount(env, id) {
  if (!env || !env.DB) return null;
  await env.DB.prepare(
    'CREATE TABLE IF NOT EXISTS visits (id TEXT PRIMARY KEY, first_seen INTEGER NOT NULL)'
  ).run();
  if (id) {
    await env.DB.prepare('INSERT OR IGNORE INTO visits (id, first_seen) VALUES (?1, ?2)')
      .bind(String(id).slice(0, 80), Date.now())
      .run();
  }
  const row = await env.DB.prepare('SELECT COUNT(*) AS total FROM visits').first();
  if (!row) return null;
  return Number(row.total) || 0;
}

/* -------------------------------- routes -------------------------------- */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    try {
      if (url.pathname === '/api/markets') {
        const markets = await buildMarkets(env);
        if (!markets) return json({ error: 'upstream_unavailable' }, 503);
        return json(markets, 200, { 'cache-control': 'public, max-age=20' });
      }

      if (url.pathname === '/api/bitcoin') {
        const bitcoin = await snapshot('bitcoin', 40, fetchBitcoin, env);
        if (!bitcoin.body) {
          return json({ error: 'upstream_unavailable', message: bitcoin.warning }, 503);
        }
        return json(
          bitcoin.stale ? { ...bitcoin.body, stale: true, warning: bitcoin.warning } : bitcoin.body,
          200,
          { 'cache-control': 'public, max-age=15' }
        );
      }

      if (url.pathname === '/api/xepton') {
        const data = await buildXepton(env);
        return json(data, 200, { 'cache-control': 'no-store' });
      }

      if (url.pathname === '/ai' || url.pathname === '/ai/' || url.pathname === '/xepton') {
        if (env && env.ASSETS) {
          // the asset host serves public/ai.html at the clean path /ai
          const page = new URL('/ai', url.origin);
          const response = await env.ASSETS.fetch(
            new Request(page, { method: 'GET', headers: request.headers })
          );
          if (response.ok) return response;
        }
        return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
      }

      if (url.pathname === '/api/visit') {
        let id = null;
        if (request.method === 'POST') {
          try {
            const body = await request.json();
            id = body && body.id ? String(body.id) : null;
          } catch (_) {
            id = null;
          }
        }
        let count = null;
        try {
          count = await visitCount(env, id);
        } catch (_) {
          count = null;
        }
        if (count === null) return json({ error: 'counter_unavailable' }, 503);
        return json({ count }, 200, { 'cache-control': 'no-store' });
      }

      if (url.pathname.startsWith('/api/')) return json({ error: 'not_found' }, 404);

      if (env && env.ASSETS) return await env.ASSETS.fetch(request);
      return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
    } catch (err) {
      return json({ error: 'worker_error', message: String((err && err.message) || err) }, 500);
    }
  },
};
