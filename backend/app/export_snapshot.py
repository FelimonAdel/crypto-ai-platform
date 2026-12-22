"""Headless AI snapshot generator for GitHub Pages + GitHub Actions self-learning cloud brain.

Can either:
1. Snapshot from an active local FastAPI server (`--from-url http://localhost:8000`), OR
2. Run a full headless cycle: load persisted SQLite + LightGBM champion, refresh Binance candles across
   all 500+ USDT coins, retrain/evaluate Champion vs Challenger when due, evaluate Advisor Track Record,
   dispatch Telegram alerts on new Exclusive Advisor decisions, and write `ai-snapshot.json`.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import logging
import time
from pathlib import Path

import httpx
import numpy as np

from .advisor import compute_advisor, evaluate_advisor_history
from .config import HISTORY_CANDLES, RETRAIN_INTERVAL_SEC, TRAIN_HISTORY_CANDLES, TRAIN_TOP_N
from .engine import Engine, clean
from .indicators import add_indicators
from .model import AIModel
from .optimal import compute_optimal

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(name)s] %(levelname)s: %(message)s")
log = logging.getLogger("snapshot")


async def export_from_url(base_url: str) -> dict:
    async with httpx.AsyncClient(base_url=base_url, timeout=60) as client:
        ov, adv, hist, opt, pulse, sigs, ai, tg = await asyncio.gather(
            client.get("/api/overview"),
            client.get("/api/advisor"),
            client.get("/api/advisor/history?limit=60"),
            client.get("/api/optimal"),
            client.get("/api/market-pulse"),
            client.get("/api/signals?limit=120"),
            client.get("/api/ai/status"),
            client.get("/api/telegram/status"),
        )
        def _j(resp, default):
            return resp.json() if resp.status_code == 200 else default

        return {
            "generated_at": int(time.time()),
            "mode": "cloud_ai_snapshot",
            "overview": ov.json(),
            "advisor": adv.json(),
            "advisor_history": _j(
                hist,
                {
                    "items": [],
                    "summary": {
                        "total": 0,
                        "open": 0,
                        "closed": 0,
                        "wins": 0,
                        "losses": 0,
                        "win_rate_pct": None,
                        "avg_pnl_pct": None,
                    },
                },
            ),
            "optimal": opt.json(),
            "market_pulse": pulse.json(),
            "signals": sigs.json(),
            "ai_status": ai.json(),
            "telegram": _j(tg, {"configured": False}),
        }


async def run_headless_cycle(force_retrain: bool = False) -> dict:
    eng = Engine()
    champ = eng.db.get_state("champion_version")
    if champ:
        eng.model = AIModel.load(int(champ))
    try:
        await eng._load_universe()
        ranked = eng.ranked_symbols()
        top, rest = ranked[:TRAIN_TOP_N], ranked[TRAIN_TOP_N:]
        log.info("Fetching deep training candles for top %d coins...", len(top))
        await asyncio.gather(*(eng._fetch_history(s, TRAIN_HISTORY_CANDLES) for s in top))
        if "BTCUSDT" in eng.klines:
            eng.btc_ind = add_indicators(eng.klines["BTCUSDT"].tail(800))

        need_train = (
            force_retrain
            or eng.model is None
            or (time.time() - eng.model.trained_at >= RETRAIN_INTERVAL_SEC * 0.85)
        )
        if need_train:
            log.info("Running self-learning LightGBM training & Champion/Challenger check...")
            await eng.train()

        log.info("Fetching candles for remaining %d coins...", len(rest))
        for i in range(0, len(rest), 40):
            await asyncio.gather(*(eng._fetch_history(s, HISTORY_CANDLES) for s in rest[i : i + 40]))

        eng.first_scan_done = True
        await eng._analyze_all()
        await asyncio.to_thread(eng._seed_walkforward)
        await asyncio.to_thread(eng._evaluate)
        await asyncio.to_thread(evaluate_advisor_history, eng)

        eng.ws_connected = True
        eng.next_training_at = int(time.time()) + 1800

        opt, adv, fng, btc_whale = await asyncio.gather(
            compute_optimal(eng),
            compute_advisor(eng, force=True),
            eng.intel.fear_and_greed(eng),
            eng.intel.whale_positioning("BTCUSDT"),
        )
        analyzed = list(eng.analysis.values())
        total_a = len(analyzed) or 1
        up_trends = sum(1 for a in analyzed if a.get("trend") == "UP")
        rsis = [a["rsi"] for a in analyzed if a.get("rsi") is not None]
        pulse = {
            "fear_greed": fng,
            "btc_whales": btc_whale,
            "breadth": {
                "analyzed": len(analyzed),
                "up_trend_pct": round(up_trends / total_a * 100, 1),
                "avg_rsi": round(float(np.mean(rsis)), 1) if rsis else None,
            },
        }
        from .notifier import is_telegram_configured
        from .news import NewsIntel
        news_intel = NewsIntel()
        news_payload = await news_intel.sentiment_for(None, fng.get("value") if isinstance(fng, dict) else None)

        return clean(
            {
                "generated_at": int(time.time()),
                "mode": "cloud_ai_snapshot",
                "overview": eng.overview(),
                "advisor": adv,
                "advisor_history": eng.db.list_advisor_history(60),
                "optimal": opt,
                "market_pulse": pulse,
                "news": news_payload,
                "signals": eng.db.list_signals(120),
                "ai_status": eng.ai_status(),
                "telegram": {"configured": is_telegram_configured()},
            }
        )
    finally:
        await eng.bn.close()
        await eng.intel.close()


async def _amain():
    p = argparse.ArgumentParser()
    p.add_argument("--out", required=True, help="Output path for ai-snapshot.json")
    p.add_argument("--from-url", default="", help="Optional running FastAPI URL to snapshot from")
    p.add_argument("--force-retrain", action="store_true")
    args = p.parse_args()

    if args.from_url:
        try:
            snap = await export_from_url(args.from_url)
        except Exception as e:  # noqa: BLE001
            log.warning("FastAPI URL %s unreachable (%s), falling back to headless cycle", args.from_url, e)
            snap = await run_headless_cycle(args.force_retrain)
    else:
        snap = await run_headless_cycle(args.force_retrain)

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(snap, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    log.info(
        "Wrote snapshot to %s (%d KB, %d coins, advisor=%s %s)",
        out_path,
        out_path.stat().st_size // 1024,
        len(snap.get("overview", {}).get("coins", [])),
        snap.get("advisor", {}).get("action"),
        snap.get("advisor", {}).get("symbol"),
    )


if __name__ == "__main__":
    asyncio.run(_amain())
