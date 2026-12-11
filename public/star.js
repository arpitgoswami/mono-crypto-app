/* GitHub Pages runs on another host, so it asks the deployed API. */
const API_BASE = location.hostname.endsWith('github.io')
  ? 'https://mono-terminal-crypto-tracker-q7kuvk.freebuff.site'
  : '';

const el = {
  ist: document.getElementById('ist-clock'),
  count: document.getElementById('visit-count'),
  note: document.getElementById('visit-note'),
  foot: document.getElementById('visit-foot'),
};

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
      if (grid[y][x]) ctx.fillRect(x * scale, y * scale, scale);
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

function visitorId() {
  const key = 'mono-visitor-id';
  let id = null;
  try { id = localStorage.getItem(key); } catch (_) { id = null; }
  if (!id) {
    id = (crypto && crypto.randomUUID) ? crypto.randomUUID() : `v-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try { localStorage.setItem(key, id); } catch (_) { /* ignore */ }
  }
  return id;
}

async function recordVisit() {
  const id = visitorId();
  try {
    const res = await fetch(`${API_BASE}/api/visit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    if (!res.ok) throw new Error('bad status');
    const data = await res.json();
    return data && Number.isFinite(data.count) ? data.count : null;
  } catch (_) {
    // static hosting fallback: local counter only
    const k = 'mono-visit-count';
    let n = 0;
    try { n = Number(localStorage.getItem(k)) || 0; } catch (_) { n = 0; }
    n += 1;
    try { localStorage.setItem(k, String(n)); } catch (_) { /* ignore */ }
    return n;
  }
}

drawBtc8();
tickClock();
setInterval(tickClock, 1000);

recordVisit().then((count) => {
  if (count === null) {
    if (el.count) el.count.textContent = '—';
    if (el.note) el.note.textContent = 'counter unavailable';
    return;
  }
  if (el.count) el.count.textContent = count.toLocaleString('en-IN');
  if (el.note) el.note.textContent = 'unique visitors (this device counts once)';
  if (el.foot) el.foot.textContent = `updated ${new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour12: false, hour: '2-digit', minute: '2-digit' })} IST`;
});
