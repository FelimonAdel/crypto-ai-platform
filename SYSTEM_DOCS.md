# FELO CRYPTO INTELLIGENCE — Documentation & Honest Status Report

## 1. Architecture
- **Mode:** Binance Spot ONLY (zero leverage, zero borrowing, zero automated trade execution).
- **Live Hosting:** GitHub Pages (`https://felimonadel.github.io/crypto-ai-platform/`) + GitHub Actions autonomous cloud cycle every 30 minutes (`cron: "*/30 * * * *"`) persisting trained models & SQLite state to orphan branch `ai-state`.
- **Optional Local Backend:** Python 3.12 + FastAPI (`backend/app/main.py`) + SQLite (`data/crypto.db`).
- **Frontend:** React 18 + TypeScript + Vite + Lightweight Charts + Installable PWA (`sw.js`).

## 2. Running Locally
```bash
# Backend (optional — Edge mode works 100% live from Binance public APIs + GitHub snapshot)
python3 -m venv .venv && source .venv/bin/activate
pip install -r backend/requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000 --app-dir backend

# Frontend (Edge / GitHub Pages mode)
cd frontend && npm install
VITE_EDGE_MODE=1 VITE_BASE_PATH=/crypto-ai-platform/ npm run build
```

## 3. Live & Verified Modules (WORKING)
1. **Binance Spot Live Data:** Public REST (`data-api.binance.vision`) + WebSocket (`wss://data-stream.binance.vision/ws/!ticker@arr`) covering ~520 USDT pairs + live Order Book Depth (`limit=20`).
2. **Global Macro & FX:** Live CoinGecko Global (`BTC.D`, `ETH.D`, Total Market Cap, 24h change) + live FX conversion (`USDT`, `USDC`, `USD`, `EUR`, `EGP` via `open.er-api.com`).
3. **Decision Engine (`OR v3`):** Multi-objective constrained optimizer across 7 sources (`quant_ai` 5-model ensemble, `smc`, `whales`, `trend`, `momentum`, `news`, `analysts`), AI+Whales veto, BTC Shock Guard (`-1.4%/1h`), Order Book Sell Wall shield, Market Regime calibration, Cold-Streak Safety Gate (`<48%` live hit rate), strict `>= +4%` swing target filter & `>= $5M` liquidity filter, explicit `nomination_reasons`.
4. **Autonomous ML Ensemble (`backend/app/model.py`):** 5-model ensemble (`LightGBM 35% + HistGB 22% + ExtraTrees 18% + MLP Neural 15% + LogReg 10%`) with Champion vs Challenger gating + 7-source `Meta-Learner` (`backend/app/meta_learner.py`) evaluating votes after 4 hours.
5. **Independent Risk Engine (`backend/app/risk_engine.py`, `frontend/src/edge/risk.ts`, `/risk`):** Editable conservative risk limits, Spot Position Sizing (fees + slippage included), Stress Tests (`-10%/-20%/-35%`), and 1,000-run fixed-fractional Monte Carlo simulation.
6. **Causal Walk-Forward Backtest Lab (`backend/app/backtest_metrics.py`, `/backtest`):** Out-of-sample simulation with fees+slippage, Win Rate + 95% Wilson CI, Profit Factor, Sharpe, Sortino, Calmar, Max Drawdown, Expected Value, Regime breakdown + live API health probes.
7. **Paper Trading & Immutable Journal (`frontend/src/hooks/usePaperTrading.ts`, `/paper`):** Simulated Spot positions at live Binance prices with `0.2%` fees + `0.1%` slippage, immutable closed ledger, Win Rate, Profit Factor, Max DD, CSV export.
8. **Portfolio Manager (`/portfolio`):** Manual & CSV import, live P&L with fees, Breakeven/Trailing Stop alerts, `OR v3` synced verdicts, live multi-currency display (`USDT/USDC/USD/EUR/EGP`).
9. **Market Heatmap (`/heatmap`), News & Global Analysts Center (`/news`), Market Scanner (`/market`), Unified Decision Hub (`/`), AI Lab & Live Console (`/ai`).**
10. **Telegram Radar (`@feloza_signals_bot`):** Configured via GitHub Secrets; alerts only on BTC Shock or `S+/A` OR opportunities (2h cooldown).

## 4. Known Honest Limitations / Not Yet Connected
- **Private Binance Account Read-Only Sync:** Intentionally NOT connected inside GitHub Pages frontend (would expose secrets). Manual entry + CSV import are active instead.
- **Paid / Restricted Sources:** CoinMarketCap Pro API, Token Unlocks paid feeds, Whale Alert paid feeds, and Binance Announcements private websocket are NOT connected.
- **Indicators Coverage Note:** Core indicators (`EMA20/50/200`, `RSI`, `MACD`, `Bollinger`, `ATR`, `ADX/DI`, `Stochastic`, `OBV`, `S/R`, candlestick patterns) are live; `Ichimoku`, `Volume Profile`, and `Anchored VWAP` / `CVD` are not yet added.
- **English UI Toggle:** Current UI is Egyptian Arabic RTL (user preference); bilingual switcher is not yet built.
- **DB Hosting:** Browser state (`portfolio`, `paper trades`, `risk limits`) uses `localStorage`; cloud AI state persists on GitHub `ai-state` orphan branch (pruned `<45d` + `VACUUM`).
- **Live Accuracy Disclaimer:** Start and stay in **Paper Trading** mode until live out-of-sample accuracy & Profit Factor consistently exceed break-even after fees.
