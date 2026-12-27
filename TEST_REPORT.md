# Release checks · 27 December 2026

Scope includes the dated calendar fallback and the build from [0173fdb](https://github.com/FelimonAdel/crypto-ai-platform/commit/0173fdbc1c111b9090d16b84917f506e7bd8325f) and the associated backend. All private fixtures use disposable values. No real account, order request, transfer, withdrawal or Telegram message was used.

| Check | Observed result |
|---|---|
| python -m unittest backend.scripts.test_station | 19 passed, including 9 guard and private integration tests. Clock/GET allowlist, dangerous and unknown permissions, malformed flags, redaction on upstream error, rate limits, exact quantity and fee reconciliation, event replay, session isolation and expiration rules for calendar and tone. |
| npm test | 35 passed, including ledger replay, duplicate CSV, tampered JSON, multiple shelves, funding-neutral changes, Decimal estimates, risk and regional vetoes, old prices, mismatched snapshots, order-book checks, notification deduplication and private snapshot validation. |
| Python legacy regressions | phase2_unit_tests.py and unified_consistency_tests.py passed, including seven consistency scenarios. These are additional regression scripts, not live trading tests. |
| TypeScript/Python gates | parity_check.ts and consistency_test.ts passed. Node alert runner bundle compiled. Production TypeScript and Vite Pages build passed. |
| Public feeds | Real WebSocket updates and REST quotes were observed. One earlier data-api.binance.vision browser attempt hit CORS. api.binance.com worked. The client now starts there and keeps the responsive official host. Network conditions differ by region. |
| Live research cycle in the workspace | 39 liquid symbols, 389 pending research estimates, 11 upcoming calendar entries, 20 report links. The BLS aggregate ICS produced no usable events. CPI and employment pages worked separately. Source success is per fetch, not permanent. |
| FinBERT opt-in | Verified the pinned tokenizer and ONNX files, ran the CPU classifier on 36 public headlines. The initially installed tokenizer API differed. Tested with tokenizers 0.22.2 and onnxruntime 1.32.0. No claim about classifier accuracy on crypto. |
| Browser regression against local Pages build | Chromium, isolated profile, all six views at 1440, 390, 360 and 320 px. Passed width, consistency, source tabs, theme, language, privacy, deposit, buy, partial sale, edit, delete, undo, encrypted reload, multiple wallets, CSV, JSON restore, offline and reconnect checks. |
| Accessibility | axe-core WCAG A/AA automatic checks on six views in light and dark themes. Corrected language button accessible name and light contrast. Repeat returned zero violations on sampled states. No manual screen-reader certification. |
| Private HTTPS browser smoke | Separate root build, ephemeral loopback TLS and mock account. Pair 204, portfolio 200, disconnect 204, balance removed from view, no readable session cookie or plaintext balance in localStorage. Outbound market requests blocked during this test. |
| Dependency checks | npm audit found no reported issue. pip-audit found no known issue in 16 selected installed Python packages. This is not a full transitive audit or a penetration test. |
| Statistical replay | [Raw results](backend/scripts/spot_results.json) and [limits](AI_MODELS.md). A successful replay did not qualify the daily strategy. |

## Test limitations

- The isolated browser harness accepted the test TLS certificate and the network proxy certificate for these tests. Production code does not disable certificate validation. Account permission checks were simulated. Test certificates and tokens never entered version control.
- No real Binance account, regional authorization, exchange-side stream reliability, production IP restriction, end-to-end live Push/Telegram delivery, paid feed, Apple device or physical Android device was tested.
- Browser widths emulate layout. They do not measure real handset battery, screen-reader use or long-term mobile suspension. Storage migration is guarded but cannot validate the owner's actual data before the owner opens the app.
- Neither 24/7 personal uptime nor portfolio return was measured. Scheduled public execution is observable in [Actions](https://github.com/FelimonAdel/crypto-ai-platform/actions). See [deployment and rerun](DEPLOYMENT.md).

## Hosted regression and follow-up

The published 6b242cc build delivered matching page assets. The six-route browser suite passed against Pages with a separate temporary profile. The proxy certificate prevented normal Chromium trust validation and service-worker registration in that run. It does not certify PWA installation. A local isolated upgrade from IndexedDB v1 to v2 retained the historical journal, sealed backup and manual balance across reload. This did not use any owner records.

The public deployment could fetch BLS CPI-U, but not the three BLS schedule pages from the runner. The follow-up retains the failed status and blocks new entries. The calendar can display a dated, last-observed schedule from the official CPI and employment pages even during an outage. The initial reference was captured on 27 December 2026 at 13:23:27 UTC. A newer cached copy takes priority. Observations from the future, events that have ended and references older than 100 days are excluded.
