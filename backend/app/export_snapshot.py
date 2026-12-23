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

        ai_st = eng.ai_status()
        btc_change_1h = None
        btc_shock = False
        btc_price_now = None
        if eng.btc_ind is not None and len(eng.btc_ind) >= 55:
            b = eng.btc_ind.iloc[-1]
            prev_b = eng.btc_ind.iloc[-2]
            c = float(b["close"])
            prev_c = float(prev_b["close"])
            btc_price_now = c
            if prev_c > 0:
                btc_change_1h = round((c - prev_c) / prev_c * 100.0, 2)
                btc_shock = btc_change_1h <= -1.4
            e50 = float(b["ema50"]) if not np.isnan(b["ema50"]) else c
            e200 = float(b["ema200"]) if not np.isnan(b["ema200"]) else e50
            adx = float(b["adx"]) if not np.isnan(b["adx"]) else 18.0
            atr_p = float(b["atr"] / c * 100) if not np.isnan(b["atr"]) and c > 0 else 1.0
            if btc_shock:
                reg = {"code": "HIGH_VOL", "label_ar": "🚨 صدمة هبوط في البيتكوين — احفظ فلوسك في USDT"}
            elif atr_p >= 2.6:
                reg = {"code": "HIGH_VOL", "label_ar": "تذبذب عالي (حذر وإدارة مخاطر)"}
            elif c > e200 and e50 >= e200 and adx >= 20:
                reg = {"code": "UP_TREND", "label_ar": "سوق صاعد (أفضلية للشراء مع الاتجاه)"}
            elif c < e200 and e50 <= e200 and adx >= 20:
                reg = {"code": "DOWN_TREND", "label_ar": "سوق هابط (أفضلية لحماية رأس المال)"}
            else:
                reg = {"code": "SIDEWAYS_CHOP", "label_ar": "سوق عرضي متذبذب (تداول انتقائي)"}
            ai_st["regime"] = {
                **reg,
                "btc_adx": round(adx, 1),
                "btc_atr_pct": round(atr_p, 2),
                "btc_change_1h_pct": btc_change_1h,
                "btc_shock": btc_shock,
            }

        from .meta_learner import compute_meta_learner, evaluate_votes, record_votes
        try:
            price_map = {
                s: float(t["price"])
                for s, t in eng.tickers.items()
                if isinstance(t.get("price"), (int, float)) and t["price"] > 0
            }
            await asyncio.to_thread(evaluate_votes, eng.db, price_map)
            adv_sym = (adv or {}).get("symbol")
            adv_price = (adv or {}).get("price") or (price_map.get(adv_sym) if adv_sym else None)
            adv_sources = ((adv or {}).get("or_solution") or {}).get("sources") or []
            if adv_sym and adv_price and adv_sources:
                await asyncio.to_thread(record_votes, eng.db, adv_sym, float(adv_price), adv_sources)
            else:
                # Even during WAIT markets, sample 3 liquid leaders so Meta-Learner accumulates real 4h evaluations
                from .experts import build_coin_decision
                sample_syms = [s for s in ("BTCUSDT", "ETHUSDT", "SOLUSDT") if s in eng.klines]
                top_extra = [
                    s for s, a in sorted(
                        eng.analysis.items(),
                        key=lambda kv: abs(float(kv[1].get("score") or 0.0)),
                        reverse=True,
                    )
                    if s not in sample_syms and (eng.tickers.get(s, {}).get("quote_volume") or 0) >= 5_000_000
                ][:2]
                for s_sym in (sample_syms + top_extra)[:4]:
                    try:
                        dec = await build_coin_decision(eng, s_sym)
                        s_sources = (dec.get("or_solution") or {}).get("sources") or []
                        s_price = dec.get("price") or price_map.get(s_sym)
                        if s_price and s_sources:
                            await asyncio.to_thread(record_votes, eng.db, s_sym, float(s_price), s_sources)
                    except Exception:  # noqa: BLE001
                        continue
            ai_st["meta_learner"] = await asyncio.to_thread(compute_meta_learner, eng.db)
        except Exception as e:  # noqa: BLE001
            log.warning("meta_learner cycle skipped: %s", e)

        # Keep crypto.db well under GitHub's 50 MB recommended limit (prevent ai-state push failures)
        try:
            cutoff_ts = int(time.time()) - 45 * 86400
            with eng.db.lock:
                eng.db.conn.execute("DELETE FROM klines WHERE time < ?", (cutoff_ts,))
                eng.db.conn.commit()
                eng.db.conn.execute("VACUUM")
            log.info("Pruned old klines (>45d) & vacuumed crypto.db")
        except Exception as e:  # noqa: BLE001
            log.warning("DB prune/vacuum skipped: %s", e)

        # Build snapshot metadata + Telegram versioned alerts (blocks BUY if Consistency Validator triggers SAFE MODE)
        now_ts = int(time.time())
        snap_id = f"SNAP-{now_ts}"
        adv_sig_id = ""
        adv_ver = int(eng.db.get_state("adv_decision_version") or "0")
        if isinstance(adv, dict):
            prev_sig = eng.db.get_state("last_active_signal_id") or ""
            prev_sym_act = eng.db.get_state("last_active_sig_key") or ""
            cur_sym_act = f"{adv.get('symbol')}:{adv.get('action')}"
            if cur_sym_act != prev_sym_act or not prev_sig:
                adv_ver += 1
                eng.db.set_state("adv_decision_version", str(adv_ver))
                adv_sig_id = f"SIG-{adv.get('base') or 'MKT'}-V{adv_ver}-{str(now_ts)[-6:]}"
                eng.db.set_state("last_active_signal_id", adv_sig_id)
                eng.db.set_state("last_active_sig_key", cur_sym_act)
                if prev_sig and prev_sig != adv_sig_id:
                    adv["supersedes_signal_id"] = prev_sig
            else:
                adv_sig_id = prev_sig
            adv["signal_id"] = adv_sig_id
            adv["decision_version"] = adv_ver
            adv["snapshot_id"] = snap_id
            adv["expires_at"] = now_ts + 4 * 3600

        # Zero-spam versioned Telegram Radar + 2-hour Heartbeat during WAIT markets
        if is_telegram_configured():
            import os
            from datetime import datetime, timezone, timedelta
            from .notifier import (
                format_btc_shock_message,
                format_heartbeat_message,
                format_radar_message,
                send_telegram_text,
            )
            try:
                sent_special = False
                if btc_shock and btc_change_1h is not None:
                    last_sh = int(eng.db.get_state("last_shock_alert_ts") or "0")
                    if now_ts - last_sh >= 7200:
                        ok, msg = await send_telegram_text(format_btc_shock_message(btc_change_1h, btc_price_now))
                        log.info("Telegram shock alert: ok=%s (%s)", ok, msg)
                        if ok:
                            eng.db.set_state("last_shock_alert_ts", str(now_ts))
                            sent_special = True
                else:
                    or_sol = (adv or {}).get("or_solution") or {}
                    grade = or_sol.get("grade")
                    drift_bad = bool((ai_st.get("metrics") or {}).get("drift_alert"))
                    if (adv or {}).get("action") == "BUY" and grade in ("S+", "A") and not drift_bad:
                        key = f"{adv.get('symbol')}:{grade}:{adv_sig_id}"
                        last_key = eng.db.get_state("last_radar_key") or ""
                        last_ts = int(eng.db.get_state("last_radar_ts") or "0")
                        if key != last_key or (now_ts - last_ts >= 7200):
                            exp_str = time.strftime("%Y-%m-%d %H:%M UTC", time.gmtime(now_ts + 4 * 3600))
                            ok, msg = await send_telegram_text(
                                format_radar_message(
                                    adv,
                                    or_sol,
                                    signal_id=adv_sig_id,
                                    decision_version=adv_ver,
                                    snapshot_id=snap_id,
                                    supersedes_id=str(adv.get("supersedes_signal_id") or ""),
                                    expires_at=exp_str,
                                )
                            )
                            log.info("Telegram radar BUY alert: ok=%s (%s)", ok, msg)
                            if ok:
                                eng.db.set_state("last_radar_key", key)
                                eng.db.set_state("last_radar_ts", str(now_ts))
                                sent_special = True

                # Periodic reassuring heartbeat (default every 2 hours) so user knows monitoring is alive even on WAIT
                if not sent_special:
                    hb_sec = int(os.getenv("TELEGRAM_HEARTBEAT_SEC", "7200"))
                    last_hb = int(eng.db.get_state("last_heartbeat_ts") or "0")
                    if hb_sec > 0 and (now_ts - last_hb >= hb_sec):
                        cairo_now = datetime.now(timezone(timedelta(hours=2))).strftime("%Y-%m-%d %H:%M EET")
                        live_c = (ai_st.get("live") or {}).get("combined_hit_rate")
                        live_c_pct = round(float(live_c) * 100.0, 1) if isinstance(live_c, (int, float)) else None
                        adv_hist = eng.db.list_advisor_history(30)
                        open_calls = int((adv_hist.get("summary") or {}).get("open") or 0)
                        hb_text = format_heartbeat_message(
                            action_ar=str((adv or {}).get("action_ar") or "انتظر"),
                            regime_label=str((ai_st.get("regime") or {}).get("label_ar") or "قيد التحديث"),
                            btc_price=btc_price_now,
                            btc_change_1h_pct=btc_change_1h,
                            live_combined_pct=live_c_pct,
                            screened_coins=len(eng.analysis),
                            open_calls=open_calls,
                            signal_id=adv_sig_id,
                            decision_version=adv_ver,
                            snapshot_id=snap_id,
                            cairo_time_str=cairo_now,
                            drift_alert=bool((ai_st.get("metrics") or {}).get("drift_alert")),
                        )
                        ok, msg = await send_telegram_text(hb_text)
                        log.info("Telegram heartbeat alert: ok=%s (%s)", ok, msg)
                        if ok:
                            eng.db.set_state("last_heartbeat_ts", str(now_ts))
            except Exception as e:  # noqa: BLE001
                log.warning("Telegram radar check failed: %s", e)

        # Live Macro (CoinGecko Global) + FX Rates (open.er-api.com) + Causal Walk-Forward Backtest
        macro_payload: dict = {
            "btc_dom": None,
            "eth_dom": None,
            "total_mcap_usd": None,
            "mcap_change_24h_pct": None,
            "alt_season_note": None,
            "fx_rates": {"USDT": 1.0, "USDC": 1.0, "USD": 1.0},
            "updated_at": int(time.time()),
        }
        try:
            async with httpx.AsyncClient(timeout=10) as mclient:
                cg_res, fx_res = await asyncio.gather(
                    mclient.get("https://api.coingecko.com/api/v3/global"),
                    mclient.get("https://open.er-api.com/v6/latest/USD"),
                    return_exceptions=True,
                )
                if not isinstance(cg_res, Exception) and cg_res.status_code == 200:
                    gd = cg_res.json().get("data") or {}
                    pct_map = gd.get("market_cap_percentage") or {}
                    btc_d = float(pct_map.get("btc") or 0.0)
                    eth_d = float(pct_map.get("eth") or 0.0)
                    macro_payload["btc_dom"] = round(btc_d, 2) if btc_d else None
                    macro_payload["eth_dom"] = round(eth_d, 2) if eth_d else None
                    mcap = (gd.get("total_market_cap") or {}).get("usd")
                    macro_payload["total_mcap_usd"] = round(float(mcap), 0) if mcap else None
                    chg = gd.get("market_cap_change_percentage_24h_usd")
                    macro_payload["mcap_change_24h_pct"] = round(float(chg), 2) if chg is not None else None
                    if btc_d >= 56:
                        macro_payload["alt_season_note"] = "هيمنة بيتكوين مرتفعة (حذر في العملات البديلة)"
                    elif btc_d and btc_d <= 48:
                        macro_payload["alt_season_note"] = "مؤشر بداية موسم عملات بديلة (Alt Season)"
                    else:
                        macro_payload["alt_season_note"] = "توازن نسبي بين البيتكوين والعملات البديلة"
                if not isinstance(fx_res, Exception) and fx_res.status_code == 200:
                    rates = fx_res.json().get("rates") or {}
                    if rates.get("EUR"):
                        macro_payload["fx_rates"]["EUR"] = round(float(rates["EUR"]), 4)
                    if rates.get("EGP"):
                        macro_payload["fx_rates"]["EGP"] = round(float(rates["EGP"]), 3)
        except Exception as e:  # noqa: BLE001
            log.warning("Macro/FX fetch skipped: %s", e)

        backtest_report = None
        try:
            from .backtest_metrics import run_walkforward_backtest
            bt_syms = ranked[:20]
            bt_klines = {s: eng.klines[s] for s in bt_syms if s in eng.klines}
            backtest_report = await asyncio.to_thread(run_walkforward_backtest, bt_klines)
        except Exception as e:  # noqa: BLE001
            log.warning("Walk-forward backtest skipped: %s", e)

        from .consistency_validator import validate_snapshot_consistency
        snapshot = clean(
            {
                "generated_at": int(time.time()),
                "snapshot_id": snap_id,
                "mode": "cloud_ai_snapshot",
                "overview": eng.overview(),
                # Binance OHLCV for the dashboard while the browser connects, or when
                # public REST is unreachable. The UI labels these bars as historical.
                "hourly": {
                    symbol: eng.klines[symbol].tail(280).reset_index().values.tolist()
                    for symbol in ("BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT")
                    if symbol in eng.klines and not eng.klines[symbol].empty
                },
                "advisor": adv,
                "advisor_history": eng.db.list_advisor_history(60),
                "optimal": opt,
                "market_pulse": pulse,
                "macro": macro_payload,
                "backtest_report": backtest_report,
                "news": news_payload,
                "signals": eng.db.list_signals(120),
                "ai_status": ai_st,
                "telegram": {"configured": is_telegram_configured()},
            }
        )
        cons = validate_snapshot_consistency(snapshot)
        snapshot["consistency_report"] = cons
        if cons["safe_mode_required"] and isinstance(snapshot.get("advisor"), dict):
            snapshot["advisor"]["action"] = "WAIT"
            snapshot["advisor"]["action_ar"] = "وضع الأمان (SAFE MODE)"
            log.warning("SAFE MODE enforced by consistency validator: %s", cons["checks"])
        return snapshot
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
