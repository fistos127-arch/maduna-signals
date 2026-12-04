export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
export const round = (n, d) => Number(n.toFixed(d));

export function ema(values, period) {
  if (!values.length) return [];
  const k = 2 / (period + 1);
  const out = [values[0]];
  for (let i = 1; i < values.length; i += 1) out.push(values[i] * k + out[i - 1] * (1 - k));
  return out;
}

export function rsi(values, period = 14) {
  if (values.length <= period) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i += 1) {
    const d = values[i] - values[i - 1];
    if (d >= 0) gains += d;
    else losses -= d;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  for (let i = period + 1; i < values.length; i += 1) {
    const d = values[i] - values[i - 1];
    avgGain = (avgGain * (period - 1) + (d > 0 ? d : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (d < 0 ? -d : 0)) / period;
  }
  if (avgLoss === 0) return 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

export function atr(candles, period = 14) {
  if (!candles.length) return 0;
  const trs = candles.map((c, i) => {
    if (i === 0) return c.h - c.l;
    const pc = candles[i - 1].c;
    return Math.max(c.h - c.l, Math.abs(c.h - pc), Math.abs(c.l - pc));
  });
  const recent = trs.slice(-period);
  return recent.reduce((a, b) => a + b, 0) / recent.length;
}

export function buildSignal(pair, candles, meta) {
  const closes = candles.map((c) => c.c);
  const price = Number(meta.regularMarketPrice) || closes.at(-1);
  const digits = pair.digits;
  const fast = ema(closes, 20);
  const slow = ema(closes, 50);
  const fastLast = fast.at(-1);
  const slowLast = slow.at(-1);
  const trend = fastLast > slowLast ? 1 : -1;
  const rsiValue = rsi(closes, 14);
  const momentum = closes.length > 20 ? (closes.at(-1) / closes.at(-21) - 1) * 100 : 0;
  const atrValue = atr(candles, 14);

  const score = clamp(50 + trend * 18 + (rsiValue - 50) * 0.45 + clamp(momentum * 20, -12, 12), 3, 97);
  const direction = score >= 62 ? 'BUY' : score <= 38 ? 'SELL' : 'WAIT';
  const confidence = Math.round(Math.abs(score - 50) * 2);

  const entry = round(price, digits);
  const stop = direction === 'BUY' ? price - 1.5 * atrValue : direction === 'SELL' ? price + 1.5 * atrValue : null;
  const target = direction === 'BUY' ? price + 2.5 * atrValue : direction === 'SELL' ? price - 2.5 * atrValue : null;

  const reasons = [
    `EMA 20 ${trend > 0 ? 'above' : 'below'} EMA 50`,
    `RSI (14) at ${rsiValue.toFixed(1)} — ${rsiValue > 70 ? 'overbought' : rsiValue < 30 ? 'oversold' : rsiValue > 50 ? 'bullish' : 'bearish'}`,
    `5-minute momentum ${momentum >= 0 ? '+' : ''}${momentum.toFixed(2)}%`,
    `ATR (14) at ${atrValue.toFixed(digits)}`
  ];

  const spark = closes.slice(-48);
  const highs = candles.slice(-288).map((c) => c.h);
  const lows = candles.slice(-288).map((c) => c.l);

  return {
    id: pair.id,
    label: pair.label,
    name: pair.name,
    digits,
    timeframe: '5m',
    price: entry,
    change: round(Number(meta.regularMarketChangePercent) || 0, 2),
    previousClose: round(Number(meta.chartPreviousClose) || 0, digits),
    dayHigh: round(Math.max(...highs), digits),
    dayLow: round(Math.min(...lows), digits),
    direction,
    score: Math.round(score),
    confidence,
    entry,
    stop: stop === null ? null : round(stop, digits),
    target: target === null ? null : round(target, digits),
    rsi: round(rsiValue, 1),
    ema20: round(fastLast, digits),
    ema50: round(slowLast, digits),
    reasons,
    spark,
    updatedAt: new Date((Number(meta.regularMarketTime) || Date.now() / 1000) * 1000).toISOString(),
    mode: 'live'
  };
}

export function referenceSignal(pair, price, updatedAt) {
  return {
    id: pair.id,
    label: pair.label,
    name: pair.name,
    digits: pair.digits,
    timeframe: 'daily reference',
    price: round(price, pair.digits),
    change: 0,
    previousClose: round(price, pair.digits),
    dayHigh: round(price, pair.digits),
    dayLow: round(price, pair.digits),
    direction: 'WAIT',
    score: 50,
    confidence: 0,
    entry: round(price, pair.digits),
    stop: null,
    target: null,
    rsi: null,
    ema20: null,
    ema50: null,
    reasons: ['Intraday candles unavailable — showing daily reference rate only'],
    spark: [price],
    updatedAt,
    mode: 'reference'
  };
}
