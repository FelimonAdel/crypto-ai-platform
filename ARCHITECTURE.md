# Active architecture

| Component | Responsibility and boundary |
|---|---|
| frontend/src/main.tsx, App.tsx | React entry point and six routes. All views receive one station object. TLS loopback is the only origin where the account form is enabled. |
| station/feed.ts and live/quotes.ts | Spot metadata and trading filters, clock, REST recovery, combined public WebSocket, limited order book and trade samples, selected chart and research fetch. Active quote universe screened by turnover. |
| station/ledger.ts and vault.ts | Decimal operations, replay and reconciliation, daily observations, accounting identities, IndexedDB device encryption, revision checks and encrypted local journal. |
| station/privateSync.ts | Local authenticated view, explicit temporary missing basis, no persistence of exchange responses. Manual books cannot change a connected account. |
| station/store.ts | Assembles a current market/ledger/risk snapshot, routes one decision, history, alerts, health and comparison context. |
| station/engine.ts and guard.ts | Capital, prices, position sizing, depth, fees, alternative edge and correlation. Final local vetoes cover account, region, event calendar, safety and approved symbol set. |
| station/pulse.ts and minute.ts | Closed minute research and retrospective evaluation. Watch observations use a separate store. Account comparisons are excluded from new persistent minute observations. |
| station/views.tsx, wallet.tsx, accounts.tsx, lab.tsx and insights.tsx | Explanation, comparison, assistant, manual forms, paper book, reports, events, model diagnostics and source status. Results are derived from station data. |
| backend/app/station.py, research.py | Public market sampling, training, validation, version selection, immutable-by-insert call IDs and later outcomes. No account data. |
| backend/app/intelligence.py, context_spot.py | Low-rate public metadata and vetted references, FX, chain sampling, official calendars. The optional news_tone.py script works on public English titles only. |
| backend/app/private.py, binance_account.py | Separate loopback service. Only the server signs an enumerated set of reads. The browser holds an HttpOnly session cookie. No order placement code. |
| GitHub Actions | Periodic research, gates, static Pages publication and public ledger checkpoints on spot-memory. A separate optional Telegram job uses public data. Neither job provides an always-on server. |

## Data contracts

- A symbol is an exact exchange symbol. A reference candle close, the last tick, an executable bid/ask and an estimated cost have different meanings. There is no averaging of sources as a substitute for missing prices.
- Browser feed clocks are in milliseconds. Journal, calendar and forecast times are Unix seconds. Calendars interpret US releases in America/New_York, retain whole FOMC days in New York and render local times where an hour is available.
- Quote references include BTCUSDT as a market risk gauge. Decision candidates are independently vetted USDC and EUR symbols. No parity assumption between stablecoins and dollars.
- A manual ledger is scoped by shelf and quote. A connected view is a separate, temporary USDC valuation. Paper accounting is an independent USDT exercise. Ledger P&L is unavailable when inputs cannot be reconciled.
- Screen inputs continue to move while an older reason is shown in history. Current actions are derived once per snapshot. Stop and trim checks can use a fresh market independently of whether a model is profitable. An expired research snapshot blocks these actions too.
- Stored decisions are appended. Historical rows are not edited to match future outcomes. Local records are not a tamper-proof external audit. The public calls table and outcome table measure forecasts, not the user’s actual trades.

## Historical code

The older FastAPI application, some pages, Python parity code, Docker and third-party host templates remain for regression and historical work. They are outside the current Pages decision path. The default legacy API is disabled. Neither the old ASGI server nor a Vite proxy is the private account service.
