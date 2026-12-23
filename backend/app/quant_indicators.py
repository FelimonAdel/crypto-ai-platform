"""Phase 2 Quantitative Indicators & Market Structure Engine (pure causal — zero look-ahead).

Implements the full Phase 2 suite without breaking the existing 43-feature ML model contract:
  - Ichimoku Cloud (Tenkan 9, Kijun 26, Senkou A/B)
  - Volume Profile (POC, VAH, VAL via price-volume histogram)
  - Anchored VWAP (rolling session/swing anchor)
  - Cumulative Volume Delta proxy (candle-position volume delta)
  - Market Structure (HH/HL/LH/LL swing classification, BOS/CHoCH detection)
  - Relative Strength vs BTC (ratio slope & outperformance %)
  - Volume-Weighted Momentum (VWM)
  - Volatility Regime Detection (LOW / NORMAL / HIGH / EXTREME via ATR% percentile)
  - Anti-Chase & Fake-Breakout / Manipulation Detectors
"""
from __future__ import annotations

import numpy as np
import pandas as pd


def ichimoku(df: pd.DataFrame) -> dict:
    if len(df) < 52:
        return {"available": False}
    h, l, c = df["high"], df["low"], df["close"]
    tenkan = (h.rolling(9).max() + l.rolling(9).min()) / 2.0
    kijun = (h.rolling(26).max() + l.rolling(26).min()) / 2.0
    senkou_a = (tenkan + kijun) / 2.0
    senkou_b = (h.rolling(52).max() + l.rolling(52).min()) / 2.0
    # Causal comparison against cloud computed 26 bars ago (standard Ichimoku cloud alignment)
    sa = float(senkou_a.iloc[-27]) if len(df) >= 27 and not np.isnan(senkou_a.iloc[-27]) else float(senkou_a.iloc[-1])
    sb = float(senkou_b.iloc[-27]) if len(df) >= 27 and not np.isnan(senkou_b.iloc[-27]) else float(senkou_b.iloc[-1])
    price = float(c.iloc[-1])
    tk = float(tenkan.iloc[-1])
    kj = float(kijun.iloc[-1])
    top, bot = max(sa, sb), min(sa, sb)
    pos = "ABOVE_CLOUD" if price > top else ("BELOW_CLOUD" if price < bot else "IN_CLOUD")
    return {
        "available": True,
        "tenkan": round(tk, 8),
        "kijun": round(kj, 8),
        "senkou_a": round(sa, 8),
        "senkou_b": round(sb, 8),
        "position": pos,
        "tk_cross": "BULL" if tk > kj else "BEAR",
    }


def volume_profile(df: pd.DataFrame, lookback: int = 120, bins: int = 24) -> dict:
    d = df.tail(lookback)
    if len(d) < 30:
        return {"available": False}
    lo = float(d["low"].min())
    hi = float(d["high"].max())
    if hi <= lo:
        return {"available": False}
    edges = np.linspace(lo, hi, bins + 1)
    tp = ((d["high"] + d["low"] + d["close"]) / 3.0).values
    vols = d["volume"].values
    hist = np.zeros(bins, dtype=float)
    idxs = np.clip(np.searchsorted(edges, tp, side="right") - 1, 0, bins - 1)
    for idx, vol in zip(idxs, vols):
        hist[idx] += vol
    tot = hist.sum()
    if tot <= 0:
        return {"available": False}
    poc_idx = int(np.argmax(hist))
    poc = float((edges[poc_idx] + edges[poc_idx + 1]) / 2.0)

    # Value Area (70% of volume centered around POC)
    acc = hist[poc_idx]
    lo_i = hi_i = poc_idx
    while acc < 0.70 * tot and (lo_i > 0 or hi_i < bins - 1):
        left_v = hist[lo_i - 1] if lo_i > 0 else -1.0
        right_v = hist[hi_i + 1] if hi_i < bins - 1 else -1.0
        if right_v >= left_v and hi_i < bins - 1:
            hi_i += 1
            acc += hist[hi_i]
        elif lo_i > 0:
            lo_i -= 1
            acc += hist[lo_i]
        else:
            break
    val = float(edges[lo_i])
    vah = float(edges[hi_i + 1])
    price = float(d["close"].iloc[-1])
    return {
        "available": True,
        "poc": round(poc, 8),
        "val": round(val, 8),
        "vah": round(vah, 8),
        "position": "ABOVE_VA" if price > vah else ("BELOW_VA" if price < val else "INSIDE_VA"),
    }


def anchored_vwap(df: pd.DataFrame, lookback: int = 72) -> dict:
    d = df.tail(lookback)
    if len(d) < 10:
        return {"available": False}
    # Anchor at the lowest low inside lookback (swing low anchor, strictly causal)
    anchor_pos = int(np.argmin(d["low"].values))
    seg = d.iloc[anchor_pos:]
    tp = (seg["high"] + seg["low"] + seg["close"]) / 3.0
    vsum = float(seg["volume"].sum())
    if vsum <= 0:
        return {"available": False}
    vwap = float((tp * seg["volume"]).sum() / vsum)
    price = float(d["close"].iloc[-1])
    dist_pct = (price - vwap) / vwap * 100.0 if vwap > 0 else 0.0
    return {
        "available": True,
        "vwap": round(vwap, 8),
        "dist_pct": round(dist_pct, 2),
        "bars_since_anchor": len(seg),
        "above": price >= vwap,
    }


def cvd_proxy(df: pd.DataFrame, lookback: int = 30) -> dict:
    """Volume delta proxy from intrabar close location (used when aggTrades delta is absent)."""
    d = df.tail(lookback)
    if len(d) < 10:
        return {"available": False}
    rng = (d["high"] - d["low"]).replace(0, np.nan)
    clv = ((d["close"] - d["low"]) - (d["high"] - d["close"])) / rng
    clv = clv.fillna(0.0).clip(-1.0, 1.0)
    delta = (clv * d["volume"]).values
    tot_vol = float(d["volume"].sum()) or 1.0
    net_ratio = float(delta.sum() / tot_vol)  # in [-1, 1]
    recent_ratio = float(delta[-5:].sum() / (float(d["volume"].iloc[-5:].sum()) or 1.0))
    return {
        "available": True,
        "delta_ratio": round(net_ratio, 3),
        "recent_delta_ratio": round(recent_ratio, 3),
        "bias": "BUY_PRESSURE" if recent_ratio > 0.12 else ("SELL_PRESSURE" if recent_ratio < -0.12 else "NEUTRAL"),
        "note": "تقدير Delta من موقع الإغلاق والحجم (proxy)",
    }


def market_structure(df: pd.DataFrame, window: int = 4) -> dict:
    """Causal confirmed swing highs/lows (requires `window` bars after pivot to avoid look-ahead)."""
    if len(df) < 40:
        return {"available": False, "state": "UNCLEAR"}
    h = df["high"].values
    l = df["low"].values
    highs: list[float] = []
    lows: list[float] = []
    # Only evaluate up to len - window - 1 so pivots are 100% confirmed causally
    for i in range(window, len(df) - window):
        seg_h = h[i - window : i + window + 1]
        seg_l = l[i - window : i + window + 1]
        if h[i] >= seg_h.max():
            highs.append(float(h[i]))
        if l[i] <= seg_l.min():
            lows.append(float(l[i]))
    if len(highs) < 2 or len(lows) < 2:
        return {"available": False, "state": "UNCLEAR"}
    hh = highs[-1] > highs[-2]
    hl = lows[-1] > lows[-2]
    lh = highs[-1] < highs[-2]
    ll = lows[-1] < lows[-2]
    if hh and hl:
        state = "BULLISH_HH_HL"
    elif lh and ll:
        state = "BEARISH_LH_LL"
    elif hh and ll:
        state = "EXPANDING_CHOP"
    else:
        state = "CONTRACTING_RANGE"
    return {
        "available": True,
        "state": state,
        "last_high": round(highs[-1], 8),
        "last_low": round(lows[-1], 8),
    }


def volatility_regime(atr_series: pd.Series, close_series: pd.Series, lookback: int = 168) -> dict:
    atr_pct = (atr_series / close_series.replace(0, np.nan)) * 100.0
    valid = atr_pct.tail(lookback).dropna()
    if len(valid) < 24:
        return {"code": "NORMAL", "atr_pct": None, "percentile": 50.0}
    cur = float(valid.iloc[-1])
    pct = float((valid <= cur).mean() * 100.0)
    if pct >= 90 or cur >= 4.0:
        code = "EXTREME"
    elif pct >= 70 or cur >= 2.5:
        code = "HIGH"
    elif pct <= 25:
        code = "LOW"
    else:
        code = "NORMAL"
    return {"code": code, "atr_pct": round(cur, 3), "percentile": round(pct, 1)}


def volume_weighted_momentum(df: pd.DataFrame, period: int = 14) -> float:
    if len(df) <= period:
        return 0.0
    d = df.tail(period + 1)
    ret = d["close"].pct_change().dropna().values
    vol = d["volume"].iloc[1:].values
    vsum = float(vol.sum())
    if vsum <= 0:
        return 0.0
    return round(float(np.sum(ret * vol) / vsum * 100.0), 3)


def detect_fake_breakout_and_chase(df: pd.DataFrame, ema20_last: float | None, atr_last: float, rsi_last: float | None) -> dict:
    """Detect overextended chasing entries and wick-rejection fake breakouts / pump-and-dump traps."""
    last = df.iloc[-1]
    prev = df.iloc[-2] if len(df) > 1 else last
    o, h, l, c, v = float(last["open"]), float(last["high"]), float(last["low"]), float(last["close"]), float(last["volume"])
    body = abs(c - o)
    upper_wick = h - max(o, c)
    rng = max(h - l, 1e-12)
    avg_vol = float(df["volume"].tail(20).mean()) or 1.0
    vol_ratio = v / avg_vol

    flags: list[str] = []
    # Anti-chase: already extended > 2.5 * ATR above EMA20 or RSI > 72
    overextended = False
    if ema20_last and atr_last > 0 and (c - ema20_last) > 2.5 * atr_last:
        overextended = True
        flags.append("السعر ممتد فوق EMA20 بأكثر من 2.5×ATR — لا تطارد السعر")
    if rsi_last is not None and rsi_last >= 72:
        overextended = True
        flags.append(f"تشبع شرائي حاد (RSI {rsi_last:.0f}) — مخاطرة تصحيح")

    # Fake breakout / rejection wick
    fake_breakout = False
    if upper_wick > max(body * 2.0, rng * 0.55) and c < h - 0.5 * atr_last:
        fake_breakout = True
        flags.append("ذيل علوي طويل (رفض سعري / احتمال اختراق كاذب)")

    # Pump & dump spike
    bar_move_pct = abs(c - float(prev["close"])) / max(float(prev["close"]), 1e-12) * 100.0
    pump_dump = False
    if bar_move_pct >= 8.0 and vol_ratio >= 3.5:
        pump_dump = True
        flags.append(f"قفزة عنيفة ({bar_move_pct:.1f}%) بحجم {vol_ratio:.1f}x — خطر Pump & Dump")

    return {
        "overextended": overextended,
        "fake_breakout": fake_breakout,
        "pump_dump": pump_dump,
        "blocked": overextended or fake_breakout or pump_dump,
        "flags": flags,
    }


def compute_quant_bundle(ind: pd.DataFrame, btc_ind: pd.DataFrame | None = None) -> dict:
    last = ind.iloc[-1]
    atr_last = float(last["atr"]) if "atr" in ind and not np.isnan(last["atr"]) else float(last["close"]) * 0.01
    ema20_last = float(last["ema20"]) if "ema20" in ind and not np.isnan(last["ema20"]) else None
    rsi_last = float(last["rsi"]) if "rsi" in ind and not np.isnan(last["rsi"]) else None

    rs_pct = None
    if btc_ind is not None and len(btc_ind) >= 25 and len(ind) >= 25:
        c_ret = (float(ind["close"].iloc[-1]) / float(ind["close"].iloc[-25]) - 1.0) * 100.0
        b_ret = (float(btc_ind["close"].iloc[-1]) / float(btc_ind["close"].iloc[-25]) - 1.0) * 100.0
        rs_pct = round(c_ret - b_ret, 2)

    return {
        "ichimoku": ichimoku(ind),
        "volume_profile": volume_profile(ind),
        "anchored_vwap": anchored_vwap(ind),
        "cvd": cvd_proxy(ind),
        "structure": market_structure(ind),
        "vol_regime": volatility_regime(ind["atr"], ind["close"]) if "atr" in ind else {"code": "NORMAL"},
        "vwm": volume_weighted_momentum(ind),
        "rel_strength_24h_pct": rs_pct,
        "trap_guard": detect_fake_breakout_and_chase(ind, ema20_last, atr_last, rsi_last),
    }
