# Supercoin

Browser-local Bitcoin paper trading simulator. No real crypto, payments, exchange orders, database, or custom server. Sign in with Clerk; each browser/account starts with $50,000 virtual cash. Your existing localStorage ledger is preserved.

- Market buy/sell and limit orders, positions, open orders, trade history and portfolio. No fees or slippage modeled. Limits match sampled live prices while the signed-in browser is open; closing it pauses matching. A crossed limit below the minimum cent is cancelled and releases its reservation instead of blocking other orders.
- Live Binance public BTC/USDT price and top-of-book partial depth stream with direct public REST fallback. The quote and order book stay in memory, not localStorage. Original fills retain purchase price; marked equity changes live.
- Local realised/unrealised P&L, total return and observed daily equity chart. Up to eight daily samples (seven-day lookback plus today), at most one write per observed day. Seven-day return is unavailable until a seven-day-old sample exists; no fabricated history.
- Account storage is scoped per Clerk user and browser. Clearing site data loses paper trades; no cross-device sync, backup or import. Earn is illustrative only.
- Vercel serves a static frontend. No GitHub Actions workflows. Previous server implementation is preserved in Git history; historical production database records were not deleted or migrated.

## Run locally

Requires Node supporting TypeScript type stripping for the test runner (Node 22.18+ recommended). Create `frontend/.env.local` from `frontend/.env.example` and supply your public Clerk key. Without it, browse public quotes as a guest.

```sh
npm --prefix frontend ci
npm run dev
npm test
npm run lint
npm run test:layout # requires Google Chrome (or CHROME_EXECUTABLE)
npm run build
```

Vercel runs the root build with `frontend/dist` as the output. Configure `VITE_CLERK_PUBLISHABLE_KEY`; no server or exchange API credentials needed. The market data comes directly from [Binance public market streams](https://github.com/binance/binance-spot-api-docs/blob/master/web-socket-streams.md#partial-book-depth-streams).
