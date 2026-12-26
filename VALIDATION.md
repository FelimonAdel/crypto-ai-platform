# FELO • release evidence, 26 December 2026

## What the tests established

The starting main commit was 22c8c9122a970c52afda4466e98db0e90cb003cf. The extracted tree matched cab6c35456f76e74bc675bf0a0e0c7c3090138cd across 123 tracked files. The audit covered the inventory, dependency manifests, active entry points, old model, workflow, security boundaries, pricing and portfolio paths. It was not a line-by-line independent security review.

- The previous price decoder accepted USDT only. The prior portfolio could substitute entry price for missing marks. Some legacy horizon estimates were extrapolated. Old model comparison could return to overlapping validation data. The old deployment combined a second advisor with cached executable models and force-pushed state. Those paths are outside the current UI and deployment.
- Spot exchangeInfo returned 1,389 active pairs at one observation, not a permanent universe count. Market-only REST, combined WebSocket price updates and REST fallback were observed in Chromium. Depth and aggregate trades were read for BTCUSDT. The 20-level depth and aggregate prints are samples. They cannot establish an institution, spoofing intent, inter-exchange flows or wallet ownership.
- Six new Python cases cover causal features and purge boundaries, immutable outcomes, rollback and failed validation, synchronized correlation and chunk integrity. Seven Node cases exercise cash conservation, fees, partial sales, atomic swaps, stale/deleted/future ticks, inconsistent inputs, repeatable levels, all seven actions and switching costs. Existing parity, consistency, bridge and stress suites passed. Synthetic inputs in unit tests never enter product data.
- Browser checks traversed six routes at 1440, 390 and 360 CSS pixels, switched languages, compared simultaneous BTC marks and tested an isolated 1,000 USDT ledger. Buy 0.01 at 40,000 with 0.40 fees, sell 0.005 at 42,000 with 0.21 fees. Cash 809.39, realized 9.59. Reload, backup import and offline WAIT were exercised. Tests used local preview in headless Chromium with a test-only trust exception for the environment's network proxy. No exception is in application code. Real Android/iOS installation, OS notification delivery, personal account access and Docker runtime were not tested.
- npm audit and pip-audit on the revised default dependencies reported no known vulnerabilities in this environment. The earlier dependency graph included audit findings. The active path does not install LightGBM or load its pickles. An audit result cannot guarantee security.

## Historical and prospective measurement

[Full replay with fold statistics and input digests](backend/scripts/spot_results.json) · [Local forward run](backend/scripts/forward_check.json)

Replayed 995 complete bars per interval per symbol from Binance before Unix 1798276800. The sample uses six surviving pairs BTC, ETH, SOL, BNB, XRP and ADA against USDT. Inputs were retrieved a second time for the fixed cutoff and all ten horizon digests matched. Each horizon has its own target. Chronologically expanding train sets, separate calibration and three forward blocks use strict label-end purges. Models combine regularized logistic regression with smoothed regime frequencies. A logistic recalibration and Ridge return estimate with calibration residual bands are evaluated separately.

| 24-hour direction | Measured result |
|---|---:|
| Correct / scored | 1,317 / 2,190 |
| Directional accuracy | 60.14% |
| Fold accuracies | 74.18%, 52.87%, 53.31% |
| Mean absolute return error | 2.57 percentage points |
| Brier score / training-prior comparator | 0.2592 / 0.2539 |
| Calibration error | 14.39 percentage points |

Probability quality was worse than the baseline. The 24-hour result does not justify a buy or establish excess returns. Observations overlap in time and across correlated instruments. In the 16 non-overlapping daily steps the research policy opened zero positions, yielding 0%, cash 0%, BTC hold +0.21%, BTC trend −2.76%. The illustrative research policy uses 35 basis points for fees, spread and slippage round trip with a doubled-cost sensitivity. It assumes fills at bar boundaries. The production wallet, live depth and news gates were not backtested end to end. Intraday exit handling and realistic queue fills are absent. A fixed surviving universe leaves selection bias. Segment analysis includes negative shocks, high volatility and relative volume. There is no timestamped news-event backtest.

Three separate local worker cycles recorded 282 research observations and settled 54 by exact next target close, with 32 directions correct. These comprised 18/36 at 5 minutes and 14/18 at 15 minutes. They share only a few market times. Outcomes use a fixed candle close as anchor. Issuance occurs later and always before target close. The remaining time may be shorter than the candle horizon. These results do not initialize production counters and cannot measure 24-hour live accuracy.

## Scope limits

The market filter covers active Spot pairs. Investment screening evaluates liquid USDT pairs. Deeper model training samples up to 18 liquid instruments on four candle cadences across ten target horizons. Independent model validation, depth, sizing, data age and portfolio checks can all veto action. The 24-hour model is the only one authorized to support new entries. Validated three- and five-day deterioration may veto new exposure. A switch also needs direct correlation from 168 aligned hourly returns. A missing, incomplete or misaligned series blocks the switch. Depth is used as a size cap with configured slippage, not full book simulation. Ratings are directional. Sideways, first-hit target or stop probabilities are not calibrated and are not displayed.

Personal decisions and browser notifications require an open active session. Scheduled research can continue separately. SQLite append guards are application safeguards, not tamper-proof against database or repository administrators. Use a private device and backups. No cross-device synchronization, unattended private alerts, Telegram, trading, leverage, paid feeds, LLM or verified on-chain whale classification is included. See [source register](SOURCES.md).

## Reproduce from repository root

~~~sh
python -m unittest backend.scripts.test_station
python backend/scripts/phase2_unit_tests.py
python backend/scripts/unified_consistency_tests.py
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 python -m backend.scripts.replay > /tmp/spot.json
python -m backend.app.station
cd frontend
npm ci
npm test
npm audit
npm run build
~~~

For an optional live smoke test, install Playwright separately and serve the frontend with its real data. Run python backend/scripts/smoke_browser.py URL from the root using a clean browser profile. See the workflow for the additional Python versus TypeScript parity gates.
