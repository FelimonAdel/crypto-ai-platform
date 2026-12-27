"""Single-use pairing. Run only on the owner's machine, with a trusted loopback TLS certificate."""
import argparse
import getpass
import logging
import secrets
import sys
from pathlib import Path

import uvicorn

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.app.binance_account import BinanceReadOnlyAccount
from backend.app.private import private_app, ORIGIN, FRONTEND_DIST


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--cert", required=True)
    parser.add_argument("--key", required=True, help="Local TLS private key file, not Binance credentials")
    args = parser.parse_args()
    if not sys.stdin.isatty() or not (FRONTEND_DIST / "index.html").is_file():
        sys.exit("Build frontend first, then use an interactive local terminal.")
    for name in ("httpx", "httpcore", "websockets"):
        logging.getLogger(name).setLevel(logging.CRITICAL)
    def prompt():
        account = BinanceReadOnlyAccount(getpass.getpass("Binance HMAC API Key (reading only): ").strip(),
                                         getpass.getpass("Binance HMAC Secret: ").strip())
        code = secrets.token_urlsafe(24)
        print(ORIGIN + "/#settings\nLocal pairing code (5 min, single use):", code)
        return private_app(account, code)
    uvicorn.run(prompt(), host="127.0.0.1", port=8443, ssl_certfile=args.cert, ssl_keyfile=args.key,
                proxy_headers=False, access_log=False, log_level="info")


if __name__ == "__main__":
    main()
