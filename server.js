import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildSignal, referenceSignal } from './lib/indicators.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 3000);
const REFRESH_MS = 60_000;
const CHART_URL = 'https://query1.finance.yahoo.com/v8/finance/chart/';
const FALLBACK_URL = 'https://open.er-api.com/v6/latest/USD';
const UA = 'Mozilla/5.0 (compatible; MadunaSignals/1.0; +https://example.com)';

const PAIRS = [
  { id: 'EURUSD', symbol: 'EURUSD=X', label: 'EUR/USD', name: 'Euro / US Dollar', digits: 5 },
  { id: 'GBPUSD', symbol: 'GBPUSD=X', label: 'GBP/USD', name: 'British Pound / US Dollar', digits: 5 },
  { id: 'USDJPY', symbol: 'USDJPY=X', label: 'USD/JPY', name: 'US Dollar / Japanese Yen', digits: 3 },
  { id: 'AUDUSD', symbol: 'AUDUSD=X', label: 'AUD/USD', name: 'Australian Dollar / US Dollar', digits: 5 },
  { id: 'USDCAD', symbol: 'USDCAD=X', label: 'USD/CAD', name: 'US Dollar / Canadian Dollar', digits: 5 },
  { id: 'USDCHF', symbol: 'USDCHF=X', label: 'USD/CHF', name: 'US Dollar / Swiss Franc', digits: 5 },
  { id: 'NZDUSD', symbol: 'NZDUSD=X', label: 'NZD/USD', name: 'New Zealand Dollar / US Dollar', digits: 5 },
  { id: 'EURGBP', symbol: 'EURGBP=X', label: 'EUR/GBP', name: 'Euro / British Pound', digits: 5 },
  { id: 'EURJPY', symbol: 'EURJPY=X', label: 'EUR/JPY', name: 'Euro / Japanese Yen', digits: 3 },
  { id: 'GBPJPY', symbol: 'GBPJPY=X', label: 'GBP/JPY', name: 'British Pound / Japanese Yen', digits: 3 }
];

const clients = new Set();
let snapshot = null;
let previous = new Map();
let refreshing = false;
let lastError = null;

async function getJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': UA, Accept: 'application/json' }
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLivePair(pair) {
  const json = await getJson(`${CHART_URL}${pair.symbol}?interval=5m&range=1d`);
  const result = json?.chart?.result?.[0];
  if (!result?.meta) throw new Error('No quote returned');
  const quote = result.indicators?.quote?.[0] || {};
  const candles = (result.timestamp || []).map((t, i) => ({
    t: t * 1000,
    o: Number(quote.open?.[i]),
    h: Number(quote.high?.[i]),
    l: Number(quote.low?.[i]),
    c: Number(quote.close?.[i])
  })).filter((c) => Number.isFinite(c.c) && Number.isFinite(c.h) && Number.isFinite(c.l));
  if (candles.length < 55) throw new Error('Not enough candles');
  return buildSignal(pair, candles, result.meta);
}

async function fetchReference() {
  const json = await getJson(FALLBACK_URL);
  if (json.result !== 'success' || !json.rates) throw new Error('Reference feed failed');
  const r = json.rates;
  const conversions = {
    EURUSD: 1 / r.EUR,
    GBPUSD: 1 / r.GBP,
    USDJPY: r.JPY,
    AUDUSD: 1 / r.AUD,
    USDCAD: r.CAD,
    USDCHF: r.CHF,
    NZDUSD: 1 / r.NZD,
    EURGBP: r.GBP / r.EUR,
    EURJPY: r.JPY / r.EUR,
    GBPJPY: r.JPY / r.GBP
  };
  const updatedAt = new Date((Number(json.time_last_update_unix) || Date.now() / 1000) * 1000).toISOString();
  return PAIRS.map((pair) => referenceSignal(pair, conversions[pair.id], updatedAt));
}

async function mapWithLimit(items, limit, worker) {
  const out = new Array(items.length);
  let cursor = 0;
  async function runner() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      try {
        out[index] = await worker(items[index]);
      } catch (error) {
        out[index] = { error: error.message };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runner));
  return out;
}

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    const results = await mapWithLimit(PAIRS, 3, fetchLivePair);
    const live = results.filter((r) => r && !r.error);
    const failed = results.filter((r) => r?.error).length;
    let pairs;
    let source;
    let mode = 'live';
    let message = null;

    if (live.length >= 4) {
      pairs = PAIRS.map((pair) => {
        const fresh = live.find((item) => item.id === pair.id);
        if (fresh) {
          previous.set(pair.id, fresh);
          return fresh;
        }
        const cached = previous.get(pair.id);
        return cached ? { ...cached, mode: 'cached' } : referenceSignal(pair, 0, new Date().toISOString());
      });
      source = 'Yahoo Finance · 5-minute candles';
      if (failed) message = `${failed} pair${failed === 1 ? '' : 's'} temporarily cached from the last successful update.`;
      lastError = null;
    } else {
      try {
        pairs = await fetchReference();
        source = 'ExchangeRate-API · daily reference rates';
        mode = 'reference';
        message = 'Intraday feed unavailable. Signals are paused until live candles return.';
        lastError = null;
      } catch (error) {
        pairs = PAIRS.map((pair) => previous.get(pair.id)).filter(Boolean);
        if (!pairs.length) throw error;
        source = previousSource || 'Last successful update';
        mode = 'cached';
        message = 'Both web feeds are unreachable. Showing the last successful snapshot.';
        lastError = error.message;
      }
    }

    const counts = pairs.reduce((acc, p) => {
      acc[p.direction] = (acc[p.direction] || 0) + 1;
      return acc;
    }, {});

    snapshot = {
      generatedAt: new Date().toISOString(),
      nextUpdateAt: new Date(Date.now() + REFRESH_MS).toISOString(),
      source,
      mode,
      message,
      error: lastError,
      refreshSeconds: REFRESH_MS / 1000,
      counts: { BUY: counts.BUY || 0, SELL: counts.SELL || 0, WAIT: counts.WAIT || 0 },
      pairs
    };
    broadcast(snapshot);
    console.log(`[maduna] ${new Date().toISOString()} · ${source} · ${live.length}/${PAIRS.length} live pairs`);
  } catch (error) {
    lastError = error.message;
    console.error('[maduna] refresh failed:', error.message);
    if (snapshot) broadcast({ ...snapshot, error: lastError, message: 'Update failed. Showing the last successful snapshot.' });
  } finally {
    refreshing = false;
  }
}

let previousSource = null;
function broadcast(payload) {
  if (payload?.source) previousSource = payload.source;
  const data = `data: ${JSON.stringify(payload)}\n\n`;
  for (const client of clients) {
    try {
      client.write(data);
    } catch {
      clients.delete(client);
    }
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

async function serveStatic(res, pathname) {
  const name = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = path.resolve(PUBLIC, name);
  if (!file.startsWith(PUBLIC + path.sep) && file !== path.join(PUBLIC, 'index.html')) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname === '/api/signals') {
    if (!snapshot) await refresh();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(snapshot || { error: 'No market data available' }));
    return;
  }
  if (url.pathname === '/api/stream') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write(': connected\n\n');
    clients.add(res);
    if (snapshot) res.write(`data: ${JSON.stringify(snapshot)}\n\n`);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.on('close', () => {
      clearInterval(ping);
      clients.delete(res);
    });
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    res.writeHead(404, { 'Content-Type': 'application/json' }).end('{"error":"Not found"}');
    return;
  }
  await serveStatic(res, url.pathname);
});

server.listen(PORT, () => {
  console.log(`[maduna] Maduna Signals running at http://localhost:${PORT}`);
  refresh();
  setInterval(refresh, REFRESH_MS);
});
