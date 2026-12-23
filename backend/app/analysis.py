"""Signal engine: blends technical analysis with the AI model, builds forecasts, trade plans and Arabic reasoning."""
import math
import time

import numpy as np
import pandas as pd

from .config import CLASS_HORIZON, FEE_PCT, HORIZONS, INTERVAL_SECONDS
from .indicators import add_indicators, build_features, detect_patterns, find_levels
from .model import AIModel


def _f(x, nd=None):
    try:
        x = float(x)
    except (TypeError, ValueError):
        return None
    if math.isnan(x) or math.isinf(x):
        return None
    return round(x, nd) if nd is not None else x


def score_to_signal(s: float) -> str:
    if s >= 50:
        return "STRONG_BUY"
    if s >= 20:
        return "BUY"
    if s <= -50:
        return "STRONG_SELL"
    if s <= -20:
        return "SELL"
    return "HOLD"


def side(sig: str | None) -> int:
    if not sig:
        return 0
    return 1 if "BUY" in sig else (-1 if "SELL" in sig else 0)


# ------------------------------------------------------------------ technical
def technical_analysis(ind: pd.DataFrame) -> tuple[float, list[dict]]:
    r = ind.iloc[-1]
    prev = ind.iloc[-2] if len(ind) > 1 else r
    c = r["close"]
    score = 0.0
    reasons: list[dict] = []

    def add(pts, text, impact):
        nonlocal score
        score += pts
        reasons.append({"text": text, "impact": impact})

    if not np.isnan(r["ema200"]):
        if c > r["ema200"]:
            add(12, f"السعر فوق متوسط 200 ({(c / r['ema200'] - 1) * 100:+.1f}%) — الاتجاه العام صاعد", "bullish")
        else:
            add(-12, f"السعر تحت متوسط 200 ({(c / r['ema200'] - 1) * 100:+.1f}%) — الاتجاه العام هابط", "bearish")
    if not np.isnan(r["ema50"]):
        if r["ema20"] > r["ema50"]:
            add(10, "المتوسط 20 فوق المتوسط 50 — زخم صاعد على المدى القصير", "bullish")
        else:
            add(-10, "المتوسط 20 تحت المتوسط 50 — زخم هابط على المدى القصير", "bearish")
    if not np.isnan(r["ema200"]) and not np.isnan(r["ema50"]):
        score += 6 if r["ema50"] > r["ema200"] else -6

    rv = r["rsi"]
    if not np.isnan(rv):
        if rv < 25:
            add(18, f"RSI عند {rv:.0f} — تشبع بيعي قوي، احتمال ارتداد", "bullish")
        elif rv < 32:
            add(10, f"RSI عند {rv:.0f} — منطقة تشبع بيعي", "bullish")
        elif rv > 78:
            add(-18, f"RSI عند {rv:.0f} — تشبع شرائي قوي، احتمال تصحيح", "bearish")
        elif rv > 70:
            add(-10, f"RSI عند {rv:.0f} — منطقة تشبع شرائي", "bearish")
        elif rv >= 55:
            add(5, f"RSI عند {rv:.0f} — زخم إيجابي", "bullish")
        elif rv <= 45:
            add(-5, f"RSI عند {rv:.0f} — زخم سلبي", "bearish")

    if not np.isnan(r["macd_hist"]):
        if r["macd_hist"] > 0 and prev["macd_hist"] <= 0:
            add(14, "تقاطع MACD إيجابي حديث (إشارة شراء)", "bullish")
        elif r["macd_hist"] < 0 and prev["macd_hist"] >= 0:
            add(-14, "تقاطع MACD سلبي حديث (إشارة بيع)", "bearish")
        elif r["macd_hist"] > 0:
            add(6 if r["macd_hist"] > prev["macd_hist"] else 2, "MACD إيجابي", "bullish")
        else:
            add(-6 if r["macd_hist"] < prev["macd_hist"] else -2, "MACD سلبي", "bearish")

    if not np.isnan(r["adx"]) and r["adx"] > 25:
        if r["plus_di"] > r["minus_di"]:
            add(8, f"ADX = {r['adx']:.0f} — اتجاه صاعد قوي", "bullish")
        else:
            add(-8, f"ADX = {r['adx']:.0f} — اتجاه هابط قوي", "bearish")
    elif not np.isnan(r["adx"]):
        reasons.append({"text": f"ADX = {r['adx']:.0f} — السوق عرضي بدون اتجاه واضح", "impact": "neutral"})

    if not np.isnan(r["stoch_k"]) and not np.isnan(r["stoch_d"]):
        if r["stoch_k"] < 20 and r["stoch_k"] > r["stoch_d"]:
            add(8, "الاستوكاستك يتقاطع لأعلى من منطقة التشبع البيعي", "bullish")
        elif r["stoch_k"] > 80 and r["stoch_k"] < r["stoch_d"]:
            add(-8, "الاستوكاستك يتقاطع لأسفل من منطقة التشبع الشرائي", "bearish")

    width = r["bb_upper"] - r["bb_lower"]
    if not np.isnan(width) and width > 0:
        pos = (c - r["bb_lower"]) / width
        if pos < 0.05:
            add(8, "السعر عند/تحت الحد السفلي لبولينجر", "bullish")
        elif pos > 0.95:
            add(-8, "السعر عند/فوق الحد العلوي لبولينجر", "bearish")

    if not np.isnan(r["vol_ma20"]) and r["vol_ma20"] > 0:
        vr = r["volume"] / r["vol_ma20"]
        if vr > 1.8:
            if c > r["open"]:
                add(7, f"حجم تداول مرتفع ({vr:.1f}x) مع شمعة صاعدة — دخول مشترين", "bullish")
            else:
                add(-7, f"حجم تداول مرتفع ({vr:.1f}x) مع شمعة هابطة — ضغط بيع", "bearish")

    # simple RSI divergence over last ~30 candles
    tail = ind.tail(30)
    if len(tail) == 30 and tail["rsi"].notna().all():
        a, b = tail.iloc[:15], tail.iloc[15:]
        if b["low"].min() < a["low"].min() and b["rsi"].min() > a["rsi"].min() + 2:
            add(10, "انحراف إيجابي (Bullish Divergence) بين السعر و RSI", "bullish")
        elif b["high"].max() > a["high"].max() and b["rsi"].max() < a["rsi"].max() - 2:
            add(-10, "انحراف سلبي (Bearish Divergence) بين السعر و RSI", "bearish")

    return float(np.clip(score, -100, 100)), reasons


def trend_of(ind: pd.DataFrame) -> str:
    r = ind.iloc[-1]
    if np.isnan(r["ema50"]):
        return "SIDEWAYS"
    if r["close"] > r["ema50"] and r["ema20"] > r["ema50"]:
        return "UP"
    if r["close"] < r["ema50"] and r["ema20"] < r["ema50"]:
        return "DOWN"
    return "SIDEWAYS"


# ------------------------------------------------------------------ ML
def ml_component(pred: dict, i: int, atr_pct: float) -> tuple[float, float, dict]:
    p = float(pred["prob_up"][i])
    prob_part = np.clip((p - 0.5) / 0.12 * 100, -100, 100)
    er = float(pred[f"ret_{CLASS_HORIZON}"][i])
    vol = max(atr_pct, 1e-4) * math.sqrt(CLASS_HORIZON)
    ret_part = np.clip(er / vol * 200, -100, 100)
    exp = {str(h): round((math.exp(float(pred[f"ret_{h}"][i])) - 1) * 100, 3) for h in HORIZONS}
    return float(0.7 * prob_part + 0.3 * ret_part), p, exp


def blend(tech: float, ml: float | None, weights: dict, prob: float | None) -> tuple[float, float]:
    if ml is None:
        combined = tech
        conf = 0.25 + 0.4 * min(1, abs(tech) / 70)
        return float(combined), float(np.clip(conf, 0.05, 0.8))
    w_ml, w_t = weights.get("ml", 0.5), weights.get("technical", 0.5)
    combined = (w_ml * ml + w_t * tech) / (w_ml + w_t)
    agree = 1.0 if (np.sign(ml) == np.sign(tech) and abs(ml) > 10 and abs(tech) > 10) else 0.0
    conf = 0.3 + 0.4 * min(1, abs(combined) / 70) + 0.15 * agree + 0.15 * min(1, abs(prob - 0.5) / 0.15)
    return float(np.clip(combined, -100, 100)), float(np.clip(conf, 0.05, 0.97))


# ------------------------------------------------------------------ quick analysis (every coin, every scan)
def quick_analysis(df: pd.DataFrame, btc_ind: pd.DataFrame | None, model: AIModel | None, weights: dict) -> dict | None:
    if df is None or len(df) < 60:
        return None
    ind = add_indicators(df)
    last = ind.iloc[-1]
    tech, _ = technical_analysis(ind)
    atr_pct = float(last["atr"] / last["close"]) if not np.isnan(last["atr"]) else 0.01
    out = {"rsi": _f(last["rsi"], 2), "trend": trend_of(ind), "technical_score": round(tech, 2),
           "analyzed_at": int(time.time()), "referencePrice": float(last["close"]), "atr_pct": atr_pct}
    ml = prob = None
    exp = {}
    if model is not None and len(df) >= 210:
        feats = build_features(ind.tail(260), btc_ind)
        pred = model.predict(feats.iloc[-2:])
        ml, prob, exp = ml_component(pred, 1, atr_pct)
        # the last CLOSED candle prediction is logged for live self-evaluation
        ml_c, prob_c, exp_c = ml_component(pred, 0, atr_pct)
        tech_c, _ = technical_analysis(ind.iloc[:-1])
        comb_c, _ = blend(tech_c, ml_c, weights, prob_c)
        out["closed"] = {"candle_time": int(ind.index[-2]), "price": float(ind["close"].iloc[-2]),
                         "prob_up": prob_c, "exp_ret": exp_c[str(CLASS_HORIZON)], "tech": tech_c,
                         "ml": ml_c, "combined": comb_c}
    combined, conf = blend(tech, ml, weights, prob)
    out.update({"score": round(combined, 2), "confidence": round(conf, 3), "signal": score_to_signal(combined),
                "prob_up": _f(prob, 4), "ml_score": _f(ml, 2), "forecast_24h": exp.get("24"),
                "expected_returns": exp})
    return out


# ------------------------------------------------------------------ full analysis (coin detail page)
def full_analysis(symbol: str, interval: str, df_int: pd.DataFrame, df_1h: pd.DataFrame,
                  btc_ind: pd.DataFrame | None, model: AIModel | None, weights: dict, chart_limit: int = 500) -> dict:
    ind = add_indicators(df_int)
    last = ind.iloc[-1]
    price = float(last["close"])
    tech, reasons = technical_analysis(ind)
    atr = float(last["atr"]) if not np.isnan(last["atr"]) else price * 0.01

    ml = prob = None
    exp: dict = {}
    forecast: list = []
    markers: list = []
    backtest = {"trades": 0, "win_rate": None, "total_return_pct": None}
    ind1h = add_indicators(df_1h) if df_1h is not None and len(df_1h) >= 60 else None
    if model is not None and ind1h is not None and len(ind1h) >= 210:
        feats = build_features(ind1h.tail(chart_limit + 260), btc_ind)
        pred = model.predict(feats)
        atr_pct_1h = float(ind1h["atr"].iloc[-1] / ind1h["close"].iloc[-1])
        ml, prob, exp = ml_component(pred, len(feats) - 1, atr_pct_1h)
        # forecast path (times relative to the current 1h candle)
        t0 = int(ind1h.index[-1])
        p0 = float(ind1h["close"].iloc[-1])
        forecast.append({"time": t0, "value": p0, "lower": p0, "upper": p0})
        for h in HORIZONS:
            vals = sorted([p0 * math.exp(float(pred[k][-1])) for k in (f"lo_{h}", f"ret_{h}", f"hi_{h}")])
            forecast.append({"time": t0 + h * 3600, "value": vals[1], "lower": vals[0], "upper": vals[2]})
        if exp:
            direction = "صعود" if exp[str(CLASS_HORIZON)] > 0 else "هبوط"
            reasons.insert(0, {"text": f"الذكاء الاصطناعي: احتمال الصعود خلال {CLASS_HORIZON} ساعات = {prob * 100:.0f}% "
                                       f"والتوقع {direction} {exp[str(CLASS_HORIZON)]:+.2f}%",
                               "impact": "bullish" if prob > 0.52 else ("bearish" if prob < 0.48 else "neutral")})
        # historical AI signals + backtest on 1h history
        probs = pred["prob_up"][:-1]
        closes = ind1h["close"].reindex(feats.index).values[:-1]
        times = feats.index.values[:-1]
        trades, pos, entry_i = [], False, 0
        start = max(0, len(probs) - chart_limit)
        for i in range(start, len(probs)):
            if not pos and probs[i] >= 0.58:
                pos, entry_i = True, i
                markers.append({"time": int(times[i]), "type": "BUY", "price": float(closes[i])})
            elif pos and (i - entry_i >= CLASS_HORIZON or probs[i] < 0.45):
                pos = False
                ret = (closes[i] / closes[entry_i] - 1) * 100 - 2 * FEE_PCT
                trades.append(ret)
                markers.append({"time": int(times[i]), "type": "SELL", "price": float(closes[i])})
        if trades:
            total = (np.prod([1 + t / 100 for t in trades]) - 1) * 100
            backtest = {"trades": len(trades), "win_rate": round(float(np.mean(np.array(trades) > 0) * 100), 1),
                        "total_return_pct": round(float(total), 2)}
        if interval != "1h":
            markers = []  # markers are on 1h timestamps

    combined, conf = blend(tech, ml, weights, prob)
    signal = score_to_signal(combined)
    levels = find_levels(ind)
    patterns = detect_patterns(ind)
    for p in patterns[-3:]:
        reasons.append({"text": f"نموذج شموع: {p['name']}", "impact": p["direction"]})
    if levels["support"]:
        reasons.append({"text": f"أقرب دعم عند {levels['support'][0]:.6g}", "impact": "neutral"})
    if levels["resistance"]:
        reasons.append({"text": f"أقرب مقاومة عند {levels['resistance'][0]:.6g}", "impact": "neutral"})

    # trade plan (ATR based, adjusted to nearby levels)
    s = side(signal)
    if s > 0:
        sl = price - 1.5 * atr
        if levels["support"] and price - 3 * atr < levels["support"][0] < price:
            sl = min(sl, levels["support"][0] - 0.3 * atr)
        tp1 = price + 2 * atr
        if levels["resistance"] and price + atr < levels["resistance"][0] < price + 3 * atr:
            tp1 = levels["resistance"][0]
        tp2 = price + 3.5 * atr
        action = "BUY"
    elif s < 0:
        sl = price + 1.5 * atr
        if levels["resistance"] and price < levels["resistance"][0] < price + 3 * atr:
            sl = max(sl, levels["resistance"][0] + 0.3 * atr)
        tp1 = price - 2 * atr
        if levels["support"] and price - 3 * atr < levels["support"][0] < price - atr:
            tp1 = levels["support"][0]
        tp2 = price - 3.5 * atr
        action = "SELL"
    else:
        sl, tp1, tp2, action = price - 1.5 * atr, price + 2 * atr, price + 3.5 * atr, "WAIT"
    rr = abs(tp1 - price) / max(abs(price - sl), 1e-12)

    cut = ind.tail(chart_limit)

    def series(col):
        sr = cut[col].dropna()
        return [{"time": int(t), "value": float(v)} for t, v in sr.items()]

    latest = {
        "rsi": _f(last["rsi"], 2), "macd": _f(last["macd"]), "macd_signal": _f(last["macd_signal"]),
        "adx": _f(last["adx"], 2), "atr": _f(atr), "atr_pct": _f(atr / price * 100, 3),
        "stoch_k": _f(last["stoch_k"], 2), "stoch_d": _f(last["stoch_d"], 2),
        "ema20": _f(last["ema20"]), "ema50": _f(last["ema50"]), "ema200": _f(last["ema200"]),
        "volume_ratio": _f(last["volume"] / last["vol_ma20"], 2) if last["vol_ma20"] else None,
        "bb_position": _f((price - last["bb_lower"]) / (last["bb_upper"] - last["bb_lower"]), 3)
        if (last["bb_upper"] - last["bb_lower"]) else None,
    }
    return {
        "symbol": symbol, "interval": interval, "price": price, "signal": signal, "score": round(combined, 2),
        "confidence": round(conf, 3), "prob_up": _f(prob, 4), "technical_score": round(tech, 2),
        "ml_score": _f(ml, 2), "weights": weights if ml is not None else {"ml": 0.0, "technical": 1.0},
        "expected_returns": exp, "forecast": forecast,
        "indicators": {"series": {k: series(k) for k in (
            "ema20", "ema50", "ema200", "bb_upper", "bb_mid", "bb_lower", "rsi", "macd", "macd_signal", "macd_hist")},
            "latest": latest},
        "levels": levels, "patterns": patterns,
        "trade_plan": {"action": action, "entry": price, "stop_loss": sl, "take_profit_1": tp1,
                       "take_profit_2": tp2, "risk_reward": round(rr, 2)},
        "reasons": reasons, "history_markers": markers, "backtest": backtest,
        "model_version": model.version if model else None,
        "interval_seconds": INTERVAL_SECONDS.get(interval, 3600),
    }
