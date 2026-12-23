"""Expert Analyst Schools, Live Binance Futures Whale Positioning, and Global Fear & Greed Sentiment."""
import asyncio
import math
import time
from typing import TYPE_CHECKING

import httpx
import numpy as np
import pandas as pd

from . import analysis as A
from .config import CLASS_HORIZON
from .indicators import add_indicators, find_levels

if TYPE_CHECKING:
    from .engine import Engine

FNG_LABELS = {
    "Extreme Fear": "خوف شديد (منطقة تجميع تاريخية)",
    "Fear": "خوف وحذر",
    "Neutral": "محايد ومتوازن",
    "Greed": "طمع وزخم شرائي",
    "Extreme Greed": "طمع شديد (حذر من جني الأرباح)",
}


class MarketIntel:
    """Fetches and caches live institutional whale positioning (Binance Futures) & Fear/Greed index."""

    def __init__(self):
        self.http = httpx.AsyncClient(timeout=httpx.Timeout(8.0), headers={"User-Agent": "crypto-ai/2.0"})
        self.fng_cache: tuple[float, dict] | None = None
        self.whale_cache: dict[str, tuple[float, dict]] = {}

    async def close(self):
        await self.http.aclose()

    async def fear_and_greed(self, engine: "Engine") -> dict:
        now = time.time()
        if self.fng_cache and now - self.fng_cache[0] < 900:
            return self.fng_cache[1]
        val = None
        cls_en = "Neutral"
        try:
            r = await self.http.get("https://api.alternative.me/fng/", params={"limit": 1})
            if r.status_code == 200:
                item = (r.json().get("data") or [{}])[0]
                val = int(item.get("value"))
                cls_en = item.get("value_classification", "Neutral")
        except Exception:  # noqa: BLE001
            val = None

        if val is None:
            # Quantitative fallback from live market breadth across all Binance coins
            scores = [a.get("score", 0) for a in engine.analysis.values() if a.get("score") is not None]
            avg_sc = float(np.mean(scores)) if scores else 0.0
            val = int(np.clip(round(50 + avg_sc * 0.6), 5, 95))
            cls_en = (
                "Extreme Fear" if val < 22 else
                "Fear" if val < 42 else
                "Neutral" if val <= 58 else
                "Greed" if val <= 78 else "Extreme Greed"
            )

        res = {
            "value": val,
            "classification": cls_en,
            "label_ar": FNG_LABELS.get(cls_en, cls_en),
            "specialist_note": (
                "الخوف الشديد غالباً ما يسبق ارتدادات قوية للعملات ذات السيولة العالية بشرط تأكيد الفريمات."
                if val <= 25 else
                "الطمع الشديد يتطلب تشديد وقف الخسارة وعدم مطاردة الشموع الخضراء المتأخرة."
                if val >= 75 else
                "معنويات السوق تسمح بالاعتماد على إشارات الاختراق وتوافق الفريمات الزمنية."
            ),
        }
        self.fng_cache = (now, res)
        return res

    async def whale_positioning(self, symbol: str) -> dict:
        now = time.time()
        hit = self.whale_cache.get(symbol)
        if hit and now - hit[0] < 90:
            return hit[1]

        async def _get(url: str, params: dict):
            try:
                r = await self.http.get(url, params=params)
                return r.json() if r.status_code == 200 else None
            except Exception:  # noqa: BLE001
                return None

        top_ls, glob_ls, taker, prem = await asyncio.gather(
            _get("https://fapi.binance.com/futures/data/topLongShortPositionRatio",
                 {"symbol": symbol, "period": "1h", "limit": 2}),
            _get("https://fapi.binance.com/futures/data/globalLongShortAccountRatio",
                 {"symbol": symbol, "period": "1h", "limit": 2}),
            _get("https://fapi.binance.com/futures/data/takerlongshortRatio",
                 {"symbol": symbol, "period": "1h", "limit": 2}),
            _get("https://fapi.binance.com/fapi/v1/premiumIndex", {"symbol": symbol}),
        )

        if not isinstance(top_ls, list) or not top_ls:
            res = {"available": False}
            self.whale_cache[symbol] = (now, res)
            return res

        t_last = top_ls[-1]
        g_last = glob_ls[-1] if isinstance(glob_ls, list) and glob_ls else {}
        tk_last = taker[-1] if isinstance(taker, list) and taker else {}
        funding = float(prem.get("lastFundingRate", 0.0)) * 100 if isinstance(prem, dict) and "lastFundingRate" in prem else None

        res = {
            "available": True,
            "whale_long_pct": round(float(t_last.get("longAccount", 0.5)) * 100, 1),
            "whale_short_pct": round(float(t_last.get("shortAccount", 0.5)) * 100, 1),
            "whale_ratio": round(float(t_last.get("longShortRatio", 1.0)), 2),
            "retail_long_pct": round(float(g_last.get("longAccount", 0.5)) * 100, 1) if g_last else None,
            "taker_buy_sell_ratio": round(float(tk_last.get("buySellRatio", 1.0)), 3) if tk_last else None,
            "funding_rate_pct": round(funding, 4) if funding is not None else None,
        }
        self.whale_cache[symbol] = (now, res)
        if len(self.whale_cache) > 250:
            self.whale_cache.pop(next(iter(self.whale_cache)))
        return res


OPINION_AR = {"BUY": "رأيي: شراء", "SELL": "رأيي: بيع", "WAIT": "رأيي: انتظار"}
FINAL_AR = {"BUY": "اشتري", "SELL": "بيع", "WAIT": "انتظر"}


def _verdict(score: float) -> str:
    if score >= 18:
        return "BUY"
    if score <= -18:
        return "SELL"
    return "WAIT"


def _smc_school(df_1h: pd.DataFrame, levels: dict) -> dict:
    """School 1: Smart Money Concepts (SMC) & Market Structure Specialist."""
    d = df_1h.tail(120)
    if len(d) < 40:
        return {
            "id": "smc", "name": "مدرسة Smart Money وهيكل السوق",
            "role": "متخصص Price Action & SMC", "verdict": "WAIT", "score": 0.0,
            "summary": "بيانات الشموع غير كافية لتحليل هيكل السوق.", "points": [],
        }
    ind = add_indicators(d)
    c = float(ind["close"].iloc[-1])
    o = float(ind["open"].iloc[-1])
    h = float(ind["high"].iloc[-1])
    l = float(ind["low"].iloc[-1])
    atr = float(ind["atr"].iloc[-1]) if not math.isnan(float(ind["atr"].iloc[-1])) else c * 0.01

    # Compare last two 20-bar structure windows (HH/HL vs LH/LL) + Break of Structure (BOS)
    prev_w = ind.iloc[-45:-20]
    curr_w = ind.iloc[-20:-1]
    prev_hi, prev_lo = float(prev_w["high"].max()), float(prev_w["low"].min())
    curr_hi, curr_lo = float(curr_w["high"].max()), float(curr_w["low"].min())

    score = 0.0
    pts = []
    if c > curr_hi:
        score += 38
        pts.append(f"كسر هيكل صاعد مباشر (Bullish BOS) أعلى القمة القريبة {curr_hi:.6g}")
    elif c < curr_lo:
        score -= 38
        pts.append(f"كسر هيكل هابط مباشر (Bearish BOS) أسفل القاع القريب {curr_lo:.6g}")
    elif curr_hi > prev_hi and curr_lo > prev_lo:
        score += 24
        pts.append("هيكل السوق صاعد (قمم وقيعان متصاعدة HH / HL)")
    elif curr_hi < prev_hi and curr_lo < prev_lo:
        score -= 24
        pts.append("هيكل السوق هابط (قمم وقيعان متناقصة LH / LL)")
    else:
        pts.append("السعر يتحرك داخل نطاق تجميع/تصريف عرضي بين القمة والقاع")

    # Liquidity Sweep check on recent 3 candles
    recent3_low = float(ind["low"].iloc[-4:-1].min())
    recent3_high = float(ind["high"].iloc[-4:-1].max())
    lower_wick = min(o, c) - l
    upper_wick = h - max(o, c)
    if l < recent3_low and c > recent3_low and lower_wick > atr * 0.45:
        score += 22
        pts.append("سحب سيولة شرائي (Liquidity Sweep) أسفل قاع قريب مع إغلاق قوي لأعلى")
    elif h > recent3_high and c < recent3_high and upper_wick > atr * 0.45:
        score -= 22
        pts.append("سحب سيولة بيعي (Upthrust / Sweep) أعلى قمة قريبة مع رفض سعري لأسفل")

    # Proximity to Order Block / Support & Resistance
    sup = (levels or {}).get("support") or []
    res = (levels or {}).get("resistance") or []
    if sup and (c - sup[0]) <= 1.2 * atr:
        score += 16
        pts.append(f"السعر يرتكز مباشرة أعلى منطقة طلب ودعم قوي ({sup[0]:.6g})")
    if res and (res[0] - c) <= 1.0 * atr:
        score -= 14
        pts.append(f"السعر يواجه منطقة عرض ومقاومة قريبة ({res[0]:.6g})")

    score = float(np.clip(round(score, 1), -100, 100))
    v = _verdict(score)
    summary = (
        "هيكل السوق وحركة السعر يدعمان التمركز الشرائي مع احترام مناطق الطلب."
        if v == "BUY" else
        "هيكل السوق يظهر ضغط تصريف وكسر مستويات دعم، الأفضل الحذر أو البيع."
        if v == "SELL" else
        "السعر في منطقة توازن هيكلي؛ الانتظار لحين كسر واضح (BOS) أو إعادة اختبار دعم."
    )
    return {
        "id": "smc", "name": "مدرسة Smart Money وهيكل السوق",
        "role": "متخصص Price Action & SMC", "verdict": v, "score": score,
        "summary": summary, "points": pts[:3],
    }


def _whale_school(ind_1h: pd.DataFrame, whale: dict) -> dict:
    """School 2: Institutional Whales, Futures Positioning & Order-Flow Specialist."""
    score = 0.0
    pts = []
    last = ind_1h.iloc[-1]
    vol_ma = float(last["vol_ma20"]) if not math.isnan(float(last["vol_ma20"])) and last["vol_ma20"] else 1.0
    vr = float(last["volume"]) / vol_ma
    obv_diff = float(ind_1h["obv"].iloc[-1] - ind_1h["obv"].iloc[-12]) if len(ind_1h) >= 15 else 0.0

    if whale.get("available"):
        wl = whale["whale_long_pct"]
        wr = whale["whale_ratio"]
        tk = whale.get("taker_buy_sell_ratio")
        fr = whale.get("funding_rate_pct")
        rl = whale.get("retail_long_pct")

        if wl >= 58:
            score += 26
            pts.append(f"كبار المتداولين والحيتان متمركزون شراء بنسبة {wl:.1f}% (نسبة L/S = {wr:.2f})")
        elif wl <= 44:
            score -= 26
            pts.append(f"كبار المتداولين يميلون للبيع بنسبة {whale['whale_short_pct']:.1f}% (نسبة L/S = {wr:.2f})")
        else:
            pts.append(f"تمركز كبار المتداولين متوازن ({wl:.1f}% شراء مقابل {whale['whale_short_pct']:.1f}% بيع)")

        if tk is not None:
            if tk >= 1.06:
                score += 24
                pts.append(f"سيولة شرائية هجومية مباشرة (Taker Buy/Sell = {tk:.2f}x لصالح المشترين)")
            elif tk <= 0.94:
                score -= 24
                pts.append(f"ضغط بيع هجومي مباشر في السوق (Taker Buy/Sell = {tk:.2f}x لصالح البائعين)")

        if fr is not None:
            if fr < -0.015 and wl >= 54:
                score += 16
                pts.append(f"تمويل سالب ({fr:+.3f}%) مع شراء حيتان — احتمالية ضغط بيعي عكسي (Short Squeeze)")
            elif fr > 0.045:
                score -= 14
                pts.append(f"معدل تمويل مرتفع ({fr:+.3f}%) ينذر بتكدس مضاربين واحتمال تصفية مراكز")

        if rl is not None and wl - rl >= 8:
            score += 10
            pts.append(f"الحيتان يشترون ({wl:.0f}%) عكس تردد الأفراد ({rl:.0f}%) — تجميع مؤسسي")
    else:
        pts.append("العملة تتداول فوري (Spot) فقط — التحليل مبني على تدفق السيولة التراكمي OBV")

    if obv_diff > 0:
        score += 14
        pts.append("مؤشر السيولة التراكمية OBV في اتجاه تجميع صاعد آخر 12 ساعة")
    elif obv_diff < 0:
        score -= 14
        pts.append("مؤشر السيولة التراكمية OBV يظهر خروج سيولة آخر 12 ساعة")

    if vr >= 1.5:
        if last["close"] >= last["open"]:
            score += 14
            pts.append(f"طفرة حجم تداول ({vr:.1f}x ضعف المتوسط) تدعم الشمعة الصاعدة")
        else:
            score -= 14
            pts.append(f"طفرة حجم تداول بيعية ({vr:.1f}x ضعف المتوسط) تضغط على السعر")

    score = float(np.clip(round(score, 1), -100, 100))
    v = _verdict(score)
    summary = (
        "تدفق السيولة وتمركز كبار المتداولين يميلان بوضوح لصالح المشترين."
        if v == "BUY" else
        "بيانات العقود والسيولة الفورية تظهر تفوق البائعين وخروج سيولة."
        if v == "SELL" else
        "تدفق السيولة وتمركز الحيتان في حالة ترقب بدون انحياز حاد."
    )
    return {
        "id": "whales", "name": "مدرسة الحيتان وتدفق السيولة",
        "role": "متخصص Order-Flow & Institutional Data", "verdict": v, "score": score,
        "summary": summary, "points": pts[:3],
    }


def _mtf_trend_school(tfs: dict, ind_1h: pd.DataFrame) -> dict:
    """School 3: Multi-Timeframe Trend & Moving Averages Specialist."""
    weights = {"15m": 0.15, "1h": 0.30, "4h": 0.30, "1d": 0.25}
    w_score = sum(tfs[k]["score"] * w for k, w in weights.items() if k in tfs)
    up_tfs = [k for k, v in tfs.items() if v["trend"] == "UP" or v["score"] >= 12]
    dn_tfs = [k for k, v in tfs.items() if v["trend"] == "DOWN" or v["score"] <= -12]

    last = ind_1h.iloc[-1]
    adx = float(last["adx"]) if not math.isnan(float(last["adx"])) else 20.0
    pts = [f"الفريمات الصاعدة ({len(up_tfs)}/4): {', '.join(up_tfs) if up_tfs else 'لا يوجد'} | الهابطة ({len(dn_tfs)}/4): {', '.join(dn_tfs) if dn_tfs else 'لا يوجد'}"]

    if not math.isnan(float(last["ema200"])):
        dist200 = (float(last["close"]) / float(last["ema200"]) - 1) * 100
        pts.append(f"موقع السعر من متوسط EMA200 الأساسي: {dist200:+.2f}%")

    if adx >= 25:
        w_score *= 1.15
        pts.append(f"قوة الاتجاه ADX مرتفعة ({adx:.0f}) — الاتجاه الحالي حقيقي وقوي")
    else:
        pts.append(f"قوة الاتجاه ADX هادئة ({adx:.0f}) — السوق يميل للتذبذب العرضي")

    score = float(np.clip(round(w_score, 1), -100, 100))
    v = _verdict(score)
    summary = (
        "توافق إيجابي عبر الفريمات الزمنية يدعم استمرار المسار الصاعد."
        if v == "BUY" else
        "المتوسطات والفريمات الكبرى تضغط لأسفل؛ الشراء عكس الاتجاه عالي المخاطرة."
        if v == "SELL" else
        "تضارب بين الفريمات القصيرة والكبيرة؛ يفضل انتظار توحد الاتجاه."
    )
    return {
        "id": "trend", "name": "مدرسة الاتجاه والفريمات المتعددة",
        "role": "متخصص Multi-Timeframe Trend", "verdict": v, "score": score,
        "summary": summary, "points": pts[:3],
    }


def _momentum_school(ind_1h: pd.DataFrame) -> dict:
    """School 4: Momentum, Oscillators & Volatility Squeeze Specialist."""
    r = ind_1h.iloc[-1]
    prev = ind_1h.iloc[-2] if len(ind_1h) > 1 else r
    score = 0.0
    pts = []

    rv = float(r["rsi"]) if not math.isnan(float(r["rsi"])) else 50.0
    if rv < 28:
        score += 30
        pts.append(f"مؤشر RSI في تشبع بيعي حاد ({rv:.1f}) — فرصة ارتداد فني قريبة")
    elif 52 <= rv <= 67:
        score += 18
        pts.append(f"مؤشر RSI في نطاق زخم صاعد صحي ({rv:.1f}) بدون تشبع خطر")
    elif rv > 74:
        score -= 28
        pts.append(f"مؤشر RSI متضخم في تشبع شرائي ({rv:.1f}) — خطر جني أرباح")
    elif 33 <= rv <= 46:
        score -= 15
        pts.append(f"مؤشر RSI في منطقة زخم ضعيف ({rv:.1f}) تحت مستوى 50")
    else:
        pts.append(f"مؤشر القوة النسبية RSI متوازن عند {rv:.1f}")

    mh, pmh = float(r["macd_hist"]), float(prev["macd_hist"])
    if not math.isnan(mh):
        if mh > 0 and pmh <= 0:
            score += 26
            pts.append("تقاطع شرائي جديد على MACD Histogram")
        elif mh < 0 and pmh >= 0:
            score -= 26
            pts.append("تقاطع بيعي جديد على MACD Histogram")
        elif mh > 0 and mh > pmh:
            score += 14
            pts.append("تسارع إيجابي متزايد في زخم MACD")
        elif mh < 0 and mh < pmh:
            score -= 14
            pts.append("تسارع سلبي متزايد في زخم MACD")

    sk, sd = float(r["stoch_k"]), float(r["stoch_d"])
    if not math.isnan(sk) and not math.isnan(sd):
        if sk < 25 and sk > sd:
            score += 16
            pts.append(f"ستوكاستيك يرتد صعوداً من التشبع البيعي ({sk:.0f}/{sd:.0f})")
        elif sk > 78 and sk < sd:
            score -= 16
            pts.append(f"ستوكاستيك ينعكس هبوطاً من التشبع الشرائي ({sk:.0f}/{sd:.0f})")

    score = float(np.clip(round(score, 1), -100, 100))
    v = _verdict(score)
    summary = (
        "مؤشرات الزخم والتسارع تؤيد دخول المشترين بدون تضخم سعري."
        if v == "BUY" else
        "مؤشرات الزخم تظهر ضعفاً أو تشبعاً يستدعي الحذر وجني الأرباح."
        if v == "SELL" else
        "مؤشرات التذبذب في المنطقة المحايدة بانتظار دفعة زخم جديدة."
    )
    return {
        "id": "momentum", "name": "مدرسة الزخم والانحرافات السعرية",
        "role": "متخصص Momentum & Oscillators", "verdict": v, "score": score,
        "summary": summary, "points": pts[:3],
    }


def _quant_ai_school(full_1h: dict) -> dict:
    """School 5: Quantitative & Self-Learning AI Specialist."""
    ml = full_1h.get("ml_score")
    prob = full_1h.get("prob_up")
    exp = full_1h.get("expected_returns") or {}
    bt = full_1h.get("backtest") or {}
    tp = full_1h.get("trade_plan") or {}
    rr = tp.get("risk_reward") or 1.0
    ver = full_1h.get("model_version")

    pts = []
    if ml is not None and prob is not None:
        score = float(ml)
        pts.append(f"نموذج التعلم الذاتي LightGBM (v{ver}): احتمال الصعود خلال {CLASS_HORIZON}س = {prob * 100:.1f}%")
        if "6" in exp or "24" in exp:
            pts.append(f"المسار الكمّي المتوقع: بعد 6س ({exp.get('6', 0):+.2f}%) وبعد 24س ({exp.get('24', 0):+.2f}%)")
    else:
        score = float(full_1h.get("score") or 0.0)
        pts.append("النموذج الكمّي في طور التحديث المستمر على أحدث الشموع")

    if (bt.get("trades") or 0) >= 3 and bt.get("win_rate") is not None:
        wr = bt["win_rate"]
        pts.append(f"الاختبار الرجعي على هيستوري العملة: نجاح {wr:.1f}% عبر {bt['trades']} صفقة (R:R = 1:{rr:.2f})")
        if wr >= 58 and score > 0:
            score = min(100.0, score + 10.0)
        elif wr < 40 and score > 0:
            score = max(-100.0, score - 8.0)

    score = float(np.clip(round(score, 1), -100, 100))
    v = _verdict(score)
    summary = (
        "النماذج الإحصائية والتوقع المستقبلي للـ AI يرجحان كفة الصعود."
        if v == "BUY" else
        "التوقع الإحصائي للـ AI يرجح احتمالية التراجع خلال الساعات القادمة."
        if v == "SELL" else
        "الاحتمالات الإحصائية متقاربة؛ لا توجد أفضلية كمّية حادة حالياً."
    )
    return {
        "id": "quant_ai", "name": "المدرسة الكمّية والذكاء الاصطناعي",
        "role": "متخصص Quant & Self-Learning AI", "verdict": v, "score": score,
        "summary": summary, "points": pts[:3],
    }


async def build_coin_decision(engine: "Engine", symbol: str, full_1h: dict | None = None) -> dict:
    """Run all 5 specialist schools + whale positioning + multi-timeframe + AI to produce the optimal decision for `symbol`."""
    sym = symbol.upper()
    df15, df1h, df4h, df1d, whale, fng = await asyncio.gather(
        engine.get_df(sym, "15m", 260),
        engine.get_df(sym, "1h", 500),
        engine.get_df(sym, "4h", 260),
        engine.get_df(sym, "1d", 220),
        engine.intel.whale_positioning(sym),
        engine.intel.fear_and_greed(engine),
    )
    if full_1h is None:
        full_1h = await engine.full(sym, "1h")

    def _snap(df):
        if df is None or len(df) < 55:
            return {"trend": "SIDEWAYS", "score": 0.0, "rsi": None}
        ind = add_indicators(df.tail(260))
        sc, _ = A.technical_analysis(ind)
        rv = float(ind["rsi"].iloc[-1])
        return {"trend": A.trend_of(ind), "score": round(sc, 1), "rsi": round(rv, 1) if not math.isnan(rv) else None}

    tfs = {"15m": _snap(df15), "1h": _snap(df1h), "4h": _snap(df4h), "1d": _snap(df1d)}
    ind1h = add_indicators(df1h.tail(300))
    levels = full_1h.get("levels") or find_levels(ind1h)

    schools = [
        _quant_ai_school(full_1h),
        _smc_school(df1h, levels),
        _whale_school(ind1h, whale),
        _mtf_trend_school(tfs, ind1h),
        _momentum_school(ind1h),
    ]

    buy_votes = sum(1 for s in schools if s["verdict"] == "BUY")
    sell_votes = sum(1 for s in schools if s["verdict"] == "SELL")
    wait_votes = len(schools) - buy_votes - sell_votes

    # Weighted specialist + AI consensus
    w_map = {"quant_ai": 0.30, "smc": 0.20, "whales": 0.20, "trend": 0.18, "momentum": 0.12}
    consensus_score = round(sum(s["score"] * w_map[s["id"]] for s in schools), 1)
    action = A.score_to_signal(consensus_score)
    # Require majority alignment so contradictory signals become HOLD/WAIT for safety
    if "BUY" in action and sell_votes >= 3:
        action = "HOLD"
    elif "SELL" in action and buy_votes >= 3:
        action = "HOLD"

    base = engine.symbols.get(sym, sym.replace("USDT", ""))
    tp = full_1h.get("trade_plan") or {}
    t = engine.tickers.get(sym, {})
    price = float(t.get("price") or full_1h.get("price") or ind1h["close"].iloc[-1])

    if "BUY" in action:
        action_ar = "شراء قوي ومؤكد" if action == "STRONG_BUY" else "قرار شراء"
        headline = f"أحسن قرار لـ {base}/USDT الآن: {action_ar} (توافق {buy_votes} من 5 مدارس متخصصين)"
        advice = (
            f"أفضل خطة تنفيذ: دخول حول {price:.6g} مع وقف خسارة صارم عند {tp.get('stop_loss', price * 0.97):.6g} "
            f"وجني أرباح تدريجي عند الهدف الأول {tp.get('take_profit_1', price * 1.03):.6g} ثم الهدف الثاني {tp.get('take_profit_2', price * 1.06):.6g}."
        )
    elif "SELL" in action:
        action_ar = "بيع قوي / خروج وحماية أرباح" if action == "STRONG_SELL" else "قرار بيع / تجنب الشراء الآن"
        headline = f"أحسن قرار لـ {base}/USDT الآن: {action_ar} (تحذير {sell_votes} من 5 مدارس متخصصين)"
        advice = (
            f"لو معاك العملة فالأفضل تأمين أرباحك أو الالتزام بوقف حماية صارم، ولو بتفكر تشتري فالأفضل الانتظار "
            f"لأن الزخم والنماذج بيرجحوا تراجع السعر نحو الدعوم ({(levels.get('support') or [price * 0.96])[0]:.6g})."
        )
    else:
        headline = f"أحسن قرار لـ {base}/USDT الآن: انتظار ومراقبة ({buy_votes} شراء مقابل {sell_votes} بيع و{wait_votes} محايد)"
        sup0 = (levels.get("support") or [price * 0.97])[0]
        res0 = (levels.get("resistance") or [price * 1.03])[0]
        advice = (
            f"آراء المدارس منقسمة حالياً؛ الدخول الذكي يكون إما بعد اختراق المقاومة {res0:.6g} بإغلاق شمعة ساعة "
            f"أو انتظار إعادة اختبار الدعم {sup0:.6g} بظهور شمعة ارتداد."
        )

    # Fetch live news & run Operations Research (OR) optimization to resolve contradictions
    from .news import NewsIntel
    from .optimizer import solve_or_decision
    if not hasattr(engine.intel, "news"):
        engine.intel.news = NewsIntel()
    news_info = await engine.intel.news.sentiment_for(sym, fng.get("value") if isinstance(fng, dict) else None)
    # Compute BTC market regime for OR v2 calibration (HIGH_VOL / UP_TREND / DOWN_TREND / SIDEWAYS_CHOP)
    regime_code = getattr(engine, "market_regime", None)
    btc_ind = getattr(engine, "btc_ind", None)
    if not regime_code and btc_ind is not None and len(btc_ind) >= 55:
        try:
            b = btc_ind.iloc[-1]
            c_val = float(b["close"])
            e50 = float(b["ema50"]) if b["ema50"] == b["ema50"] else c_val
            e200 = float(b["ema200"]) if b["ema200"] == b["ema200"] else e50
            adx_v = float(b["adx"]) if b["adx"] == b["adx"] else 18.0
            atr_p = float(b["atr"] / c_val * 100) if b["atr"] == b["atr"] and c_val > 0 else 1.0
            if atr_p >= 2.6:
                regime_code = "HIGH_VOL"
            elif c_val > e200 and e50 >= e200 and adx_v >= 20:
                regime_code = "UP_TREND"
            elif c_val < e200 and e50 <= e200 and adx_v >= 20:
                regime_code = "DOWN_TREND"
            else:
                regime_code = "SIDEWAYS_CHOP"
        except Exception:
            regime_code = None

    from .meta_learner import compute_meta_learner
    from .quant_indicators import compute_quant_bundle
    try:
        ml_meta = compute_meta_learner(engine.db)
        meta_w = ml_meta.get("learned_weights")
    except Exception:
        meta_w = None

    quant_bundle = compute_quant_bundle(ind1h, btc_ind)
    last_ts = int(ind1h.index[-1]) if len(ind1h) else None
    data_age_sec = (time.time() - last_ts) if last_ts else None
    atr_last = float(ind1h["atr"].iloc[-1]) if "atr" in ind1h and not math.isnan(float(ind1h["atr"].iloc[-1])) else price * 0.012
    atr_pct_val = (atr_last / price * 100.0) if price > 0 else 1.2
    model_metrics = getattr(getattr(engine, "model", None), "metrics", None)
    btc_shock_pct = getattr(engine, "btc_change_1h_pct", None)

    or_sol = solve_or_decision(
        base,
        schools,
        news_info,
        live_stats=getattr(engine, "live_stats", None),
        backtest=full_1h.get("backtest"),
        expected_returns=full_1h.get("expected_returns"),
        trade_plan=tp,
        whale_available=bool(whale.get("available")),
        prob_up=full_1h.get("prob_up"),
        market_regime=regime_code,
        btc_shock_pct=btc_shock_pct,
        analysts_info=news_info.get("analysts") if isinstance(news_info, dict) else None,
        meta_weights=meta_w,
        quote_volume=t.get("quote_volume"),
        atr_pct=atr_pct_val,
        quant=quant_bundle,
        data_age_sec=data_age_sec,
        ws_connected=bool(getattr(engine, "ws_connected", True)),
        model_metrics=model_metrics,
    )

    # One firm, exclusive opinion per advisor + ONE Optimal Solution from OR v4
    for s in schools:
        s["opinion"] = OPINION_AR[s["verdict"]]
    final_action = or_sol["optimal_action"]
    agree = [s["name"] for s in schools if s["verdict"] == final_action]
    final = {
        "action": final_action,
        "action_ar": or_sol["optimal_action_ar"],
        "line": or_sol["headline"],
        "backed_by": agree,
    }
    if final_action == "BUY" and "BUY" not in action:
        action = "BUY"
    elif final_action == "SELL" and "SELL" not in action:
        action = "SELL"
    elif final_action in ("WAIT", "HOLD", "AVOID", "NO TRADE"):
        action = "HOLD"

    return {
        "final": final,
        "or_solution": or_sol,
        "symbol": sym,
        "base": base,
        "price": price,
        "change_24h": t.get("change_24h"),
        "quote_volume": t.get("quote_volume"),
        "action": action,
        "consensus_score": or_sol["net_score"],
        "confidence": full_1h.get("confidence"),
        "prob_up": full_1h.get("prob_up"),
        "expected_returns": full_1h.get("expected_returns"),
        "headline": headline,
        "advice": or_sol["why"],
        "votes": {"buy": buy_votes, "sell": sell_votes, "wait": wait_votes, "total": len(schools)},
        "schools": schools,
        "whales": whale,
        "fear_greed": fng,
        "timeframes": tfs,
        "trade_plan": tp,
        "levels": levels,
        "backtest": full_1h.get("backtest"),
        "model_version": full_1h.get("model_version"),
    }
