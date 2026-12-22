#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT/frontend"
npm run build
cd "$ROOT/backend"
exec "$ROOT/.venv/bin/uvicorn" app.main:app --host 0.0.0.0 --port 8000
