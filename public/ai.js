/* Xepton — paper trading page client */

const POLL_MS = 15000;
/* GitHub Pages runs on another host, so it asks the deployed API. */
const API_BASE = location.hostname.endsWith('github.io')
  ? 'https://mono-terminal-crypto-tracker-q7kuvk.freebuff.site'
  : '';

const el = {
  status: document.getElementById('status'),
  statusText: document.getElementById('status-text'),
  ist: document.getElementById('ist-clock'),
  started: document.getElementById('started'),
  nextCheck: document.getElementById('next-check'),
  equity: document.getElementById('equity'),
  pnl: document.getElementById('pnl'),
  goalPct: document.getElementById('goal-pct'),
  goalBar: document.getElementById('goal-bar'),
  goalLeft: document.getElementById('goal-left'),
  stats: document.getElementById('ai-stats'),
  positionsTable: document.getElementById('positions-table'),
  positionsNote: document.getElementById('positions-note'),
  tradesTable: document.getElementById('trades-table'),
  tradesNote: document.getElementById('trades-note'),
  pfSvg: document.getElementById('pf-svg'),
  pfPnl: document.getElementById('pf-pnl'),
  pfFrom: document.getElementById('pf-from'),
  pfTo: document.getElementById('pf-to'),
};

/* ---------- formatting ---------- */

function inr(value, digits = 2) {
  if (!Number.isFinite(value)) return '—';
  return (
    '₹' +
    value.toLocaleString('en-IN', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })
  );
}

function inrCompact(value) {
  if (!Number.isFinite(value)) return '—';
  return inr(value, Math.abs(value) >= 1000 ? 0 : 2);
}

function pct(value) {
  if (!Number.isFinite(value)) return '—';
  return `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(2)}%`;
}

function tone(value) {
  if (!Number.isFinite(value) || value === 0) return '';
  return value > 0 ? 'up' : 'down';
}

function fmtTime(ts) {
  if (!Number.isFinite(ts)) return '—';
  return new Date(ts).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function fmtDate(ts) {
  if (!Number.isFinite(ts)) return '—';
  return new Date(ts).toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function qty(value) {
  if (!Number.isFinite(value)) return '—';
  return value.toLocaleString('en-IN', { maximumFractionDigits: 6 });
}

/* ---------- render ---------- */

function renderStats(data) {
  const cells = [
    ['Cash', inrCompact(data.cash), 'available'],
    ['Margin', inrCompact(data.invested), `${data.positions.length} open`],
    ['Exposure', inrCompact(data.exposure), `${data.usdInr.toFixed(0)} USD/INR`],
    ['Trades', String(data.totalTrades), 'filled'],
  ];
  el.stats.innerHTML = cells
    .map(
      ([label, value, sub]) =>
        `<div class="ai-stat"><span class="label">${label}</span>
         <span class="ai-stat-value">${value}</span>
         <span class="ai-stat-sub">${sub}</span></div>`
    )
    .join('');
}

function renderPositions(data) {
  const rows = data.positions || [];
  el.positionsNote.textContent = rows.length
    ? `${rows.length} position${rows.length > 1 ? 's' : ''} · USD/INR ${data.usdInr.toFixed(2)}`
    : `USD/INR ${data.usdInr.toFixed(2)}`;

  const head = `<thead><tr>
      <th>Asset</th><th>Side</th><th>Qty</th><th class="hide-sm">Entry</th><th>Price</th><th>Value</th><th>P&amp;L</th>
    </tr></thead>`;

  const body = rows.length
    ? rows
        .map(
          (p) => {
            const side = (p.side || 'long').toUpperCase();
            const badge =
              p.side === 'long'
                ? 'buy'
                : p.side === 'short'
                  ? 'short'
                  : 'sell';
            return `<tr>
          <td><span class="asset-cell"><span class="asset-sym">${p.symbol}</span><span class="asset-name">${p.name}</span></span></td>
          <td><span class="side-badge ${badge}">${side} ${p.leverage || 1}x</span></td>
          <td>${qty(Math.abs(p.qty))}</td>
          <td class="hide-sm">${inr(p.entryPriceInr)}</td>
          <td>${inr(p.priceInr)}</td>
          <td>${inr(p.valueInr)}</td>
          <td class="${tone(p.pnlInr)}">${inr(p.pnlInr)}<br><span class="asset-name">${pct(p.pnlPct)}</span></td>
        </tr>`;
          }
        )
        .join('')
    : `<tr class="empty-row"><td colspan="7">All in cash — Xepton is holding, waiting for a signal.</td></tr>`;

  el.positionsTable.innerHTML = head + `<tbody>${body}</tbody>`;
}

function shortReason(reason) {
  if (!reason) return '—';
  if (/opened long/i.test(reason)) return 'long · 2h > 8h';
  if (/opened short/i.test(reason)) return 'short · 2h < 8h';
  if (/trend turned/i.test(reason)) return 'trend flip';
  return reason;
}

function renderTrades(data) {
  const rows = data.trades || [];
  el.tradesNote.textContent = rows.length ? `latest ${rows.length}` : 'none yet';

  const head = `<thead><tr>
      <th>Time (IST)</th><th>Side</th><th>Asset</th><th class="hide-sm">Qty</th><th>Price</th><th>Value</th><th class="hide-sm">Why</th>
    </tr></thead>`;

  const body = rows.length
    ? rows
        .map(
          (t) => `<tr>
          <td>${fmtTime(t.ts)}</td>
          <td><span class="side-badge ${
            t.side === 'BUY' || t.side === 'COVER' ? 'buy' : 'short'
          }">${t.side}</span></td>
          <td>${t.symbol}</td>
          <td class="hide-sm">${qty(t.qty)}</td>
          <td>${inr(t.priceInr)}</td>
          <td>${inr(t.valueInr)}</td>
          <td class="reason-cell hide-sm">${shortReason(t.reason)}</td>
        </tr>`
        )
        .join('')
    : `<tr class="empty-row"><td colspan="7">No trades yet — Xepton is waiting for a trend signal, so it sits in cash.</td></tr>`;

  el.tradesTable.innerHTML = head + `<tbody>${body}</tbody>`;
}

function renderPortfolioChart(data) {
  const svg = el.pfSvg;
  if (!svg) return;

  const rawHistory =
    Array.isArray(data.history) && data.history.length
      ? data.history
      : (Array.isArray(data.trades) ? data.trades.slice().reverse().map((t) => [t.ts, t.equityAfter]) : []);

  const series = rawHistory
    .map((p) => [Number(p[0]), Number(p[1])])
    .filter(([t, v]) => Number.isFinite(t) && Number.isFinite(v));

  if (series.length < 2) {
    svg.innerHTML = '';
    if (el.pfPnl) el.pfPnl.textContent = 'collecting…';
    return;
  }

  const start = Number.isFinite(data.startValue) ? data.startValue : series[0][1];
  const values = series.map((p) => p[1]).concat(start);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = Math.max((max - min) * 0.18, Math.abs(max) * 0.0015, 1);
  const lo = min - pad;
  const hi = max + pad;
  const W = 1000;
  const H = 240;
  const t0 = series[0][0];
  const span = Math.max(1, series[series.length - 1][0] - t0);
  const x = (t) => ((t - t0) / span) * W;
  const y = (v) => H - ((v - lo) / Math.max(1e-9, hi - lo)) * H;

  let line = '';
  series.forEach(([t, v], i) => {
    line += `${i ? 'L' : 'M'}${x(t).toFixed(1)} ${y(v).toFixed(1)}`;
  });

  const zero = y(start).toFixed(1);
  const area = `${line} L${W} ${H} L0 ${H} Z`;

  svg.innerHTML = `
    <defs>
      <clipPath id="pf-above"><rect x="0" y="0" width="${W}" height="${zero}" /></clipPath>
      <clipPath id="pf-below"><rect x="0" y="${zero}" width="${W}" height="${H}" /></clipPath>
    </defs>
    <path class="pf-wash up" d="${area}" clip-path="url(#pf-above)" />
    <path class="pf-wash down" d="${area}" clip-path="url(#pf-below)" />
    <line class="pf-start-line" x1="0" y1="${zero}" x2="${W}" y2="${zero}" />
    <path class="pf-line" d="${line}" />
  `;

  if (el.pfPnl) {
    el.pfPnl.className = `pf-chart-pnl ${tone(data.pnl)}`;
    el.pfPnl.textContent = `${inr(data.pnl)} (${pct(data.pnlPct)})`;
  }
  if (el.pfFrom) el.pfFrom.textContent = fmtDate(series[0][0]);
  if (el.pfTo) el.pfTo.textContent = 'now';
}

function render(data) {
  el.equity.textContent = inr(data.equity);
  el.pnl.className = `ai-pnl ${tone(data.pnl)}`;
  el.pnl.innerHTML = `${inr(data.pnl)} (${pct(data.pnlPct)}) <span class="unit">since start</span>`;

  const progress = Number.isFinite(data.progressPct) ? data.progressPct : 0;
  el.goalBar.style.width = `${Math.max(0, Math.min(100, progress)).toFixed(2)}%`;
  el.goalPct.textContent = `${progress.toFixed(2)}% of goal`;
  el.goalLeft.textContent = `${inrCompact(Math.max(0, data.goal - data.equity))} to go`;

  el.started.textContent = fmtDate(data.startedAt);
  el.nextCheck.textContent = `in ${Math.round((data.nextTickInMs || 0) / 1000)}s`;

  renderStats(data);
  renderPortfolioChart(data);
  renderPositions(data);
  renderTrades(data);
}

/* ---------- data ---------- */

async function poll() {
  try {
    const res = await fetch(`${API_BASE}/api/xepton`, { cache: 'no-store', headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    render(data);
    if (el.status) el.status.className = 'status';
    if (el.statusText) el.statusText.textContent = 'LIVE';
  } catch (_) {
    if (el.status) el.status.className = 'status is-offline';
    if (el.statusText) el.statusText.textContent = 'OFFLINE';
  }
}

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

function tickClock() {
  if (!el.ist) return;
  el.ist.textContent = `${new Date().toLocaleTimeString('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
  })} IST`;
}

drawBtc8();
tickClock();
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

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) poll();
});
