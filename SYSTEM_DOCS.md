# FELO CRYPTO INTELLIGENCE — Documentation & Honest Status Report (Phase 2)

## 1. Architecture
- **Mode:** Binance Spot ONLY (zero leverage, zero borrowing, zero automated trade execution).
- **Live Hosting:** GitHub Pages (`https://felimonadel.github.io/crypto-ai-platform/`) + GitHub Actions autonomous cloud cycle every 30 minutes (`cron: "*/30 * * * *"`) persisting trained models & SQLite state to orphan branch `ai-state`.
- **4 Unified Navigation Tabs (preserved):** `🎯 قراراتي | 📊 السوق | 💼 فلوسي | 🧰 الأدوات`.
- **Optional Local Backend:** Python 3.12 + FastAPI (`backend/app/main.py`) + SQLite (`data/crypto.db`).
- **Frontend:** React 18 + TypeScript + Vite + Lightweight Charts + Lucide Icons + self-hosted fonts (`@fontsource-variable/inter`, `@fontsource/ibm-plex-sans-arabic`) + Installable PWA (`sw.js`, cache `crypto-ai-v26`).
- **Local Read-Only Binance PC Bridge (Optional):** `backend/app/binance_account.py` + `scripts/start_binance_sync.py` (`PORTFOLIO_SYNC_ONLY=1`, loopback `127.0.0.1:8000` only, strict `Enable Reading` audit via `/sapi/v1/account/apiRestrictions`, zero keys in browser/GitHub/`localStorage`).
- **Desk Redesign & Live Quotes:** Arabic-first dark emerald trading desk (`desk.css`, `DeskUI.tsx`, `Outlook.tsx`, `SpotChart.tsx`), strict Binance quote validation (`live/quotes.ts`: exchange timestamps, `418/429` backoff, monotonic merges), and anchored scenarios (`edge/scenarios.ts`, `referencePrice`).
- **Unified Central Brain:** `CentralBrainProvider` (`frontend/src/core/centralBrain.tsx`) + `Global Consistency Validator` (20 checks) + `FELO AI Assistant` + `System Health` (`/health`, mobile-responsive RTL/LTR).
- **All 8 Docs:** [`ARCHITECTURE.md`](./ARCHITECTURE.md) • [`CONSISTENCY_AUDIT.md`](./CONSISTENCY_AUDIT.md) • [`ACCURACY_AUDIT.md`](./ACCURACY_AUDIT.md) • [`MODEL_VALIDATION.md`](./MODEL_VALIDATION.md) • [`SECURITY_AUDIT.md`](./SECURITY_AUDIT.md) • [`TEST_REPORT.md`](./TEST_REPORT.md) • [`USER_GUIDE_AR.md`](./USER_GUIDE_AR.md).

## 2. Running Locally
```bash
# Backend (optional — Edge mode works live from Binance public APIs + GitHub snapshot)
python3 -m venv .venv && source .venv/bin/activate
pip install -r backend/requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000 --app-dir backend

# Frontend (Edge / GitHub Pages mode)
cd frontend && npm install
VITE_EDGE_MODE=1 VITE_BASE_PATH=/crypto-ai-platform/ npm run build

# Phase 2 Verification Suite
.venv/bin/python backend/scripts/phase2_validation.py
.venv/bin/python backend/scripts/phase2_unit_tests.py
```

## 3. Live & Verified Modules (WORKING)
1. **Dynamic Binance Spot Discovery & Live Feed:** Public REST (`data-api.binance.vision`) + `/api/v3/exchangeInfo` + WebSocket (`wss://data-stream.binance.vision/ws/!ticker@arr`) + live Order Book Depth (`limit=20`).
2. **Global Macro & FX:** Live CoinGecko Global (`BTC.D`, `ETH.D`, Total Market Cap) + live FX (`USDT`, `USDC`, `USD`, `EUR`, `EGP` via `open.er-api.com`).
3. **OR v4 QUANT ENGINE (`backend/app/optimizer.py` & `frontend/src/edge/optimizer.ts`):**
   - Replaced hardcoded `+4%` target with **dynamic ATR / Volatility-Regime / S&R / Net-of-Cost (`0.30% RT`)** targets & R/R checks.
   - Strict 6-action decision matrix: **`BUY / SELL / HOLD / WAIT / AVOID / NO TRADE`**.
   - 4 strictly separated metrics: **`signal_quality_score`**, **`data_quality_score`**, **`risk_score`**, and **`estimated_prob_success`** (returns `null` honestly when sample/calibration is insufficient).
   - Direct **12-question Egyptian Arabic plain summary** (`plain_answers`) surfaced in `Felo.tsx` & `OrSolutionCard.tsx`.
   - **Verified Py↔TS parity: 25/25 exact matches** (`0.000000` diff on 24/25, `0.000029` on RSI).
4. **Phase 2 Quantitative Indicators (`backend/app/quant_indicators.py` & `frontend/src/edge/quant.ts`):** Pure causal **Ichimoku Cloud**, **Volume Profile (POC/VAH/VAL)**, **Anchored VWAP**, **CVD proxy**, **Market Structure (HH/HL/LH/LL)**, **Volatility Regime (`LOW/NORMAL/HIGH/EXTREME`)**, **Volume-Weighted Momentum**, and **Anti-Chase / Fake-Breakout / Pump & Dump `trap_guard`**.
5. **Autonomous 5-Model ML Ensemble (`backend/app/model.py`):** `LightGBM (35%) + HistGB (22%) + ExtraTrees (18%) + MLP Neural (15%) + LogReg (10%)` with strict Champion/Challenger promotion (`AUC +0.001` & `Brier <= +0.002`), Bayesian shrinkage (`0.72`), `brier_score`, `log_loss`, and `drift_alert`.
6. **Independent Risk Engine (`/risk`):** Editable conservative risk limits, Spot Position Sizing, Stress Tests (`-10%/-20%/-35%`), and 1,000-run Monte Carlo simulation.
7. **Paper Trading & SHA-256 Hash-Chained Ledger (`/paper`):** Simulated Spot positions at live prices with `0.20%` fee + `0.10%` slippage, **Web Crypto SHA-256** (`prevHash`, `entryHash`, `closeHash`), strategy/model versioning, integrity verification banner, and CSV-injection-safe export.
8. **Backtest Lab (`/backtest`), Portfolio Manager (`/portfolio`), Heatmap (`/heatmap`), News & Analysts Center (`/news`), Market Scanner (`/market`), Unified Decision Hub (`/`), AI Lab & Live Console (`/ai`), Telegram Radar (`@feloza_signals_bot`).**

## 4. Honest Monitoring, Security & Model Limitations
- **24/7 Monitoring Reality:** GitHub Actions runs **every ~30 minutes** even when the browser/phone is closed (not second-by-second). Real-time WebSocket tick streaming runs **only while the page is open**.
- **Private Binance Account Sync:** NOT connected inside GitHub Pages frontend (to guarantee zero secret exposure). Manual entry + CSV import remain active.
- **Model Validation Status:** See `MODEL_VALIDATION.md` — active trading is **NOT approved for real capital** while out-of-sample strategies lag `Cash (USDT) = 0.00%` after `0.30%` costs. Use **Paper Trading** + **Safe Mode / NO TRADE** only.
- **Local Storage Limit:** Paper Trading SHA-256 hash chaining detects accidental edits in `localStorage`, but client-side browser storage cannot prevent full browser clearing or rebuilding a new chain locally.
- **Paid / Restricted Feeds:** Paid CoinMarketCap Pro, Token Unlocks, and Whale Alert APIs are NOT connected.
- **Historical Chart Markers:** `analysis.py:history_markers` includes in-sample bars relative to the active model; rely on `MODEL_VALIDATION.md` (purge-gap OOS) for statistical proof.
