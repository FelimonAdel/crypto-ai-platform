# Audit of the active production path

Verified baseline [70ec6ad](https://github.com/FelimonAdel/crypto-ai-platform/commit/70ec6ad3cf13a1202e3236572b84bd401691a54e). The recovered Git tree matched d1cf6866a9b74ccea45974f1c6d8f71b9fe75975. The pre-change tree contained 159 files. Examination prioritized running modules, financial paths, feeds, tests, configuration and workflows. This is a risk-based code review, not certification of every line in every historical subsystem.

| Priority | Observed risk | Change and verification |
|---|---|---|
| 1 | Optional bridge authorization, configurable destination and partial permission checks | Replaced the active connection with same-origin TLS, explicit pairing, fixed GET paths and restrictive permission checks. Old route retired. Mock account tests plus isolated browser session. |
| 2 | Cost basis could be scaled to unmatched quantities. Third-asset fees could go unpriced. | Require reconciliation, record original fees and show missing cost instead. Weighted purchases, partial sales, unmatched quantities and duplicate trade fixtures. |
| 3 | Legacy manual ledger in plaintext, confusion after replay, fragile restore | Encrypt new writes, preserve pre-migration backup, reject stale revisions, validate imported logs, add multiple manual shelves and replay tests. |
| 4 | USDT assumption across candidate selection, eligibility and explanations | Separate research and account eligibility, hold out local quotes, require session confirmation, test denial on stale permissions, market and calendar. |
| 5 | Incomplete cost in pre-trade break-even, variable data age | Include both legs and loss cap, require recent timestamps, disable stale forecasts, use one policy and portfolio snapshot in the active app. |
| 6 | Limited macro and source context | Separate observed facts, editorial opinions and unverified headlines. Add official release calendars, direct research links, TVL and indicative FX. |
| 7 | Limited explanation, theme and accessibility support | Added daily overview, source tabs, counterarguments, ledger observations and simulator. Browser regression includes four viewport widths, offline and restore. |

## Constraints

See [architecture](ARCHITECTURE.md), [source status](SOURCES.md), [delivery report](DELIVERY.md) and [test coverage](TEST_REPORT.md). Earlier audits and alternative code paths predate this release. They do not describe the current account integration. A successful build, a public forecast, a directional hit and a profitable trade are four distinct things.
