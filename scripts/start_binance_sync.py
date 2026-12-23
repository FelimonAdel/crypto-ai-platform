#!/usr/bin/env python3
"""Start the lightweight local Binance Read-Only Portfolio Sync bridge on 127.0.0.1:8000.

Security:
- Binds strictly to 127.0.0.1 (loopback only — unreachable from Wi-Fi / LAN / internet).
- Reads BINANCE_API_KEY and BINANCE_API_SECRET from local .env (never printed).
- Runs with PORTFOLIO_SYNC_ONLY=1 so it starts in <1 second without heavy ML loops.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.binance_account import load_local_env  # noqa: E402


def main() -> int:
    env_file = ROOT / ".env"
    load_local_env(env_file)

    if not os.getenv("BINANCE_API_KEY") or not os.getenv("BINANCE_API_SECRET"):
        print("\n[!] لم يتم العثور على BINANCE_API_KEY أو BINANCE_API_SECRET.")
        print(f"    1. انسخ الملف: {ROOT / 'backend' / 'env.example'}")
        print(f"       إلى:        {env_file}")
        print("    2. ضع مفتاح Binance بصلاحية Enable Reading فقط (بدون تداول أو سحب).")
        print("    3. شغّل السكربت مرة تانية.\n")
        return 1

    os.environ.setdefault("PORTFOLIO_SYNC_ONLY", "1")
    os.environ.setdefault("BINANCE_STRICT_READ_ONLY", "1")
    port = int(os.getenv("LOCAL_BRIDGE_PORT", "8000"))

    print("\n============================================================")
    print("  FELO CRYPTO INTELLIGENCE — Local Binance Read-Only Bridge")
    print("============================================================")
    print(f"  Bridge URL : http://127.0.0.1:{port}  (Loopback ONLY)")
    print("  Security   : Read-Only Enforced • Zero Trading/Withdrawals")
    print("  Open App   : https://felimonadel.github.io/crypto-ai-platform/#/portfolio")
    print("  Press Ctrl+C to stop.\n")

    import uvicorn  # noqa: WPS433

    uvicorn.run(
        "app.main:app",
        host="127.0.0.1",
        port=port,
        app_dir=str(ROOT / "backend"),
        log_level="info",
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
