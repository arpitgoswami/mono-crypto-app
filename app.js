/* MONO / TERMINAL — client */

const COINS = [
  { id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin' },
  { id: 'ethereum', symbol: 'ETH', name: 'Ethereum' },
  { id: 'binancecoin', symbol: 'BNB', name: 'BNB' },
  { id: 'tether', symbol: 'USDT', name: 'Tether' },
  { id: 'binance-usd', symbol: 'BUSD', name: 'Binance USD' },
];

const POLL_MS = 30000;
const API_BASE = 'https://mono-terminal-crypto-tracker-q7kuvk.freebuff.site';
const BLOCK_TARGET_MS = 10 * 60 * 1000;
const EPOCH_BLOCKS = 210000;

const state = {
  markets: null,
  bitcoin: null,
  selected: 'bitcoin',
  marketsAt: 0,
  btcAt: 0,
  online: false,
  stale: false,
  chartGeo: null,
  hoverIndex: null,
};

const el = {
  status: document.getElementById('status'),
  statusText: document.getElementById('status-text'),
  ist: document.getElementById('ist-clock'),
  cards: document.getElementById('cards'),
  metrics: document.getElementById('metrics'),
  marketsUpdated: document.getElementById('markets-updated'),
  tabs: document.getElementById('tabs'),
  chartName: document.getElementById('chart-name'),
  chartPrice: document.getElementById('chart-price'),
  chartChange: document.getElementById('chart-change'),
  chartHigh: document.getElementById('chart-high'),
  chartLow: document.getElementById('chart-low'),
  chartSource: document.getElementById('chart-source'),
  chart: document.getElementById('chart'),
  chartTip: document.getElementById('chart-tip'),
  chartNote: document.getElementById('chart-note'),
  blockHeight: document.getElementById('block-height'),
  blockAgo: document.getElementById('block-ago'),
  nextBlock: document.getElementById('next-block'),
  blockProgress: document.getElementById('block-progress'),
  blockProgressLabel: document.getElementById('block-progress-label'),
  clockGrid: document.getElementById('clock-grid'),
  btcUpdated: document.getElementById('btc-updated'),
  chainPill: document.getElementById('chain-pill'),
  halvingLabel: document.getElementById('halving-label'),
  halvingProgress: document.getElementById('halving-progress'),
};

/* ---------- formatting ---------- */

function fmtUsd(value) {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  const digits = abs >= 1 ? 2 : abs >= 0.01 ? 4 : 6;
  return (
    '$' +
    value.toLocaleString('en-US', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })
  );
}

function fmtUsdAxis(value) {
  if (!Number.isFinite(value)) return '';
  const abs = Math.abs(value);
  if (abs >= 1000) return '$' + Math.round(value).toLocaleString('en-US');
  if (abs >= 1) return '$' + value.toFixed(2);
  return '$' + value.toFixed(4);
}

function fmtBigUsd(value) {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 1e12) return '$' + (value / 1e12).toFixed(2) + 'T';
  if (abs >= 1e9) return '$' + (value / 1e9).toFixed(2) + 'B';
  if (abs >= 1e6) return '$' + (value / 1e6).toFixed(1) + 'M';
  return '$' + Math.round(value).toLocaleString('en-US');
}

function fmtCompactUsd(value) {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 1000) return '$' + Math.round(value).toLocaleString('en-US');
  return fmtUsd(value);
}

function fmtInt(value) {
  if (!Number.isFinite(value)) return '—';
  return Math.round(value).toLocaleString('en-US');
}

function fmtPct(value) {
  if (!Number.isFinite(value)) return '—';
  const arrow = value >= 0 ? '▲' : '▼';
  return `${arrow} ${Math.abs(value).toFixed(2)}%`;
}

function pctClass(value) {
  if (!Number.isFinite(value)) return '';
  return value >= 0 ? 'up' : 'down';
}

function fmtDuration(ms) {
  if (!Number.isFinite(ms)) return '—';
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function fmtDate(ms) {
  if (!Number.isFinite(ms)) return '—';
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function fmtMonthYear(ms) {
  if (!Number.isFinite(ms)) return '—';
  return new Date(ms).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

function ago(ms) {
  const secs = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (secs < 5) return 'just now';
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.floor(secs / 60);
  return `${mins}m ago`;
}

function seriesChange(values) {
  if (!Array.isArray(values) || values.length < 2) return null;
  const first = values[0];
  const last = values[values.length - 1];
  if (!(first > 0)) return null;
  return ((last - first) / first) * 100;
}

/* ---------- data ---------- */

async function getJson(path) {
  const res = await fetch(path, { cache: 'no-store', headers: { accept: 'application/json' } });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error((body && body.message) || `HTTP ${res.status}`);
  if (!body) throw new Error('empty response');
  return body;
}

async function poll() {
  if (document.hidden) return;
  try {
    const [markets, bitcoin] = await Promise.all([getJson(`${API_BASE}/api/markets`), getJson(`${API_BASE}/api/bitcoin`)]);

    if (markets && Array.isArray(markets.coins) && markets.coins.length) {
      state.markets = markets;
      state.marketsAt = Date.now();
      state.stale = Boolean(markets.stale);
      state.online = true;
      renderQuotes();
      renderMetrics();
      renderChartMeta();
      drawChart();
    }

    if (bitcoin && Number.isFinite(bitcoin.height)) {
      state.bitcoin = bitcoin;
      state.btcAt = Date.now();
      renderChain();
    }
  } catch (err) {
    state.online = false;
    updateStatus();
    if (!state.markets) {
      el.marketsUpdated.textContent = 'prices unavailable — retrying';
    }
  }
  updateStatus();
}

/* ---------- render: status ---------- */

function updateStatus() {
  const cls = !state.online ? 'status is-offline' : state.stale ? 'status is-stale' : 'status';
  el.status.className = cls;
  el.statusText.textContent = !state.online
    ? state.markets
      ? 'OFFLINE'
      : 'CONNECTING'
    : state.stale
      ? 'CACHED'
      : 'LIVE';
}

/* ---------- render: quote tiles ---------- */

function sparkSvg(values, dir) {
  if (!Array.isArray(values) || values.length < 3) return '';
  const dirClass = dir ? ` ${dir}` : '';
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const step = 100 / (values.length - 1);
  let d = '';
  for (let i = 0; i < values.length; i += 1) {
    const x = i * step;
    const y = 27 - ((values[i] - min) / span) * 24;
    d += `${i === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`;
  }
  const area = `${d} L100,30 L0,30 Z`;
  return (
    '<svg viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">' +
    `<path class="spark-area${dirClass}" d="${area}"></path>` +
    `<path class="spark-line${dirClass}" d="${d}" vector-effect="non-scaling-stroke"></path>` +
    '</svg>'
  );
}

function renderQuotes() {
  const coins = (state.markets && state.markets.coins) || [];
  el.cards.innerHTML = COINS.map((meta) => {
    const coin = coins.find((c) => c.id === meta.id);
    if (!coin) {
      return `<div class="quote"><div class="quote-top"><span class="sym">${meta.symbol}</span></div>
        <div class="quote-price">—</div><div class="quote-chg"><span class="coin-name">no data</span></div></div>`;
    }
    const week = seriesChange(coin.spark);
    const active = state.selected === coin.id;
    return `
      <button type="button" class="quote${active ? ' is-active' : ''}"
              data-id="${coin.id}" aria-pressed="${active}">
        <div class="quote-top">
          <span class="sym">${meta.symbol}</span>
          <span class="quote-chg ${pctClass(coin.change24h)}">${fmtPct(coin.change24h)}</span>
        </div>
        <div class="quote-price">${fmtUsd(coin.price)}</div>
        <div class="spark">${sparkSvg(coin.spark, pctClass(week))}</div>
        <div class="quote-foot">
          <span class="label">7d</span>
          <span class="${pctClass(week)}">${fmtPct(week)}</span>
        </div>
      </button>`;
  }).join('');

  el.marketsUpdated.textContent = state.markets
    ? `updated ${ago(state.marketsAt)} · ${coins.length} assets`
    : 'fetching prices…';
}

/* ---------- render: market indicators ---------- */

function metricCell(label, value, tag, sub, extra = '') {
  return `<div class="metric">
    <span class="label">${label}</span>
    <div class="metric-row">
      <span class="metric-value">${value}</span>
      ${tag ? `<span class="metric-tag">${tag}</span>` : ''}
    </div>
    ${extra}
    ${sub ? `<span class="metric-sub">${sub}</span>` : ''}
  </div>`;
}

function renderMetrics() {
  if (!el.metrics) return;
  const markets = state.markets;
  if (!markets) return;

  const m = markets.metrics || {};
  const coins = markets.coins || [];

  const moves = coins.map((c) => c.change24h).filter((v) => Number.isFinite(v));
  const up = moves.filter((v) => v > 0).length;
  const down = moves.filter((v) => v < 0).length;
  const avgMove = moves.length
    ? moves.reduce((sum, v) => sum + Math.abs(v), 0) / moves.length
    : null;

  const fg = m.fearGreed || null;
  const fgValue = fg && Number.isFinite(fg.value) ? fg.value : null;
  const fgTone = fgValue == null ? '' : fgValue >= 55 ? 'up' : fgValue <= 45 ? 'down' : '';
  const gauge =
    fgValue == null
      ? ''
      : `<div class="gauge" aria-hidden="true"><span class="${fgTone}" style="width:${Math.max(
          2,
          Math.min(100, fgValue)
        )}%"></span></div>`;

  el.metrics.innerHTML = [
    metricCell(
      'Fear & Greed',
      fgValue == null ? '—' : String(Math.round(fgValue)),
      fg ? fg.label : 'unavailable',
      'sentiment · 0–100',
      gauge
    ),
    metricCell(
      '24h volume',
      fmtBigUsd(m.volume24hUsd),
      '',
      'tracked pairs · Coinbase'
    ),
    metricCell('DeFi liquidity', fmtBigUsd(m.tvlUsd), '', 'total TVL · all chains'),
    metricCell(
      'Market breadth',
      `${up} / ${coins.length} up`,
      '',
      `${down} down · ${coins.length - up - down} flat`
    ),
    metricCell(
      'Avg 24h move',
      Number.isFinite(avgMove) ? `${avgMove.toFixed(2)}%` : '—',
      '',
      'absolute · 5 assets'
    ),
  ].join('');
}

function renderTabs() {
  el.tabs.innerHTML = COINS.map(
    (c) =>
      `<button type="button" class="tab" role="tab" data-id="${c.id}" aria-selected="${
        state.selected === c.id
      }">${c.symbol}</button>`
  ).join('');
}

function selectCoin(id) {
  if (!COINS.some((c) => c.id === id)) return;
  state.selected = id;
  state.hoverIndex = null;
  el.chartTip.hidden = true;

  el.tabs.querySelectorAll('.tab').forEach((tab) => {
    tab.setAttribute('aria-selected', String(tab.dataset.id === id));
  });
  el.cards.querySelectorAll('.quote').forEach((card) => {
    const active = card.dataset.id === id;
    card.classList.toggle('is-active', active);
    card.setAttribute('aria-pressed', String(active));
  });

  renderChartMeta();
  drawChart();
}

function currentCoin() {
  if (!state.markets) return null;
  return state.markets.coins.find((c) => c.id === state.selected) || null;
}

function renderChartMeta() {
  const coin = currentCoin();
  const meta = COINS.find((c) => c.id === state.selected);
  el.chartName.textContent = `${meta ? meta.name : '—'} / USD`;
  el.chartSource.textContent = (state.markets && state.markets.source) || '—';
  if (!coin) return;

  el.chartPrice.textContent = fmtUsd(coin.price);

  const change = seriesChange(coin.spark);
  el.chartChange.textContent = fmtPct(change);
  el.chartChange.className = pctClass(change);

  el.chartHigh.textContent = fmtCompactUsd(coin.high24h);
  el.chartLow.textContent = fmtCompactUsd(coin.low24h);
  el.chartName.title = `${meta ? meta.name : ''} price, last 7 days`;
}

/* ---------- render: canvas chart ---------- */

function chartGeometry() {
  const canvas = el.chart;
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(280, Math.round(rect.width || canvas.parentElement.clientWidth || 640));
  const height = Math.round(rect.height || 300);
  return { width, height, pad: { left: 68, right: 14, top: 14, bottom: 26 } };
}

function drawChart() {
  const coin = currentCoin();
  const canvas = el.chart;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const { width, height, pad } = chartGeometry();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const values = (coin && coin.spark) || [];
  if (values.length < 3) {
    ctx.fillStyle = '#4a4a4a';
    ctx.font = '11px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('waiting for chart data…', width / 2, height / 2);
    state.chartGeo = null;
    return;
  }

  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  let min = Math.min(...values);
  let max = Math.max(...values);
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const headroom = (max - min) * 0.12;
  min -= headroom;
  max += headroom;

  const xAt = (i) => pad.left + (i / (values.length - 1)) * plotW;
  const yAt = (v) => pad.top + plotH - ((v - min) / (max - min)) * plotH;

  // horizontal grid + price labels
  const lines = 4;
  ctx.font = '10px "JetBrains Mono", monospace';
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= lines; i += 1) {
    const y = pad.top + (plotH / lines) * i;
    const value = max - ((max - min) / lines) * i;
    ctx.strokeStyle = '#171717';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.left, Math.round(y) + 0.5);
    ctx.lineTo(width - pad.right, Math.round(y) + 0.5);
    ctx.stroke();

    ctx.fillStyle = '#5c5c5c';
    ctx.textAlign = 'right';
    ctx.fillText(fmtUsdAxis(value), pad.left - 10, y);
  }

  // x labels, derived from the real span of the series
  const now = (state.markets && state.markets.pricesUpdatedAt) || state.marketsAt || Date.now();
  const spanMs = coin && coin.spanMs > 0 ? coin.spanMs : 7 * 24 * 3600 * 1000;
  const stepMs = spanMs / (values.length - 1);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#4a4a4a';
  const ticks = 4;
  for (let i = 0; i <= ticks; i += 1) {
    const idx = Math.round(((values.length - 1) / ticks) * i);
    const x = xAt(idx);
    const stamp = now - (values.length - 1 - idx) * stepMs;
    ctx.textAlign = i === 0 ? 'left' : i === ticks ? 'right' : 'center';
    ctx.fillText(fmtDate(stamp), x, height - pad.bottom + 14);
  }

  // green when the asset is up over the window, red when down
  const trend = seriesChange(values);
  const accent = trend == null ? '#f5f5f5' : trend >= 0 ? '#3ddc84' : '#ff5c5c';
  const areaTop = trend == null
    ? 'rgba(255,255,255,0.16)'
    : trend >= 0
      ? 'rgba(61,220,132,0.20)'
      : 'rgba(255,92,92,0.20)';

  // area fill
  const gradient = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
  gradient.addColorStop(0, areaTop);
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.beginPath();
  ctx.moveTo(xAt(0), yAt(values[0]));
  for (let i = 1; i < values.length; i += 1) ctx.lineTo(xAt(i), yAt(values[i]));
  ctx.lineTo(xAt(values.length - 1), pad.top + plotH);
  ctx.lineTo(xAt(0), pad.top + plotH);
  ctx.closePath();
  ctx.fillStyle = gradient;
  ctx.fill();

  // line
  ctx.beginPath();
  ctx.moveTo(xAt(0), yAt(values[0]));
  for (let i = 1; i < values.length; i += 1) ctx.lineTo(xAt(i), yAt(values[i]));
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.5;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // last point marker
  const lastX = xAt(values.length - 1);
  const lastY = yAt(values[values.length - 1]);
  ctx.beginPath();
  ctx.arc(lastX, lastY, 2.6, 0, Math.PI * 2);
  ctx.fillStyle = accent;
  ctx.fill();

  ctx.strokeStyle = '#262626';
  ctx.beginPath();
  ctx.moveTo(pad.left, pad.top);
  ctx.lineTo(pad.left, pad.top + plotH);
  ctx.stroke();

  state.chartGeo = {
    width,
    height,
    pad,
    plotW,
    plotH,
    min,
    max,
    values,
    stepMs,
    xAt,
    yAt,
    accent,
    now: Date.now(),
  };

  if (state.hoverIndex != null) drawCrosshair(ctx);
}

function drawCrosshair(ctx) {
  const geo = state.chartGeo;
  if (!geo) return;
  const i = Math.min(geo.values.length - 1, Math.max(0, state.hoverIndex));
  const x = geo.xAt(i);
  const y = geo.yAt(geo.values[i]);

  ctx.save();
  ctx.strokeStyle = '#3a3a3a';
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(Math.round(x) + 0.5, geo.pad.top);
  ctx.lineTo(Math.round(x) + 0.5, geo.pad.top + geo.plotH);
  ctx.stroke();
  ctx.restore();

  ctx.beginPath();
  ctx.arc(x, y, 3.4, 0, Math.PI * 2);
  ctx.fillStyle = '#000000';
  ctx.fill();
  ctx.strokeStyle = geo.accent || '#ffffff';
  ctx.lineWidth = 1.4;
  ctx.stroke();
}

function handleChartMove(event) {
  const geo = state.chartGeo;
  if (!geo) return;
  const rect = el.chart.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const ratio = (x - geo.pad.left) / geo.plotW;
  const index = Math.round(ratio * (geo.values.length - 1));

  if (index < 0 || index > geo.values.length - 1 || !Number.isFinite(index)) {
    handleChartLeave();
    return;
  }

  state.hoverIndex = index;
  drawChart();
  drawCrosshair(el.chart.getContext('2d'));

  const stamp = geo.now - (geo.values.length - 1 - index) * geo.stepMs;
  const when = new Date(stamp).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  el.chartTip.innerHTML = `<b>${fmtUsd(geo.values[index])}</b><br>${when}`;
  el.chartTip.hidden = false;
  const tipHalf = el.chartTip.offsetWidth / 2;
  const left = Math.min(Math.max(x, tipHalf + 4), rect.width - tipHalf - 4);
  const top = Math.max(26, geo.yAt(geo.values[index]) - 10);
  el.chartTip.style.left = `${left}px`;
  el.chartTip.style.top = `${top}px`;
}

function handleChartLeave() {
  if (state.hoverIndex == null) return;
  state.hoverIndex = null;
  el.chartTip.hidden = true;
  drawChart();
}

/* ---------- render: bitcoin chain panel ---------- */

function stat(label, value, sub) {
  return `<div class="stat"><span class="label">${label}</span>
    <span class="stat-value">${value}</span>
    ${sub ? `<span class="stat-sub">${sub}</span>` : ''}</div>`;
}

function renderChain() {
  const b = state.bitcoin;
  if (!b) return;

  el.blockHeight.textContent = fmtInt(b.height);
  el.btcUpdated.textContent = `block data ${ago(state.btcAt)}`;

  const reward = Number.isFinite(b.reward) ? `${b.reward} BTC` : '—';
  const epoch = Number.isFinite(b.epoch) ? `epoch ${b.epoch + 1}` : '';
  const difficulty = Number.isFinite(b.difficulty)
    ? `${(b.difficulty / 1e12).toFixed(2)} T`
    : '—';
  const avgBlock = Number.isFinite(b.avgBlockTimeMsg)
    ? `${(b.avgBlockTimeMsg / 60000).toFixed(1)} min`
    : '—';

  const retarget = b.retarget || {};
  const retargetValue = Number.isFinite(retarget.difficultyChange)
    ? `${retarget.difficultyChange >= 0 ? '+' : ''}${retarget.difficultyChange.toFixed(2)}%`
    : 'pending';
  const retargetSub = Number.isFinite(retarget.remainingBlocks)
    ? `in ${fmtInt(retarget.remainingBlocks)} blocks · ${fmtDate(retarget.estimatedRetargetDate)}`
    : '';

  el.clockGrid.innerHTML = [
    stat('Block reward', reward, epoch),
    stat('Avg block time', avgBlock, 'retarget window'),
    stat('Difficulty', difficulty, 'network'),
    stat('Next difficulty', retargetValue, retargetSub),
    stat('Halving height', fmtInt(b.nextHalvingHeight), `≈ ${fmtMonthYear(b.halvingEstimate)}`),
    stat(
      'Last block txs',
      b.txCount ? fmtInt(b.txCount) : '—',
      b.blockHash ? `hash …${b.blockHash}` : ''
    ),
  ].join('');

  // halving progress within the current epoch
  const intoEpoch = Number.isFinite(b.height) ? b.height % EPOCH_BLOCKS : null;
  if (intoEpoch != null) {
    const pct = Math.min(1, Math.max(0, intoEpoch / EPOCH_BLOCKS));
    el.halvingProgress.style.width = `${(pct * 100).toFixed(1)}%`;
    el.halvingLabel.textContent = `${fmtInt(b.blocksToHalving)} blocks to go`;
    el.chainPill.textContent = `epoch ${(b.epoch || 0) + 1}`;
  }

  tickClock();
}

function tickClock() {
  const b = state.bitcoin;
  const now = Date.now();

  el.ist.textContent = `${new Date(now).toLocaleTimeString('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
  })} IST`;

  if (!b) return;

  const blockTime = b.blockTime;
  if (Number.isFinite(blockTime)) {
    const elapsed = Math.max(0, now - blockTime);
    const stale = now - state.btcAt > 120000;
    el.blockAgo.textContent = stale
      ? `${fmtDuration(elapsed)} since block ${fmtInt(b.height)} · reconnecting`
      : `${fmtDuration(elapsed)} since block ${fmtInt(b.height)} went out`;

    const remaining = BLOCK_TARGET_MS - elapsed;
    el.nextBlock.textContent =
      remaining >= 0 ? `~${fmtDuration(remaining)}` : `+${fmtDuration(-remaining)} late`;

    const progress = Math.min(1, elapsed / BLOCK_TARGET_MS);
    el.blockProgress.style.width = `${(progress * 100).toFixed(1)}%`;
    el.blockProgressLabel.textContent =
      progress >= 1
        ? 'past the 10 minute average'
        : `${Math.round(progress * 100)}% of 10 min average`;
  }

  if (state.markets) {
    el.marketsUpdated.textContent = state.online
      ? `updated ${ago(state.marketsAt)} · ${state.markets.coins.length} assets`
      : `last data ${ago(state.marketsAt)} · reconnecting`;
  }
  if (state.btcAt) el.btcUpdated.textContent = `block data ${ago(state.btcAt)}`;
}

/* ---------- events ---------- */

el.cards.addEventListener('click', (event) => {
  const card = event.target.closest('.quote[data-id]');
  if (card) selectCoin(card.dataset.id);
});

el.tabs.addEventListener('click', (event) => {
  const tab = event.target.closest('.tab[data-id]');
  if (tab) selectCoin(tab.dataset.id);
});

el.chart.addEventListener('mousemove', handleChartMove);
el.chart.addEventListener('mouseleave', handleChartLeave);
el.chart.addEventListener('touchmove', (event) => {
  if (event.touches.length === 1) handleChartMove(event.touches[0]);
}, { passive: true });
el.chart.addEventListener('touchend', handleChartLeave);

if ('ResizeObserver' in window) {
  const observer = new ResizeObserver(() => drawChart());
  observer.observe(el.chart.parentElement);
} else {
  window.addEventListener('resize', drawChart);
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) poll();
});

/* ---------- 8-bit bitcoin ---------- */

function drawBtc8() {
  const canvas = document.getElementById('btc8');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const grid = [
    [0, 0, 1, 1, 1, 0, 0, 0],
    [0, 1, 0, 0, 0, 1, 0, 0],
    [1, 0, 0, 0, 0, 0, 1, 0],
    [1, 0, 0, 1, 0, 0, 1, 0],
    [1, 0, 0, 1, 0, 0, 1, 0],
    [0, 1, 0, 0, 0, 1, 0, 0],
    [0, 0, 1, 1, 1, 0, 0, 0],
    [0, 0, 0, 1, 0, 0, 0, 0],
  ];
  const scale = 4;
  ctx.clearRect(0, 0, 32, 32);
  ctx.fillStyle = '#f5f5f5';
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      if (grid[y][x]) ctx.fillRect(x * scale, y * scale, scale, scale);
    }
  }
}

/* ---------- boot ---------- */

renderTabs();
renderChartMeta();
drawBtc8();
poll();
setInterval(tickClock, 1000);
setInterval(poll, POLL_MS);

/* ---------- visitor counter ---------- */
(function recordVisit() {
  const key = 'mono-visitor-id';
  let id = null;
  try { id = localStorage.getItem(key); } catch (_) { id = null; }
  if (!id) {
    id = (crypto && crypto.randomUUID) ? crypto.randomUUID() : `v-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try { localStorage.setItem(key, id); } catch (_) { /* ignore */ }
  }
  fetch(`${API_BASE}/api/visit`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  }).catch(() => { /* offline: ignore */ });
})();
