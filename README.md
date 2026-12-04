# Maduna Signals

Live forex signal dashboard built with a zero-dependency Node.js backend and a plain HTML/CSS/JS frontend.

## What it does

- Polls Yahoo Finance 5-minute candles for 10 major FX pairs
- Computes EMA 20/50, RSI 14, 20-candle momentum, and ATR 14
- Emits `BUY`, `SELL`, or `WAIT` signals with score, confidence, entry, stop, and target
- Serves a live dashboard over SSE (`/api/stream`) with polling fallback (`/api/signals`)
- Falls back to daily reference rates, then cached snapshots, when intraday data is unavailable

## Requirements

- Node.js 18+ (tested on Node 22; see `.nvmrc`)
- Environment variables are set in your shell (see `.env.example`); the server reads `PORT`

## Run

```bash
npm start
```

Open http://localhost:3000. Set `PORT` to override the default.

For development:

```bash
npm run dev
```

## Test

```bash
npm test
```

Unit tests cover the indicator and signal math in `lib/indicators.js` using `node:test`.

## Project structure

```text
.
├── lib/
│   └── indicators.js      # EMA, RSI, ATR, signal scoring, reference signal
├── public/
│   ├── app.js             # SSE/polling client, filters, search, sort, rendering
│   ├── index.html         # Dashboard markup
│   └── styles.css         # Dark responsive UI
├── test/
│   └── indicators.test.js # Unit tests for indicator/signal math
├── server.js              # HTTP server, market feed fetch, SSE, fallback logic
└── package.json
```

## API

- `GET /api/signals` — current snapshot JSON
- `GET /api/stream` — Server-Sent Events stream of snapshot updates

Snapshot fields include `generatedAt`, `nextUpdateAt`, `source`, `mode`, `counts`, and `pairs[]`. Each pair includes price, direction, score, confidence, EMA/RSI values, stop/target, sparkline points, and reasons.

## Notes

- Signals are technical/heuristic and informational only; not financial advice.
- Market data comes from third-party web sources and may be delayed or unavailable.
- `server.js` contains no secrets; the dashboard has no auth and is intended for local use.
