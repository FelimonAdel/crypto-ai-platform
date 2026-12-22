"""Exclusive Advisor: ONE market-wide decision (one coin, one action) — no probabilities shown.

Pipeline: 6-gate optimal screen across all coins -> 5 specialist advisors on the finalists ->
the first coin where screen AND advisors agree becomes the single exclusive decision.
"""
from __future__ import annotations

import logging
import time
from typing import TYPE_CHECKING

from .experts import FINAL_AR, build_coin_decision
from .optimal import compute_optimal

if TYPE_CHECKING:
    from .engine import Engine

log = logging.getLogger("advisor")
CACHE_SEC = 60


def _r(x):
    return float(f"{x:.6g}") if isinstance(x, (int, float)) else None


def _advisors(dec: dict) -> list[dict]:
    return [
        {"id": s["id"], "name": s["name"], "role": s["role"], "verdict": s["verdict"],
         "opinion": s.get("opinion"), "reason": s.get("summary")}
        for s in dec.get("schools", [])
    ]


def _package(engine: "Engine", action: str, dec: dict | None, why: list[str], fng: dict | None) -> dict:
    now = int(time.time())
    out = {
        "updated_at": now,
        "action": action,
        "action_ar": FINAL_AR[action],
        "screened_coins": len(engine.analysis),
        "model_version": engine.model.version if engine.model else None,
        "fear_greed": (fng or {}).get("label_ar") or (fng or {}).get("label"),
        "reasons": why[:5],
        "symbol": None, "base": None, "price": None, "plan": None, "advisors": [],
    }
    if dec:
        tp = dec.get("trade_plan") or {}
        price = dec.get("price")
        lv = dec.get("levels") or {}
        out.update(symbol=dec["symbol"], base=dec["base"], price=price, advisors=_advisors(dec),
                   or_solution=dec.get("or_solution"))
        if action == "BUY":
            out["plan"] = {"entry": _r(tp.get("entry") or price), "stop_loss": _r(tp.get("stop_loss")),
                           "take_profit_1": _r(tp.get("take_profit_1")), "take_profit_2": _r(tp.get("take_profit_2"))}
            out["headline"] = f"اشتري {dec['base']}/USDT الآن"
            out["instruction"] = (f"ادخل حول {out['plan']['entry']} — وقف الخسارة {out['plan']['stop_loss']} — "
                                  f"الهدف الأول {out['plan']['take_profit_1']} ثم {out['plan']['take_profit_2']}")
        elif action == "SELL":
            sup = (lv.get("support") or [None])[0]
            out["plan"] = {"exit": _r(price), "next_support": _r(sup)}
            out["headline"] = f"بيع {dec['base']}/USDT الآن"
            out["instruction"] = f"لو معاك {dec['base']} اخرج حول {_r(price)} — ومتشتريهاش قبل ما توصل الدعم {_r(sup)} وتأكد ارتداد"
        else:
            out["headline"] = "انتظر — متدخلش أي صفقة دلوقتي"
    if action == "WAIT" and "headline" not in out:
        out["headline"] = "انتظر — متدخلش أي صفقة دلوقتي"
    if action == "WAIT":
        out["instruction"] = "مفيش عملة عدّت كل الفحوصات واتفق عليها المستشارين؛ الحفاظ على رأس المال هو القرار الأمثل حالياً."
    return out


async def compute_advisor(engine: "Engine", force: bool = False) -> dict:
    now = int(time.time())
    cached = getattr(engine, "_advisor_cache", None)
    if cached and not force and now - cached[0] < CACHE_SEC:
        return cached[1]

    opt = await compute_optimal(engine)
    fng = None
    try:
        fng = await engine.intel.fear_and_greed(engine)
    except Exception:  # noqa: BLE001
        pass

    result = None
    # 1) BUY: the first finalist where the 6-gate screen AND the advisors' final decision are both BUY
    if opt.get("buy_qualified"):
        for cand in [opt.get("optimal_buy")] + list(opt.get("runner_up_buys") or []):
            if not cand or cand.get("gates_passed", 0) < 4:
                continue
            try:
                dec = await build_coin_decision(engine, cand["symbol"])
            except Exception as e:  # noqa: BLE001
                log.debug("advisor decision %s failed: %s", cand.get("symbol"), e)
                continue
            if dec["final"]["action"] == "BUY":
                why = [f"عدّت {cand['gates_passed']} من {cand['gates_total']} بوابات فحص صارمة"]
                why += [f"{n} أيّد الشراء" for n in dec["final"]["backed_by"]]
                result = _package(engine, "BUY", dec, why, fng)
                break

    # 2) SELL: strongest bearish coin confirmed by advisors
    if result is None and opt.get("optimal_sell"):
        cand = opt["optimal_sell"]
        if cand.get("gates_passed", 0) >= 4:
            try:
                dec = await build_coin_decision(engine, cand["symbol"])
                if dec["final"]["action"] == "SELL":
                    why = [f"أقوى إشارة هبوط في السوق ({cand['gates_passed']} من {cand['gates_total']} بوابات)"]
                    why += [f"{n} أيّد البيع" for n in dec["final"]["backed_by"]]
                    result = _package(engine, "SELL", dec, why, fng)
            except Exception as e:  # noqa: BLE001
                log.debug("advisor sell decision failed: %s", e)

    # 3) WAIT
    if result is None:
        why = [f"تم فحص {len(engine.analysis)} عملة", "مفيش اتفاق كامل بين بوابات الفحص والمستشارين الخمسة"]
        result = _package(engine, "WAIT", None, why, fng)

    prev = cached[1] if cached else None
    result["changed"] = bool(prev and (prev.get("action"), prev.get("symbol")) != (result["action"], result["symbol"]))
    result["since"] = prev.get("since", now) if prev and not result["changed"] else now
    if engine.analysis:
        engine._advisor_cache = (now, result)
        if result["action"] in ("BUY", "SELL") and result.get("symbol"):
            inserted = engine.db.record_advisor_call(result)
            if inserted is not None:
                from .notifier import notify_advisor_change
                try:
                    await notify_advisor_change(result)
                except Exception as e:  # noqa: BLE001
                    log.debug("telegram notify error: %s", e)
    return result


def evaluate_advisor_history(engine: "Engine"):
    """Evaluate OPEN advisor calls against current live price (BUY: TP1/TP2/SL; SELL: next support or +5% bounce stop)."""
    rows = engine.db.query("SELECT * FROM advisor_history WHERE status='OPEN'")
    if not rows:
        return
    now = int(time.time())
    for r in rows:
        sym = r["symbol"]
        t = engine.tickers.get(sym) or {}
        price = t.get("price")
        entry = r.get("entry")
        if not price or not entry or entry <= 0:
            continue
        action = r["action"]
        sl = r.get("stop_loss")
        tp1 = r.get("tp1")
        tp2 = r.get("tp2")
        status = None
        pnl = None
        if action == "BUY":
            if tp2 and price >= tp2:
                status, pnl = "HIT_TP2", ((price - entry) / entry) * 100.0
            elif tp1 and price >= tp1:
                status, pnl = "HIT_TP1", ((price - entry) / entry) * 100.0
            elif sl and price <= sl:
                status, pnl = "HIT_SL", ((price - entry) / entry) * 100.0
        elif action == "SELL":
            if tp1 and price <= tp1:
                status, pnl = "HIT_TP1", ((entry - price) / entry) * 100.0
            elif price >= entry * 1.05:
                status, pnl = "HIT_SL", ((entry - price) / entry) * 100.0
        if status:
            engine.db.execute(
                "UPDATE advisor_history SET status=?, closed_at=?, exit_price=?, pnl_pct=? WHERE id=?",
                (status, now, float(price), round(float(pnl), 2), r["id"]),
            )
