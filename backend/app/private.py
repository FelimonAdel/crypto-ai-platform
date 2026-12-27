"""Separate, same-origin HTTPS appliance. Never mounted in the public API."""
import asyncio
import hmac
import json
import logging
import secrets
import time
from collections import deque
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from .config import FRONTEND_DIST, DATA_DIR

ORIGIN = "https://127.0.0.1:8443"
COOKIE = "__Host-felo"
PUBLIC = "https://felimonadel.github.io/crypto-ai-platform/data/intelligence.json"
audit = logging.getLogger("uvicorn.error")


def enrich(payload, path, now):
    # Local labels can only decorate an exact publisher URL and publication timestamp.
    # No URLs from this file are requested. Never let optional NLP interfere with quotes.
    try:
        if path.stat().st_size>100_000:
            return payload
        local = json.loads(path.read_text(encoding="utf-8"))
        if local.get("revision") != "8f269abebfdd9009d7d9b5e96af7e5c6bfe50b20" or not 0 <= now-local["generated"] < 86400:
            return payload
        for row in payload["insights"]["reports"]:
            tone = local["tones"].get(row["link"], {})
            if (tone.get("time")==row["time"] and tone.get("label") in ("neutral","negative","positive")):
                row["tone"]=tone["label"]
                row["toneAt"]=local["generated"]
    except (OSError,ValueError,TypeError,KeyError,AttributeError):
        pass
    return payload


def private_app(account, code):
    session = ""
    deadline = time.monotonic() + 300
    attempts = deque()
    polls = deque()

    def forget():
        nonlocal code, session, deadline
        code = session = ""
        deadline = 0
        account.disconnect()
        audit.info('{"event":"local_session_closed"}')

    @asynccontextmanager
    async def lifetime(app):
        async def expire():
            while True:
                await asyncio.sleep(2)
                if deadline and time.monotonic() >= deadline:
                    forget()
        timer = asyncio.create_task(expire())
        try:
            yield
        finally:
            timer.cancel()
            forget()

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifetime)

    @app.middleware("http")
    async def guard(req: Request, call_next):
        if (req.url.scheme != "https" or req.headers.get("host") != "127.0.0.1:8443"
                or not req.client or req.client.host != "127.0.0.1"):
            return Response(status_code=403)
        if req.url.path.startswith("/api/"):
            if (req.headers.get("origin", ORIGIN) != ORIGIN or req.headers.get("sec-fetch-site") != "same-origin"
                    or req.headers.get("x-felo") != "1" or req.url.query):
                return Response(status_code=403)
            now = time.monotonic()
            login = req.url.path == "/api/binance/session"
            queue = attempts if login else polls
            while queue and now - queue[0] > 60:
                queue.popleft()
            if len(queue) >= (5 if login else 30):
                return Response(status_code=429)
            queue.append(now)
            token = req.cookies.get(COOKIE, "")
            if not login and (not session or now >= deadline or not token.isascii()
                              or not hmac.compare_digest(token, session)):
                return Response(status_code=401)
        res = await call_next(req)
        res.headers.update({
            "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer",
            "Content-Security-Policy": "frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
        })
        return res

    @app.post("/api/binance/session")
    async def login(req: Request):
        nonlocal session, code, deadline
        candidate = req.headers.get("x-pair-code", "")
        if (not code or time.monotonic() >= deadline or not candidate.isascii()
                or not hmac.compare_digest(code, candidate)):
            audit.warning('{"event":"pairing_denied"}')
            return Response(status_code=401)
        code = ""
        session = secrets.token_urlsafe(32)
        deadline = time.monotonic() + 3600
        audit.info('{"event":"local_session_started"}')
        res = Response(status_code=204)
        res.set_cookie(COOKIE, session, max_age=3600, httponly=True, secure=True, samesite="strict", path="/")
        return res

    @app.get("/api/binance/portfolio")
    async def portfolio():
        try:
            data = await asyncio.wait_for(account.portfolio(), 50)
            if not session or time.monotonic() >= deadline:
                return Response(status_code=401)
            return JSONResponse(data)
        except PermissionError:
            forget()
            return Response(status_code=403)
        except Exception:
            audit.warning('{"event":"private_update_unavailable"}')
            return Response(status_code=503)

    @app.post("/api/binance/disconnect")
    async def disconnect():
        forget()
        res = Response(status_code=204)
        res.delete_cookie(COOKIE, secure=True, httponly=True, samesite="strict")
        return res

    @app.get("/data/intelligence.json")
    async def public_research():
        try:
            async with httpx.AsyncClient(trust_env=False, timeout=10) as client:
                data = await client.get(PUBLIC)
                data.raise_for_status()
                return JSONResponse(enrich(data.json(), DATA_DIR / "tone.json", time.time()))
        except Exception:
            return Response(status_code=503)

    if (FRONTEND_DIST / "index.html").exists():
        app.mount("/", StaticFiles(directory=FRONTEND_DIST, html=True))
    return app

