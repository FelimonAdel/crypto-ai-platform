# ARCHITECTURE.md — FELO CRYPTO INTELLIGENCE (Unified Single Source of Truth)

## 1. Core Architectural Principle: ONE Central Brain

Every page, hook, alert, execution button, and assistant reads strictly from **`CentralBrainProvider`** (`frontend/src/core/centralBrain.tsx`) on the frontend and **`export_snapshot.py` + `consistency_validator.py`** on the backend.

```text
Binance Spot REST & WS + CoinGecko Macro + OpenFX + RSS News + 5-Model AI Ensemble + Whale Futures Data
                                          │
                                          ▼
                   [ Unified Market Data Engine ] (monotonic ts, snapshotId, USDC peg)
                                          │
                                          ▼
              [ OR v4 Quant Engine ] + [ Portfolio Engine (Decimal) ] + [ Risk Engine Gate ]
                                          │
                                          ▼
                 [ Unified Signal Registry ] (Signal ID, Version, Supersedes, Expires, SHA-256)
                                          │
                                          ▼
                [ Global Consistency Validator ] (20 automated checks -> SAFE MODE on fault)
                                          │
                 ┌────────────────────────┼────────────────────────┐
                 ▼                        ▼                        ▼
    [ 🎯 قراراتي | 📊 السوق | 💼 فلوسي | 🧰 الأدوات ]   [ FELO AI Assistant ]   [ Telegram Alerts ]
```

## 2. Core Modules
- **`frontend/src/core/decimal.ts` & `backend/app/decimal_utils.py`:** Fixed-point Decimal arithmetic (`ROUND_HALF_UP`) for identical money/fee/P&L math.
- **`frontend/src/core/types.ts`:** Unified contracts (`PriceEntry`, `CentralAction` 8 states, `UnifiedDecision`, `PortfolioState`, `ConsistencyReport`, `SystemHealthSnapshot`, `AuditEntry`).
- **`frontend/src/core/eventBus.ts`:** Central Event Bus + cross-tab `BroadcastChannel` (`felo_ssot_bus_v1`).
- **`frontend/src/core/decisionRegistry.ts`:** Versioned signal IDs (`SIG-{BASE}-V{N}-{SNAP}`), automatic `SUPERSEDED` / `EXPIRED` transitions, SHA-256 hash-chained local audit trail.
- **`frontend/src/core/consistencyValidator.ts` & `backend/app/consistency_validator.py`:** 20 automated consistency checks gating publication and enforcing `SAFE MODE`.
- **`frontend/src/core/centralBrain.tsx`:** Single Global Application State provider wrapping `App.tsx`.
- **`frontend/src/core/feloAssistant.ts` & `frontend/src/components/FeloAssistant.tsx`:** Deterministic Egyptian-Arabic/English personal assistant bound strictly to CentralBrain (no external LLM).
- **`frontend/src/live/quotes.ts` & `frontend/src/edge/scenarios.ts`:** Monotonic exchange-timestamp quote merging (`418/429` backoff, inflight dedup, sanity checks) and issue-anchored forecast scenarios (`referencePrice` + hourly fallback OHLCV).
- **`frontend/src/desk.css`, `DeskUI.tsx`, `Outlook.tsx`, `SpotChart.tsx`:** Self-hosted Arabic-first dark emerald trading desk UI (`@fontsource`) with responsive mobile/desktop layouts and interactive spot charts.
- **`frontend/src/components/ExecutionCard.tsx`:** Binance Spot trade link + confirmed manual execution buttons (`BUY`, `SELL`, `PARTIAL_SELL`, `Paper`, `Follow`, `Dismiss`).
- **`frontend/src/pages/SystemHealth.tsx` (`/health`):** Responsive live subsystem health, contradiction counters (never hidden), 20 checks, LTR-isolated timestamps/hashes, SHA-256 audit log.
- **`backend/app/export_snapshot.py` & `backend/app/notifier.py`:** Versioned snapshots (with hourly OHLCV fallback for top 5 pairs & `referencePrice`) + versioned Telegram alerts with `Supersedes` notices and **2-hour heartbeat** (`TELEGRAM_HEARTBEAT_SEC=7200`) during quiet `WAIT` periods.
- **`.github/workflows/deploy-pages.yml`:** CI deployment gate running Python unit/consistency tests + Py↔TS parity + TS consistency tests BEFORE publishing.

## 3. Navigation Structure (Strictly 4 Tabs Preserved)
- **`🎯 قراراتي` (`/`)** — Unified personal decision screen, execution card, open positions lifecycle monitor, FELO AI assistant.
- **`📊 السوق` (`/market`)** — Dynamic Binance Spot universe, scanner, heatmap (`/heatmap`), news (`/news`), coin charts (`/coin/:symbol`).
- **`💼 فلوسي` (`/portfolio`)** — Unified Decimal portfolio totals, deposits/withdrawals, manual & CSV import, real USDC/USDT peg, execution history.
- **`🧰 الأدوات` (`/tools`)** — System Health (`/health`), Paper Trading (`/paper`), Risk Center (`/risk`), AI Lab (`/ai`), Backtesting (`/backtest`).
