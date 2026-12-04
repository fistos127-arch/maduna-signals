import test from 'node:test';
import assert from 'node:assert/strict';
import { clamp, round, ema, rsi, atr, buildSignal, referenceSignal } from '../lib/indicators.js';

test('clamp bounds values', () => {
  assert.equal(clamp(5, 0, 10), 5);
  assert.equal(clamp(-1, 0, 10), 0);
  assert.equal(clamp(11, 0, 10), 10);
});

test('round rounds to requested digits', () => {
  assert.equal(round(1.234567, 5), 1.23457);
  assert.equal(round(1.2, 3), 1.2);
});

test('ema returns same-length series and follows trend', () => {
  const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const result = ema(values, 3);
  assert.equal(result.length, values.length);
  assert.equal(result[0], 1);
  assert.ok(result.at(-1) > result[0]);
  assert.ok(result.at(-1) < 10);
});

test('ema returns empty array for empty input', () => {
  assert.deepEqual(ema([], 5), []);
});

test('rsi returns 50 when insufficient data', () => {
  assert.equal(rsi([1, 2, 3], 14), 50);
});

test('rsi returns 100 for all gains', () => {
  const up = Array.from({ length: 20 }, (_, i) => i + 1);
  assert.equal(rsi(up, 14), 100);
});

test('rsi returns low value for all losses', () => {
  const down = Array.from({ length: 20 }, (_, i) => 100 - i);
  assert.ok(rsi(down, 14) < 10);
});

test('atr computes average true range', () => {
  const candles = [
    { h: 10, l: 9, c: 9.5 },
    { h: 11, l: 9.5, c: 10.5 },
    { h: 10.8, l: 10, c: 10.2 },
    { h: 11.2, l: 10.1, c: 11 }
  ];
  // TRs: 1.0, 1.5, 0.8, 1.1 -> avg of last 3 = 1.1333...
  const value = atr(candles, 3);
  assert.ok(Math.abs(value - (3.4 / 3)) < 0.0001, `expected ~1.1333, got ${value}`);
});

test('atr returns 0 for empty candles', () => {
  assert.equal(atr([], 14), 0);
});

function makeCandles(count, start = 1.1, step = 0.0002) {
  const out = [];
  let price = start;
  for (let i = 0; i < count; i += 1) {
    const o = price;
    const c = price + step;
    const h = Math.max(o, c) + 0.0001;
    const l = Math.min(o, c) - 0.0001;
    out.push({ t: i * 300000, o, h, l, c });
    price = c;
  }
  return out;
}

test('buildSignal returns BUY for strong uptrend', () => {
  const pair = { id: 'EURUSD', label: 'EUR/USD', name: 'Euro / US Dollar', digits: 5 };
  const candles = makeCandles(80, 1.08, 0.0004);
  const meta = { regularMarketPrice: candles.at(-1).c, regularMarketChangePercent: 0.5, chartPreviousClose: 1.08, regularMarketTime: 1700000000 };
  const signal = buildSignal(pair, candles, meta);
  assert.equal(signal.direction, 'BUY');
  assert.equal(signal.id, 'EURUSD');
  assert.ok(signal.score >= 62);
  assert.ok(signal.confidence > 0);
  assert.ok(signal.stop < signal.entry);
  assert.ok(signal.target > signal.entry);
  assert.ok(Array.isArray(signal.reasons));
  assert.equal(signal.reasons.length, 4);
  assert.equal(signal.mode, 'live');
  assert.ok(Array.isArray(signal.spark));
});

test('buildSignal returns SELL for strong downtrend', () => {
  const pair = { id: 'USDJPY', label: 'USD/JPY', name: 'US Dollar / Japanese Yen', digits: 3 };
  const candles = makeCandles(80, 150, -0.08);
  const meta = { regularMarketPrice: candles.at(-1).c, regularMarketChangePercent: -0.4, chartPreviousClose: 150, regularMarketTime: 1700000000 };
  const signal = buildSignal(pair, candles, meta);
  assert.equal(signal.direction, 'SELL');
  assert.ok(signal.score <= 38);
  assert.ok(signal.stop > signal.entry);
  assert.ok(signal.target < signal.entry);
});

test('buildSignal returns WAIT when trend and momentum are neutral', () => {
  const pair = { id: 'EURUSD', label: 'EUR/USD', name: 'Euro / US Dollar', digits: 5 };
  // Flat price: EMA20==EMA50, RSI 50 (no gains/losses after seed), momentum 0
  const candles = Array.from({ length: 120 }, (_, i) => ({
    t: i * 300000, o: 1.1, h: 1.1001, l: 1.0999, c: 1.1
  }));
  const meta = { regularMarketPrice: 1.1, regularMarketChangePercent: 0, chartPreviousClose: 1.1, regularMarketTime: 1700000000 };
  const signal = buildSignal(pair, candles, meta);
  assert.ok(signal.score > 38 && signal.score < 62, `expected neutral score, got ${signal.score}`);
  assert.equal(signal.direction, 'WAIT');
  assert.equal(signal.stop, null);
  assert.equal(signal.target, null);
});

test('referenceSignal returns WAIT reference with null indicators', () => {
  const pair = { id: 'EURUSD', label: 'EUR/USD', name: 'Euro / US Dollar', digits: 5 };
  const signal = referenceSignal(pair, 1.23456, '2026-12-04T00:00:00.000Z');
  assert.equal(signal.direction, 'WAIT');
  assert.equal(signal.mode, 'reference');
  assert.equal(signal.score, 50);
  assert.equal(signal.confidence, 0);
  assert.equal(signal.stop, null);
  assert.equal(signal.target, null);
  assert.equal(signal.rsi, null);
  assert.equal(signal.updatedAt, '2026-12-04T00:00:00.000Z');
  assert.equal(signal.price, 1.23456);
});
