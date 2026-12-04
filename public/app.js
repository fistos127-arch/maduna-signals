const els = {
  connectionDot: document.getElementById('connection-dot'),
  connectionLabel: document.getElementById('connection-label'),
  sourceLine: document.getElementById('source-line'),
  updatedAt: document.getElementById('updated-at'),
  countdown: document.getElementById('countdown'),
  notice: document.getElementById('notice'),
  countBuy: document.getElementById('count-buy'),
  countWait: document.getElementById('count-wait'),
  countSell: document.getElementById('count-sell'),
  grid: document.getElementById('grid'),
  search: document.getElementById('search'),
  sort: document.getElementById('sort'),
  segments: Array.from(document.querySelectorAll('.seg'))
};

const state = {
  snapshot: null,
  filter: 'ALL',
  sort: 'score',
  search: '',
  nextUpdate: 0
};

let reconnectTimer = null;
let pollTimer = null;
let eventSource = null;

const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[ch]);

function fmt(value, digits = 2) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  return Number(value).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  });
}

function fmtTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function setStatus(kind, label) {
  els.connectionDot.className = `status__dot status__dot--${kind}`;
  els.connectionLabel.textContent = label;
}

function sparkline(values) {
  const points = (Array.isArray(values) ? values : []).filter(Number.isFinite);
  if (!points.length) return '';
  if (points.length === 1) points.push(points[0]);

  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const width = 100;
  const height = 40;
  const pad = 3;

  const coords = points.map((n, i) => {
    const x = pad + (i / (points.length - 1)) * (width - pad * 2);
    const y = pad + (1 - (n - min) / span) * (height - pad * 2);
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  });

  return `<svg class="spark" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="Recent price trend">
    <polyline class="spark__line" vector-effect="non-scaling-stroke" points="${coords.join(' ')}" />
  </svg>`;
}

function metric(label, value, tone = '') {
  return `<div class="metric">
    <span class="metric__label">${esc(label)}</span>
    <span class="metric__value${tone ? ` metric__value--${tone}` : ''}">${esc(value)}</span>
  </div>`;
}

function level(label, value, modifier = '') {
  return `<div>
    <span class="level__label">${esc(label)}</span>
    <span class="level__value${modifier ? ` level__value--${modifier}` : ''}">${esc(value)}</span>
  </div>`;
}

function cardHtml(pair) {
  const direction = (pair.direction || 'WAIT').toUpperCase();
  const kind = direction.toLowerCase();
  const digits = Number(pair.digits) || 5;
  const change = Number(pair.change) || 0;
  const changeTone = change > 0 ? 'up' : change < 0 ? 'down' : 'flat';
  const changeText = `${change > 0 ? '+' : ''}${fmt(change, 2)}%`;

  const rsi = pair.rsi === null || pair.rsi === undefined ? '—' : fmt(pair.rsi, 1);
  const rsiTone = pair.rsi === null || pair.rsi === undefined ? '' : pair.rsi >= 70 ? 'down' : pair.rsi <= 30 ? 'up' : '';

  const reasons = Array.isArray(pair.reasons) && pair.reasons.length
    ? `<ul class="reasons">${pair.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>`
    : '';

  return `<article class="card card--${kind}" aria-label="${esc(pair.label)} ${esc(direction)} signal">
    <div class="card__head">
      <div class="card__title">
        <span class="card__pair">${esc(pair.label)}</span>
        <span class="card__name">${esc(pair.name)}</span>
      </div>
      <span class="badge badge--${kind}">${esc(direction)}</span>
    </div>

    <div class="card__price">
      <span class="price">${fmt(pair.price, digits)}</span>
      <span class="change change--${changeTone}">${changeText}</span>
    </div>

    ${sparkline(pair.spark)}

    <div class="metrics">
      ${metric('RSI (14)', rsi, rsiTone)}
      ${metric('EMA 20', fmt(pair.ema20, digits))}
      ${metric('EMA 50', fmt(pair.ema50, digits))}
    </div>

    <div class="confidence">
      <div class="confidence__head">
        <span>Signal score <small>(${esc(pair.timeframe)})</small></span>
        <strong>${esc(pair.score)} · ${esc(pair.confidence)}% confidence</strong>
      </div>
      <div class="bar" role="meter" aria-label="Signal confidence" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${esc(pair.confidence)}">
        <div class="bar__fill" style="width:${Math.max(0, Math.min(100, Number(pair.confidence) || 0))}%"></div>
      </div>
    </div>

    <div class="levels">
      ${level('Entry', fmt(pair.entry, digits))}
      ${level('Stop', pair.stop === null || pair.stop === undefined ? '—' : fmt(pair.stop, digits), 'stop')}
      ${level('Target', pair.target === null || pair.target === undefined ? '—' : fmt(pair.target, digits), 'target')}
    </div>

    ${reasons}

    <div class="card__foot">
      <span class="tag">${esc(pair.mode)}</span>
      <span>${esc(fmtTime(pair.updatedAt))}</span>
    </div>
  </article>`;
}

function visiblePairs() {
  const pairs = Array.isArray(state.snapshot?.pairs) ? state.snapshot.pairs.slice() : [];
  const term = state.search.trim().toLowerCase();

  const filtered = pairs.filter((pair) => {
    if (state.filter !== 'ALL' && pair.direction !== state.filter) return false;
    if (!term) return true;
    return [pair.id, pair.label, pair.name].some((value) => String(value || '').toLowerCase().includes(term));
  });

  const sorters = {
    score: (a, b) => (b.score || 0) - (a.score || 0),
    confidence: (a, b) => (b.confidence || 0) - (a.confidence || 0),
    change: (a, b) => (b.change || 0) - (a.change || 0),
    pair: (a, b) => String(a.label).localeCompare(String(b.label))
  };

  return filtered.sort(sorters[state.sort] || sorters.score);
}

function render() {
  const snapshot = state.snapshot;
  if (!snapshot) return;

  const counts = snapshot.counts || {};
  els.countBuy.textContent = counts.BUY ?? 0;
  els.countWait.textContent = counts.WAIT ?? 0;
  els.countSell.textContent = counts.SELL ?? 0;

  els.sourceLine.textContent = `${snapshot.source || 'Unknown source'} · ${snapshot.mode || 'unknown'} · ${(snapshot.pairs || []).length} pairs`;
  els.updatedAt.textContent = fmtTime(snapshot.generatedAt);

  let noticeText = snapshot.message || '';
  let noticeKind = snapshot.mode === 'reference' || snapshot.mode === 'cached' ? 'warn' : '';
  if (snapshot.error) {
    noticeText = `${noticeText} ${snapshot.error}`.trim();
    noticeKind = 'error';
  }
  if (noticeText) {
    els.notice.textContent = noticeText;
    els.notice.className = `notice${noticeKind ? ` notice--${noticeKind}` : ''}`;
    els.notice.hidden = false;
  } else {
    els.notice.hidden = true;
  }

  const pairs = visiblePairs();
  els.grid.innerHTML = pairs.length
    ? pairs.map(cardHtml).join('')
    : '<p class="empty">No signals match the current filters.</p>';
}

function tick() {
  if (!state.nextUpdate) {
    els.countdown.textContent = '—';
    return;
  }
  const remaining = Math.max(0, Math.round((state.nextUpdate - Date.now()) / 1000));
  const minutes = Math.floor(remaining / 60);
  const seconds = remaining % 60;
  els.countdown.textContent = `${minutes}m ${String(seconds).padStart(2, '0')}s`;
}

function apply(payload) {
  if (!payload || typeof payload !== 'object') return;
  state.snapshot = payload;
  state.nextUpdate = new Date(payload.nextUpdateAt).getTime() || Date.now() + (payload.refreshSeconds || 60) * 1000;
  render();
  tick();
}

async function poll() {
  try {
    const response = await fetch('/api/signals', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    apply(await response.json());
    return true;
  } catch {
    return false;
  }
}

function startPolling() {
  if (pollTimer) return;
  const interval = state.snapshot?.refreshSeconds
    ? state.snapshot.refreshSeconds * 1000
    : 15000;
  pollTimer = setInterval(async () => {
    const ok = await poll();
    setStatus(ok ? 'live' : 'down', ok ? 'Live · polling' : 'Reconnecting…');
  }, interval);
}

function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

function connect() {
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }

  setStatus('connecting', 'Connecting…');

  try {
    eventSource = new EventSource('/api/stream');
  } catch {
    handleStreamFailure();
    return;
  }

  eventSource.onopen = () => {
    stopPolling();
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    setStatus('live', 'Live · streaming');
  };

  eventSource.onmessage = (event) => {
    try {
      apply(JSON.parse(event.data));
    } catch {
      // Ignore malformed frames and wait for the next one.
    }
  };

  eventSource.onerror = () => handleStreamFailure();
}

function handleStreamFailure() {
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
  setStatus('down', 'Reconnecting…');
  startPolling();

  if (!reconnectTimer) {
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, 5000);
  }
}

els.segments.forEach((button) => {
  button.addEventListener('click', () => {
    state.filter = button.dataset.filter;
    els.segments.forEach((item) => {
      const active = item === button;
      item.classList.toggle('is-active', active);
      item.setAttribute('aria-pressed', String(active));
    });
    render();
  });
});

els.search.addEventListener('input', (event) => {
  state.search = event.target.value;
  render();
});

els.sort.addEventListener('change', (event) => {
  state.sort = event.target.value;
  render();
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) tick();
});

setInterval(tick, 1000);

(async () => {
  const ok = await poll();
  if (ok) setStatus('live', 'Live');
  connect();
})();
