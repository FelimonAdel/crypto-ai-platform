"""Strict multi-layer confirmation engine that distills all ~500 Binance coins down to ONE Optimal Pick."""
import asyncio
import time
from typing import TYPE_CHECKING

import numpy as np

from . import analysis as A
from .config import CLASS_HORIZON
from .indicators import add_indicators

if TYPE_CHECKING:
    from .engine import Engine

MIN_LIQUIDITY_USDT = 3_000_000.0  # avoid thin/manipulated order books


def _tf_snapshot(df) -> dict:
    if df is None or len(df) < 55:
        return {"trend": "SIDEWAYS", "score": 0.0, "rsi": None}
    ind = add_indicators(df.tail(260))
    score, _ = A.technical_analysis(ind)
    r = float(ind["rsi"].iloc[-1])
    return {
        "trend": A.trend_of(ind),
        "score": round(score, 1),
        "rsi": round(r, 1) if not np.isnan(r) else None,
    }


async def evaluate_candidate(engine: "Engine", sym: str, direction: int) -> dict | None:
    """Deep 6-gate multi-timeframe inspection of a top candidate (`direction`: +1 BUY, -1 SELL)."""
    t = engine.tickers.get(sym)
    q = engine.analysis.get(sym)
    if not t or not q:
        return None

    # Fetch 15m, 1h, 4h, 1d in parallel + full 1h trade plan/backtest
    df15, df1h, df4h, df1d, full1h = await asyncio.gather(
        engine.get_df(sym, "15m", 260),
        engine.get_df(sym, "1h", 500),
        engine.get_df(sym, "4h", 260),
        engine.get_df(sym, "1d", 220),
        engine.full(sym, "1h"),
    )
    tfs = {
        "15m": _tf_snapshot(df15),
        "1h": _tf_snapshot(df1h),
        "4h": _tf_snapshot(df4h),
        "1d": _tf_snapshot(df1d),
    }

    price = float(t["price"])
    vol_usdt = float(t.get("quote_volume", 0.0))
    prob_up = q.get("prob_up")
    exp = full1h.get("expected_returns") or q.get("expected_returns") or {}
    exp6 = exp.get(str(CLASS_HORIZON)) or exp.get("6")
    exp24 = exp.get("24")
    ml_score = q.get("ml_score")
    tech_1h = tfs["1h"]["score"]
    rsi_1h = tfs["1h"]["rsi"]
    latest = (full1h.get("indicators") or {}).get("latest") or {}
    vol_ratio = latest.get("volume_ratio") or 1.0
    adx = latest.get("adx") or 0.0
    tp = full1h.get("trade_plan") or {}
    rr = tp.get("risk_reward") or 1.0
    bt = full1h.get("backtest") or {}

    # BTC market regime check
    btc_a = engine.analysis.get("BTCUSDT", {})
    btc_t = engine.tickers.get("BTCUSDT", {})
    btc_score = btc_a.get("score") or 0.0
    btc_chg = btc_t.get("change_24h") or 0.0
    coin_chg = t.get("change_24h") or 0.0
    rel_24h = coin_chg - btc_chg

    gates = []

    # Gate 1: AI Model conviction + multi-horizon forecast alignment
    if prob_up is not None and ml_score is not None:
        if direction > 0:
            g1_ok = prob_up >= 0.55 and (exp6 is None or exp6 > 0) and (exp24 is None or exp24 > 0) and ml_score >= 15
            g1_txt = f"احتمال الصعود بالـ AI = {prob_up * 100:.1f}% وتوقع 6س ({(exp6 or 0):+.2f}%) و24س ({(exp24 or 0):+.2f}%)"
        else:
            g1_ok = prob_up <= 0.45 and (exp6 is None or exp6 < 0) and (exp24 is None or exp24 < 0) and ml_score <= -15
            g1_txt = f"احتمال الهبوط بالـ AI = {(1 - prob_up) * 100:.1f}% وتوقع 6س ({(exp6 or 0):+.2f}%) و24س ({(exp24 or 0):+.2f}%)"
    else:
        g1_ok = False
        g1_txt = "نموذج الذكاء الاصطناعي لا يزال في مرحلة التجهيز"
    gates.append({"id": "ai", "label": "تأكيد نموذج الذكاء الاصطناعي والتوقع المستقبلي", "passed": bool(g1_ok), "detail": g1_txt})

    # Gate 2: Multi-Timeframe Alignment (15m, 1h, 4h, 1d)
    aligned_tfs = []
    for k, snap in tfs.items():
        if direction > 0 and (snap["score"] >= 10 or snap["trend"] == "UP"):
            aligned_tfs.append(k)
        elif direction < 0 and (snap["score"] <= -10 or snap["trend"] == "DOWN"):
            aligned_tfs.append(k)
    core_ok = ("1h" in aligned_tfs) and ("4h" in aligned_tfs)
    g2_ok = core_ok and len(aligned_tfs) >= 3
    gates.append({
        "id": "mtf",
        "label": "توافق الفريمات الزمنية (15د + 1س + 4س + يومي)",
        "passed": bool(g2_ok),
        "detail": f"متوافق على {len(aligned_tfs)}/4 فريمات ({'، '.join(aligned_tfs) if aligned_tfs else 'لا يوجد'})",
    })

    # Gate 3: Healthy Momentum & Non-Exhausted RSI
    if direction > 0:
        rsi_ok = rsi_1h is not None and 33 <= rsi_1h <= 69
        mom_ok = tech_1h >= 18
        g3_ok = rsi_ok and mom_ok
        g3_txt = f"RSI عند {rsi_1h or 0:.1f} (منطقة صحية بدون تشبع شرائي خطر) وزخم فني {tech_1h:+.0f}"
    else:
        rsi_ok = rsi_1h is not None and 31 <= rsi_1h <= 68
        mom_ok = tech_1h <= -18
        g3_ok = rsi_ok and mom_ok
        g3_txt = f"RSI عند {rsi_1h or 0:.1f} (بدون تشبع بيعي مفرط) وضغط بيعي {tech_1h:+.0f}"
    gates.append({"id": "momentum", "label": "زخم قوي بدون تشبع سعري خطير", "passed": bool(g3_ok), "detail": g3_txt})

    # Gate 4: High Liquidity & Supporting Volume
    g4_ok = vol_usdt >= MIN_LIQUIDITY_USDT and vol_ratio >= 0.75
    gates.append({
        "id": "liquidity",
        "label": "سيولة عالية وحماية من التلاعب السعري",
        "passed": bool(g4_ok),
        "detail": f"سيولة 24س = ${vol_usdt / 1e6:.1f}M ونسبة نشاط الشمعة {vol_ratio:.2f}x",
    })

    # Gate 5: Structure & Risk-to-Reward Ratio
    g5_ok = rr >= 1.35
    gates.append({
        "id": "rr",
        "label": "معادلة العائد مقابل المخاطرة (Risk / Reward)",
        "passed": bool(g5_ok),
        "detail": f"عائد متوقع {rr:.2f} مقابل كل 1 وحدة مخاطرة مع وقف خسارة محدد بـ ATR والدعوم",
    })

    # Gate 6: Market Regime (Bitcoin & Relative Strength)
    if direction > 0:
        g6_ok = btc_score > -25 and (btc_score >= 0 or rel_24h >= 1.5)
        g6_txt = f"قوة نسبية مقابل البيتكوين {rel_24h:+.2f}% (مؤشر BTC: {btc_score:+.0f})"
    else:
        g6_ok = btc_score < 25 and (btc_score <= 0 or rel_24h <= -1.5)
        g6_txt = f"ضعف نسبي مقابل البيتكوين {rel_24h:+.2f}% (مؤشر BTC: {btc_score:+.0f})"
    gates.append({"id": "regime", "label": "توافق مناخ السوق العام والبيتكوين", "passed": bool(g6_ok), "detail": g6_txt})

    passed_count = sum(1 for g in gates if g["passed"])

    # Composite conviction index (0..100) rewarding multi-gate confirmation + AI + MTF + backtest + liquidity
    mtf_avg = sum(s["score"] for s in tfs.values()) / 4.0 * direction
    ai_edge = ((prob_up - 0.5) * direction * 200) if prob_up is not None else 0.0
    liq_bonus = min(8.0, np.log10(max(vol_usdt, 1e5) / 1e5) * 2.0)
    bt_bonus = 4.0 if (bt.get("trades") or 0) >= 4 and (bt.get("win_rate") or 0) >= 55 else 0.0
    conviction = (
        (passed_count / len(gates)) * 52.0
        + np.clip(ai_edge, -10, 22)
        + np.clip(mtf_avg * 0.35, -10, 14)
        + liq_bonus
        + bt_bonus
    )
    conviction = float(np.clip(round(conviction, 1), 0.0, 99.0))

    return {
        "symbol": sym,
        "base": engine.symbols.get(sym, sym.replace("USDT", "")),
        "direction": "BUY" if direction > 0 else "SELL",
        "signal": full1h.get("signal") or q.get("signal"),
        "price": price,
        "change_24h": coin_chg,
        "quote_volume": vol_usdt,
        "conviction_index": conviction,
        "gates_passed": passed_count,
        "gates_total": len(gates),
        "gates": gates,
        "timeframes": tfs,
        "prob_up": prob_up,
        "score": full1h.get("score"),
        "confidence": full1h.get("confidence"),
        "ml_score": full1h.get("ml_score"),
        "technical_score": full1h.get("technical_score"),
        "expected_returns": exp,
        "trade_plan": tp,
        "levels": full1h.get("levels"),
        "backtest": bt,
        "reasons": (full1h.get("reasons") or [])[:5],
        "model_version": full1h.get("model_version"),
    }


async def compute_optimal(engine: "Engine") -> dict:
    """Screen all analyzed coins and return the single best BUY pick (and single best SELL warning)."""
    now = int(time.time())
    cached = getattr(engine, "_optimal_cache", None)
    if cached and now - cached[0] < 45 and cached[1].get("model_version") == (engine.model.version if engine.model else None):
        return cached[1]

    # Stage 1: fast in-memory pre-screen across all 500+ coins
    buy_pool = []
    sell_pool = []
    for sym, a in list(engine.analysis.items()):
        t = engine.tickers.get(sym)
        if not t:
            continue
        vol = t.get("quote_volume", 0.0)
        if vol < MIN_LIQUIDITY_USDT:
            continue
        sc = a.get("score") or 0.0
        tech = a.get("technical_score") or 0.0
        ml = a.get("ml_score")
        rsi = a.get("rsi")
        # Require ML & technical not opposing each other when ML is ready
        if sc >= 15 and tech >= 5 and (ml is None or ml >= 5) and (rsi is None or rsi <= 73):
            rank_score = sc + min(15.0, np.log10(max(vol, 1e6) / 1e6) * 5.0)
            buy_pool.append((rank_score, sym))
        elif sc <= -15 and tech <= -5 and (ml is None or ml <= -5) and (rsi is None or rsi >= 27):
            rank_score = abs(sc) + min(15.0, np.log10(max(vol, 1e6) / 1e6) * 5.0)
            sell_pool.append((rank_score, sym))

    buy_pool.sort(reverse=True)
    sell_pool.sort(reverse=True)

    # Fallback if market is extremely extreme and buy_pool is empty: still inspect top 4 highest-scoring liquid coins
    if not buy_pool:
        fallback = [
            (a.get("score") or -999, sym)
            for sym, a in engine.analysis.items()
            if engine.tickers.get(sym, {}).get("quote_volume", 0) >= MIN_LIQUIDITY_USDT
        ]
        fallback.sort(reverse=True)
        buy_pool = fallback[:4]

    if not sell_pool:
        fallback_s = [
            (-(a.get("score") or 999), sym)
            for sym, a in engine.analysis.items()
            if engine.tickers.get(sym, {}).get("quote_volume", 0) >= MIN_LIQUIDITY_USDT
        ]
        fallback_s.sort(reverse=True)
        sell_pool = fallback_s[:3]

    buy_syms = [sym for _, sym in buy_pool[:6]]
    sell_syms = [sym for _, sym in sell_pool[:4]]

    buy_evals, sell_evals = await asyncio.gather(
        asyncio.gather(*(evaluate_candidate(engine, s, +1) for s in buy_syms)),
        asyncio.gather(*(evaluate_candidate(engine, s, -1) for s in sell_syms)),
    )

    buys = sorted(
        [x for x in buy_evals if x is not None],
        key=lambda x: (x["gates_passed"], x["conviction_index"]),
        reverse=True,
    )
    sells = sorted(
        [x for x in sell_evals if x is not None],
        key=lambda x: (x["gates_passed"], x["conviction_index"]),
        reverse=True,
    )

    top_buy = buys[0] if buys else None
    top_sell = sells[0] if sells else None

    # Strict safety threshold: at least 4/6 confirmation gates for an actionable Optimal Buy
    buy_qualified = bool(top_buy and top_buy["gates_passed"] >= 4 and (top_buy.get("score") or 0) >= 20)
    sell_qualified = bool(top_sell and top_sell["gates_passed"] >= 4 and (top_sell.get("score") or 0) <= -20)

    if buy_qualified:
        verdict = "OPTIMAL_BUY"
        headline = f"الفرصة المثلى للشراء الآن: {top_buy['base']}/USDT ({top_buy['gates_passed']}/{top_buy['gates_total']} بوابات تأكيد)"
    elif sell_qualified:
        verdict = "MARKET_DEFENSIVE"
        headline = (
            f"وضع حماية رأس المال: السوق يميل للهبوط — لا توجد فرصة شراء مستوفية لكل الشروط الصارمة، "
            f"وأقوى إشارة بيع/خروج على {top_sell['base']}/USDT"
        )
    else:
        verdict = "WAIT_NO_TRADE"
        headline = "وضع الانتظار الآمن: لا توجد عملة مستوفية لـ 4 بوابات تأكيد على الأقل حالياً"

    result = {
        "updated_at": now,
        "screened_coins": len(engine.analysis),
        "model_version": engine.model.version if engine.model else None,
        "ai_status": engine.status,
        "verdict": verdict,
        "headline": headline,
        "buy_qualified": buy_qualified,
        "optimal_buy": top_buy,
        "runner_up_buys": buys[1:3],
        "optimal_sell": top_sell,
        "risk_notice": (
            "ملاحظة علمية صريحة: في أسواق المال والعملات الرقمية لا يوجد نظام في العالم يضمن ربحاً بنسبة 100% بلا خطأ "
            "بسبب الأخبار المفاجئة وتقلبات السيولة؛ لذلك يختار هذا المحرك الفرصة الوحيدة الأعلى توافقاً بين 6 بوابات فحص "
            "مستقلة مع التزام صارم بوقف الخسارة."
        ),
    }
    engine._optimal_cache = (now, result)
    return result
