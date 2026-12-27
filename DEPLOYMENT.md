# Deployment and recovery

## Live paths

[Static application](https://felimonadel.github.io/crypto-ai-platform/) · [Pages builds](https://github.com/FelimonAdel/crypto-ai-platform/actions/workflows/deploy-pages.yml) · [Research file](https://felimonadel.github.io/crypto-ai-platform/data/intelligence.json) · [Public forecast history](https://github.com/FelimonAdel/crypto-ai-platform/tree/spot-memory)

Use the existing Pages workflow on main. It restores the public research ledger, runs Python tests, refreshes the snapshot, runs regression checks, installs locked frontend dependencies with Node 22, runs parity and station tests and builds the artifact. It removes the obsolete ai-snapshot.json from the deployed site. The Python research job uses Python 3.12. Public scheduling is requested at minutes 13, 28, 43 and 58. Starts may be skipped, delayed or queued. No personal API keys are needed. No user data belongs on spot-memory or in any Actions secret.

## Rehearse locally

Use an isolated Python environment and run from the root on Linux or macOS. Tests use synthetic data for private operations. The station refresh and browser checks need public network access. The legacy parity generator rewrites a test fixture. Avoid committing regenerated timestamps by accident.

~~~sh
python -m pip install -r backend/requirements.txt
python -m unittest backend.scripts.test_station
python backend/scripts/phase2_unit_tests.py
python backend/scripts/unified_consistency_tests.py
OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 python -m backend.app.station
cd frontend
npm ci
npm test
npm run alerts:build
./node_modules/.bin/esbuild parity_check.ts --bundle --platform=node --format=esm --outfile=/tmp/parity_check.mjs
node /tmp/parity_check.mjs
./node_modules/.bin/esbuild consistency_test.ts --bundle --platform=node --format=esm --outfile=/tmp/consistency_test.mjs
node /tmp/consistency_test.mjs
VITE_EDGE_MODE=1 VITE_BASE_PATH=/crypto-ai-platform/ npm run build
cd ..
python -m pip install playwright
python -m playwright install chromium
python backend/scripts/smoke_browser.py https://felimonadel.github.io/crypto-ai-platform/
~~~

Verify the deployed asset name against the new build and check generated, issues, sources, universe, models and insights in the deployed research file. Use an isolated browser profile when testing restoration. Never add ignore-certificate options or private data to a production test.

## Hosting choice

[GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) remains a static personal research UI, with no secret entry or transaction handling. A separate local TLS process is the only supported account configuration. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [Render free service restrictions](https://render.com/docs/free) are reasons to verify resource ceilings, network egress, storage, sleep, account security and fixed IP before introducing cloud hosting. No external service was provisioned or purchased. No 24/7 private monitoring, outside outage monitor, email or server Web Push is deployed. Never use scheduled CI as a permanent account server.

Telegram is optional. Its existing workflow checks for configuration and uses public market observations only. No live bot test or new bot setup is required to deploy the site. Browser notifications require consent and an active page. Stale research blocks actionable recommendations even if WebSocket data arrives.

## Recovery

- Export the user's manual JSON on their device. Never commit it. The pre-change Git reference is [restore/70ec6ad-before-intelligence](https://github.com/FelimonAdel/crypto-ai-platform/tree/restore/70ec6ad-before-intelligence). A Git branch cannot back up browser data.
- Prefer reverting the faulty change in a new branch with git revert, testing and merging via fast-forward or review. Do not force-push or remove spot-memory. A full checkout of the old UI does not understand the new encrypted store. Do not reactivate the old private routes. Keep the current private service disabled during diagnosis.
- For local research version rollback, copy the stopped journal.sqlite and any associated WAL files first. Inspect the training table. Use python -m backend.app.station --db /absolute/path/to/copied.sqlite --rollback VERSION with an existing accepted version number, then refresh that copy with --db and --out pointing to isolated paths. Validate the output before promoting. This operation creates a version and does not change the live public checkpoint.
- For a failed account connection, close the process. Revoke a suspected key in Binance. Start a fresh session only after fixing the reported issue. See [API setup](API_SETUP.md).
