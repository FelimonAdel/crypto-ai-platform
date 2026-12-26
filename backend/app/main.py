"""FastAPI server: REST endpoints, live WebSocket multiplexer, and SPA static serving."""
import asyncio
import contextlib
import hmac
import json
import logging
import os as _os
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .binance import stream
from .binance_account import binance_account
from .config import FRONTEND_DIST, INTERVAL_SECONDS, PRIMARY_INTERVAL
from .engine import Engine, clean, merge
from .station import cycle, journal, encode
from .config import DATA_DIR
from .experts import build_coin_decision
from .optimal import compute_optimal
from .advisor import compute_advisor
import numpy as np
import pandas as pd

logging.getLogger("httpx").setLevel(logging.WARNING)
logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(name)s] %(levelname)s: %(message)s")
log = logging.getLogger("api")

engine = Engine()
PORTFOLIO_SYNC_ONLY = _os.getenv("PORTFOLIO_SYNC_ONLY", "0").strip() == "1"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if PORTFOLIO_SYNC_ONLY:
        log.info("Running in lightweight PORTFOLIO_SYNC_ONLY mode (local Binance read-only bridge).")
        yield
        return
    if _os.getenv("LEGACY_RESEARCH") != "1":
        async def refresh():
            db=journal(DATA_DIR / "journal.sqlite")
            try:
                while True:
                    try:
                        result=await cycle(db)
                        dest=FRONTEND_DIST / "data" / "intelligence.json"
                        dest.parent.mkdir(parents=True,exist_ok=True)
                        temp=dest.with_suffix(".tmp")
                        temp.write_text(encode(result),encoding="utf-8")
                        temp.replace(dest)
                    except Exception:
                        log.exception("Spot research cycle unavailable")
                    await asyncio.sleep(1800)
            finally:
                db.close()
        job=asyncio.create_task(refresh())
        try:
            yield
        finally:
            job.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await job
        return
    await engine.start()
    try:
        yield
    finally:
        await engine.stop()


app = FastAPI(title="Crypto AI Platform", version="2.1.0", lifespan=lifespan)
_cors_env = _os.getenv("CORS_ORIGINS", "").strip()
_cors_origins = [o.strip() for o in _cors_env.split(",") if o.strip()] if _cors_env else [
    "https://felimonadel.github.io",
    "http://localhost:5173",
    "http://localhost:4173",
    "http://localhost:8000",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:4173",
    "http://127.0.0.1:8000",
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)
app.add_middleware(GZipMiddleware, minimum_size=500)


@app.middleware("http")
async def _private_network_cors_header(request: Request, call_next):
    if (request.url.path.startswith("/api/") and not request.url.path.startswith("/api/binance/")
        and _os.getenv("LEGACY_RESEARCH")!="1"):
        from fastapi.responses import JSONResponse
        return JSONResponse({"detail":"Use /data/intelligence.json and the personal decision engine."}, status_code=410)
    response = await call_next(request)
    if request.url.path.startswith("/api/binance/"):
        response.headers["Cache-Control"]="private, no-store"
    origin = request.headers.get("origin", "")
    if origin in _cors_origins:
        response.headers["Access-Control-Allow-Private-Network"] = "true"
    return response


def _require_local_client(request: Request) -> None:
    """Restrict private Binance read-only bridge strictly to loopback clients (+ optional token)."""
    host = request.client.host if request.client else ""
    if request.url.hostname not in {"localhost", "127.0.0.1", "::1","testserver"} or (request.headers.get("origin") and request.headers["origin"] not in _cors_origins):
        raise HTTPException(403,"Local requests only")
    if host not in {"127.0.0.1", "::1", "localhost", "testclient"}:
        raise HTTPException(403, detail="Binance Read-Only Bridge متاح من جهازك المحلي (127.0.0.1) فقط.")
    expected = _os.getenv("LOCAL_SYNC_TOKEN", "").strip()
    if expected:
        provided = request.headers.get("x-local-sync-token", "").strip()
        if not provided or not hmac.compare_digest(provided, expected):
            raise HTTPException(401, detail="رمز المزامنة المحلي غير صحيح.")


@app.get("/api/binance/status")
async def api_binance_status(request: Request):
    _require_local_client(request)
    return clean(await binance_account.status())


@app.get("/api/binance/portfolio")
async def api_binance_portfolio(request: Request, refresh: bool = Query(False)):
    _require_local_client(request)
    try:
        return clean(await binance_account.fetch_portfolio(refresh=refresh))
    except PermissionError as e:
        raise HTTPException(403, detail=str(e)) from e
    except RuntimeError as e:
        raise HTTPException(400, detail=str(e)) from e
    except Exception as e:  # noqa: BLE001
        log.exception("binance read-only portfolio error")
        raise HTTPException(502, detail="تعذر جلب رصيد Binance محلياً. راجع السجل في التيرمينال.") from e


@app.post("/api/binance/disconnect")
async def api_binance_disconnect(request: Request):
    _require_local_client(request)
    binance_account.clear_cache()
    return {
        "ok": True,
        "message": "تم مسح كاش جلسة المزامنة المحلية. لإلغاء الربط نهائياً احذف ملف .env أو أوقف المفتاح من Binance.",
    }


@app.get("/api/overview")
async def api_overview():
    return engine.overview()


@app.get("/api/optimal")
async def api_optimal():
    res = await compute_optimal(engine)
    return clean(res)


@app.get("/api/advisor")
async def api_advisor():
    return clean(await compute_advisor(engine))


@app.get("/api/advisor/history")
async def api_advisor_history(limit: int = Query(50, ge=1, le=200)):
    return clean(engine.db.list_advisor_history(limit))


@app.get("/api/telegram/status")
async def api_telegram_status():
    from .notifier import is_telegram_configured
    return {"configured": is_telegram_configured()}


@app.post("/api/telegram/test")
async def api_telegram_test():
    from .notifier import send_telegram_text
    ok, msg = await send_telegram_text("✅ رسالة اختبار من <b>منصة الكريبتو بالذكاء الاصطناعي</b> — التنبيهات شغالة بنجاح!")
    return {"ok": ok, "message": msg}


@app.get("/api/news")
async def api_news(symbol: str | None = None):
    from .news import NewsIntel
    if not hasattr(engine.intel, "news"):
        engine.intel.news = NewsIntel()
    fng = await engine.intel.fear_and_greed(engine)
    return clean(await engine.intel.news.sentiment_for(symbol, fng.get("value") if isinstance(fng, dict) else None))


@app.get("/api/market-pulse")
async def api_market_pulse():
    fng = await engine.intel.fear_and_greed(engine)
    btc_whale = await engine.intel.whale_positioning("BTCUSDT")
    analyzed = list(engine.analysis.values())
    total_a = len(analyzed) or 1
    up_trends = sum(1 for a in analyzed if a.get("trend") == "UP")
    rsis = [a["rsi"] for a in analyzed if a.get("rsi") is not None]
    return clean({
        "fear_greed": fng,
        "btc_whales": btc_whale,
        "breadth": {
            "analyzed": len(analyzed),
            "up_trend_pct": round(up_trends / total_a * 100, 1),
            "avg_rsi": round(float(np.mean(rsis)), 1) if rsis else None,
        },
    })


@app.get("/api/decision/{symbol}")
async def api_coin_decision(symbol: str):
    sym = symbol.upper()
    if not sym.endswith("USDT"):
        sym = sym + "USDT"
    try:
        res = await build_coin_decision(engine, sym)
        return clean(res)
    except Exception as e:  # noqa: BLE001
        log.exception("decision error for %s", sym)
        raise HTTPException(502, detail=str(e)) from e


@app.get("/api/klines/{symbol}")
async def api_klines(
    symbol: str,
    interval: str = Query("1h"),
    limit: int = Query(500, ge=10, le=1000),
):
    sym = symbol.upper()
    if interval not in INTERVAL_SECONDS:
        raise HTTPException(400, detail=f"Invalid interval: {interval}")
    try:
        df = await engine.get_df(sym, interval, limit)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, detail=str(e)) from e
    if df is None or df.empty:
        raise HTTPException(404, detail=f"No kline data for {sym}")
    return [
        {
            "time": int(t),
            "open": float(r.open),
            "high": float(r.high),
            "low": float(r.low),
            "close": float(r.close),
            "volume": float(r.volume),
        }
        for t, r in df.tail(limit).iterrows()
    ]


@app.get("/api/analysis/{symbol}")
async def api_analysis(symbol: str, interval: str = Query("1h")):
    sym = symbol.upper()
    if interval not in INTERVAL_SECONDS:
        raise HTTPException(400, detail=f"Invalid interval: {interval}")
    try:
        return await engine.full(sym, interval)
    except Exception as e:  # noqa: BLE001
        log.exception("analysis error for %s", sym)
        raise HTTPException(502, detail=str(e)) from e


@app.get("/api/signals")
async def api_signals(limit: int = Query(100, ge=1, le=500)):
    return clean(engine.db.list_signals(limit))


@app.get("/api/ai/status")
async def api_ai_status():
    return engine.ai_status()


@app.post("/api/ai/retrain")
async def api_ai_retrain():
    if engine.status != "training":
        engine.retrain_event.set()
    return {"ok": True}


@app.websocket("/ws/live")
async def ws_live(ws: WebSocket):
    await ws.accept()
    engine.clients.add(ws)
    sub_task: asyncio.Task | None = None

    async def forward_kline(sym: str, interval: str):
        path = f"/ws/{sym.lower()}@kline_{interval}"
        async for msg in stream(path):
            k = msg.get("k")
            if not k:
                continue
            bar = {
                "time": int(k["t"]) // 1000,
                "open": float(k["o"]),
                "high": float(k["h"]),
                "low": float(k["l"]),
                "close": float(k["c"]),
                "volume": float(k["v"]),
            }
            if interval == PRIMARY_INTERVAL and sym in engine.klines:
                row = pd.DataFrame([bar]).set_index("time")
                engine.klines[sym] = merge(engine.klines.get(sym), row)
            await ws.send_json({"type": "kline", "symbol": sym, "interval": interval, "data": bar})

    try:
        await ws.send_json({"type": "ai", "data": {"status": engine.status}})
        while True:
            raw = await ws.receive_text()
            try:
                data = json.loads(raw)
            except ValueError:
                continue
            action = data.get("action")
            if action == "subscribe":
                sym = str(data.get("symbol", "")).upper()
                interval = str(data.get("interval", "1h"))
                if not sym or interval not in INTERVAL_SECONDS:
                    continue
                if sub_task:
                    sub_task.cancel()
                    with contextlib.suppress(asyncio.CancelledError, Exception):
                        await sub_task
                sub_task = asyncio.create_task(forward_kline(sym, interval))
            elif action == "unsubscribe":
                if sub_task:
                    sub_task.cancel()
                    sub_task = None
    except WebSocketDisconnect:
        pass
    except Exception as e:  # noqa: BLE001
        log.debug("ws closed: %s", e)
    finally:
        engine.clients.discard(ws)
        if sub_task:
            sub_task.cancel()


# Serve built React SPA if frontend/dist exists
if (FRONTEND_DIST / "assets").exists():
    app.mount("/assets", StaticFiles(directory=str(FRONTEND_DIST / "assets")), name="assets")


@app.get("/{full_path:path}", include_in_schema=False)
async def spa_fallback(full_path: str):
    if full_path.startswith("api/") or full_path.startswith("ws/"):
        raise HTTPException(404)
    candidate = (FRONTEND_DIST / full_path).resolve()
    if full_path and candidate.is_file() and candidate.is_relative_to(FRONTEND_DIST.resolve()):
        return FileResponse(str(candidate))
    index = FRONTEND_DIST / "index.html"
    if index.is_file():
        return FileResponse(str(index))
    return {"status": "Crypto AI API running", "docs": "/docs"}
