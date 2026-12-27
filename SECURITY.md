# Security and privacy boundaries

## Secrets

The only supported setup is [local pairing](API_SETUP.md). Do not put Binance credentials in Git, a workflow, a browser field, a query parameter, localStorage, an environment file or a model prompt. The terminal reads the HMAC pair with hidden input. Key material is kept in process memory for one session and dropped at disconnect, expiry or exit. Python cannot promise forensic zeroization of memory, swap or crash dumps. Protect the host, full disk and browser profile.

Only https://127.0.0.1:8443 with a trusted TLS certificate is supported. No remote proxy, external bind, tunnel, script CDN or cross-origin session. The private server verifies scheme, host, client, fetch metadata, custom header and Origin when present. It rejects query strings on API routes. Single-use pairing expires after five minutes. The random, HttpOnly, Secure, SameSite=Strict host cookie expires after one hour. Five pairing attempts per minute and 30 other API calls per minute per local instance. Private responses are no-store. Only event codes are logged. Stop the process if disconnect cannot be confirmed.

Before an account read the server requires explicit Binance reading permission, known false trading and transfer flags and a recognized schema. It refuses unknown or missing critical flags and extra FIX access. Rechecks accompany REST refreshes. Permission errors close the session. A denied or incomplete response must never be fixed by granting more access. Restrict the key to your actual static outbound IP if possible. Revoke a suspected key in Binance, then issue and pair a new one.

## Outbound allowlist

- Unsigned clock read /api/v3/time. Signed GET requests to api.binance.com only. No user-supplied host, path, method, redirects, proxy configuration or arbitrary signing endpoint.
- /sapi/v1/account/apiRestrictions, /api/v3/account, /api/v3/openOrders, /api/v3/myTrades, /sapi/v1/capital/deposit/hisrec, /sapi/v1/capital/withdraw/history, /sapi/v1/asset/wallet/balance and GET history at /sapi/v1/asset/transfer. No POST to Binance. The two local POST operations create and destroy a browser session.
- The private socket only subscribes to account events with userDataStream.subscribe.signature. Untrusted events invalidate the cache. Fresh REST reads replace it. The public research proxy is a fixed GitHub Pages URL and forwards no browser credentials.

## Device and browser

New manual ledgers and local decision entries are encrypted using Web Crypto AES-GCM with a fresh IV and a non-exportable profile key. That key is stored under the same origin. This protects against reading plaintext database rows. It cannot protect against a malicious script on that origin, a compromised browser or someone using your unlocked device. GitHub Pages projects of the same host share browser origin. Use a dedicated profile or the private local build, especially if other repositories under that host are untrusted.

On first migration a sealed copy of old source strings is taken, then the new record is read back before removing the old v2 wallet. Earlier v1 data and legacy historical records may remain in their original format. Preferences, inventory, paper data and public monitoring results can be unencrypted. CSV and backup files are plaintext. Avoid sharing them. Private API responses, corrections and pairing codes are excluded from the wallet backup. Market lookups can expose requested public symbols to Binance. They never include position sizes or cost basis.

Rendered reports are treated as text. External report links are constrained by publisher and scheme. The CSP limits scripts and network destinations. Inline styles are permitted for charts. GitHub Pages cannot enforce every custom HTTP security header. The private site adds frame denial and does not register a service worker. Never paste passwords or verification codes into the assistant.

## Maintenance

Run npm audit and the Python dependency audit in an isolated environment, recheck after upgrades, and examine the actual installed versions before personal use. Do not expose debug logs or publish real responses to reproduce a fault. See [tests and residual risks](TEST_REPORT.md). No independent penetration test has been performed.
