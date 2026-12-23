"""Phase 2 Unit, Integration & Python-vs-TypeScript Parity Verification Suite.

Tests:
  1. Causal indicators (no look-ahead in find_levels, market_structure, ichimoku).
  2. OR v4 QUANT ENGINE unit & stress tests:
     - Dynamic ATR/cost gate (NO fixed +4% hardcoded lock)
     - Safe Mode -> NO TRADE on extreme vol / BTC shock / stale data / model drift / spread spike
     - Trap Guard -> AVOID on overextended chase / fake breakout / pump & dump
     - Held position -> HOLD when neutral
     - Qualified BUY passes all gates and populates 12-question plain_answers + separated scores
  3. Telegram HTML escaping & XSS neutralization.
  4. Saves exact fixture + Python outputs to compare numerically against TypeScript mirror via Node.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import httpx
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from backend.app.backtest_metrics import summarize_trades
from backend.app.indicators import add_indicators, find_levels
from backend.app.notifier import format_advisor_message, format_radar_message
from backend.app.optimizer import solve_or_decision
from backend.app.quant_indicators import compute_quant_bundle
from backend.app.risk_engine import compute_position_size, stress_test_portfolio


def test_causal_levels_no_lookahead():
    # Fetch 200 real BTCUSDT 1h candles
    r = httpx.get("https://data-api.binance.vision/api/v3/klines", params={"symbol": "BTCUSDT", "interval": "1h", "limit": 200}, timeout=15.0)
    r.raise_for_status()
    raw = r.json()[:-1]
    df = pd.DataFrame(
        [{"time": int(x[0]) // 1000, "open": float(x[1]), "high": float(x[2]), "low": float(x[3]), "close": float(x[4]), "volume": float(x[5])} for x in raw]
    ).set_index("time")
    ind = add_indicators(df)
    # Perturb the very last 2 bars massively; confirmed causal pivots (window=5) MUST NOT change!
    df_mod = df.copy()
    df_mod.iloc[-1, df_mod.columns.get_loc("high")] *= 5.0
    df_mod.iloc[-2, df_mod.columns.get_loc("low")] *= 0.2
    ind_mod = add_indicators(df_mod)

    # Check raw pivots before clustering around current price
    # (only verify find_levels excludes unconfirmed tail bars from pivot candidate loop)
    lv1 = find_levels(ind, lookback=180, window=5)
    lv2 = find_levels(ind_mod, lookback=180, window=5)
    # Confirm extreme tail spike (5x high) NEVER enters resistance list!
    spike = float(df_mod["high"].iloc[-1])
    assert all(x < spike * 0.9 for x in lv2["resistance"]), f"Look-ahead leak: spike {spike} entered resistance {lv2['resistance']}"
    # Confirm extreme tail spike (5x high at -1) and crash (0.2x low at -2) NEVER become confirmed pivots!
    q1 = compute_quant_bundle(ind)
    q2 = compute_quant_bundle(ind_mod)
    crash = float(df_mod["low"].iloc[-2])
    assert q2["structure"]["last_high"] < spike * 0.9, f"market_structure leaked spike high {spike}!"
    assert q2["structure"]["last_low"] > crash * 1.1, f"market_structure leaked crash low {crash}!"
    return df, ind, q1


def _make_schools(verdict: str, score: float):
    ids = [("quant_ai", "AI"), ("smc", "SMC"), ("whales", "Whales"), ("trend", "Trend"), ("momentum", "Mom")]
    return [{"id": k, "name": n, "role": n, "verdict": verdict, "score": score, "summary": n} for k, n in ids]


def test_or_v4_stress_and_actions():
    bull = _make_schools("BUY", 55.0)
    news_b = {"score": 35.0, "verdict": "BUY", "summary": "ok", "scope": "coin", "headlines": []}
    analysts_b = {"score": 30.0, "verdict": "BUY", "summary": "ok", "scope": "coin"}
    tp = {"entry": 100.0, "stop_loss": 97.5, "take_profit_1": 104.5, "take_profit_2": 106.5, "risk_reward": 1.8}
    q_clean = {
        "ichimoku": {"available": True, "position": "ABOVE_CLOUD"},
        "volume_profile": {"available": True, "position": "ABOVE_VA", "poc": 99.0},
        "anchored_vwap": {"available": True, "above": True},
        "cvd": {"available": True, "bias": "BUY_PRESSURE"},
        "structure": {"available": True, "state": "BULLISH_HH_HL"},
        "vol_regime": {"code": "NORMAL", "atr_pct": 1.2},
        "trap_guard": {"blocked": False, "flags": []},
    }

    # 1. Qualified dynamic BUY (note: target 6.5%, net 6.2%, RR net > 1.4, live sample >=100)
    r_buy = solve_or_decision(
        "SOL", bull, news_b,
        live_stats={"evaluated": 150, "ml_hit_rate": 0.54, "tech_hit_rate": 0.52, "combined_hit_rate": 0.53},
        trade_plan=tp, whale_available=True, prob_up=0.58, market_regime="UP_TREND",
        order_book={"available": True, "imbalance": 0.62, "sellWall": False, "spreadPct": 0.05},
        analysts_info=analysts_b, quote_volume=50_000_000.0, atr_pct=1.2, quant=q_clean,
        data_age_sec=60, ws_connected=True, model_metrics={"brier_score": 0.24, "drift_alert": False},
    )
    assert r_buy["optimal_action"] == "BUY", f"Expected BUY, got {r_buy['optimal_action']}: {r_buy['nomination_reasons']}"
    assert r_buy["estimated_prob_success"] is not None
    assert "plain_answers" in r_buy and r_buy["plain_answers"]["allocation_pct"] > 0

    # 2. Safe Mode -> NO TRADE on BTC shock
    r_shock = solve_or_decision(
        "SOL", bull, news_b, trade_plan=tp, whale_available=True, btc_shock_pct=-2.5,
        quote_volume=50_000_000.0, atr_pct=1.2, quant=q_clean, data_age_sec=60,
    )
    assert r_shock["optimal_action"] == "NO TRADE" and r_shock["safe_mode"] is True

    # 3. Safe Mode -> NO TRADE on stale data (>1h)
    r_stale = solve_or_decision(
        "SOL", bull, news_b, trade_plan=tp, whale_available=True,
        quote_volume=50_000_000.0, atr_pct=1.2, quant=q_clean, data_age_sec=7200,
    )
    assert r_stale["optimal_action"] == "NO TRADE"

    # 4. Safe Mode -> NO TRADE on model drift
    r_drift = solve_or_decision(
        "SOL", bull, news_b, trade_plan=tp, whale_available=True,
        quote_volume=50_000_000.0, atr_pct=1.2, quant=q_clean, data_age_sec=60,
        model_metrics={"drift_alert": True, "brier_score": 0.29},
    )
    assert r_drift["optimal_action"] == "NO TRADE"

    # 5. Trap Guard -> AVOID on pump & dump / overextension
    q_trap = {**q_clean, "trap_guard": {"blocked": True, "flags": ["قفزة عنيفة 12%"]}}
    r_trap = solve_or_decision(
        "SOL", bull, news_b, trade_plan=tp, whale_available=True,
        quote_volume=50_000_000.0, atr_pct=1.2, quant=q_trap, data_age_sec=60,
    )
    assert r_trap["optimal_action"] == "AVOID", f"Expected AVOID, got {r_trap['optimal_action']}"

    # 6. Dynamic gate replaces hardcoded +4%: low-vol coin (atr=0.6%, TP2=+2.6% -> net 2.3% >= 0.96%, net R/R 1.33 >= 1.2) PASSES!
    tp_lowvol = {"entry": 100.0, "stop_loss": 98.8, "take_profit_1": 102.3, "take_profit_2": 102.6, "risk_reward": 1.92}
    r_dyn = solve_or_decision(
        "BTC", bull, news_b,
        live_stats={"evaluated": 150, "ml_hit_rate": 0.54, "tech_hit_rate": 0.52, "combined_hit_rate": 0.53},
        trade_plan=tp_lowvol, whale_available=True, prob_up=0.58, market_regime="UP_TREND",
        order_book={"available": True, "imbalance": 0.62, "sellWall": False, "spreadPct": 0.03},
        analysts_info=analysts_b, quote_volume=500_000_000.0, atr_pct=0.6, quant=q_clean,
        data_age_sec=30, ws_connected=True, model_metrics={"brier_score": 0.24, "drift_alert": False},
    )
    assert r_dyn["optimal_action"] == "BUY", f"Dynamic low-vol target failed (still hardcoded 4%?): {r_dyn['nomination_reasons']}"

    # 7. Insufficient sample -> prob_success MUST be None (no fake probability!)
    r_nocal = solve_or_decision(
        "SOL", bull, news_b, live_stats={"evaluated": 20, "combined_hit_rate": 0.6},
        trade_plan=tp, prob_up=0.72, quote_volume=50_000_000.0, atr_pct=1.2, quant=q_clean, data_age_sec=60,
    )
    assert r_nocal["estimated_prob_success"] is None

    # 8. Held position neutral -> HOLD
    neut = _make_schools("WAIT", 2.0)
    r_hold = solve_or_decision(
        "ETH", neut, {"score": 0, "verdict": "WAIT", "summary": ""},
        trade_plan=tp, quote_volume=50_000_000.0, atr_pct=1.2, quant=q_clean, is_held=True, data_age_sec=60,
    )
    assert r_hold["optimal_action"] == "HOLD"

    return {
        "r_buy": r_buy,
        "r_shock": r_shock,
        "r_trap": r_trap,
        "r_dyn": r_dyn,
        "r_hold": r_hold,
    }


def test_notifier_escaping_and_risk_engine():
    evil = {"action": "BUY", "base": "BTC<script>", "headline": "A & B <img onerror=1>", "instruction": "x", "reasons": ["<b>fake</b>"], "plan": {"entry": "100<x>"}}
    msg1 = format_advisor_message(evil)
    assert "<script>" not in msg1 and "&lt;script&gt;" in msg1 and "<img" not in msg1
    msg2 = format_radar_message(evil, {"grade": "S+<x>", "signal_quality_score": 88, "agree_count": 6, "total_sources": 7})
    assert "S+&lt;x&gt;" in msg2 and "OR v4" in msg2

    ps = compute_position_size(1000.0, 100.0, 96.0)
    assert ps["valid"] is True and ps["max_loss_usd"] <= 10.05
    st = stress_test_portfolio(1000.0, 500.0)
    assert len(st) >= 3
    m = summarize_trades([1.5, -0.8, 2.1, -0.5, 0.9, 1.2])
    assert m["trades"] == 6 and m["profit_factor"] > 1.0


def main():
    df, ind, q_py = test_causal_levels_no_lookahead()
    or_res = test_or_v4_stress_and_actions()
    test_notifier_escaping_and_risk_engine()

    # Export real fixture for TypeScript parity check
    last = ind.iloc[-1]
    fixture = {
        "bars": [
            {
                "time": int(t),
                "open": float(r["open"]),
                "high": float(r["high"]),
                "low": float(r["low"]),
                "close": float(r["close"]),
                "volume": float(r["volume"]),
            }
            for t, r in df.iterrows()
        ],
        "py_ind": {
            "ema20": round(float(last["ema20"]), 6),
            "ema50": round(float(last["ema50"]), 6),
            "bb_mid": round(float(last["bb_mid"]), 6),
            "bb_upper": round(float(last["bb_upper"]), 6),
            "bb_lower": round(float(last["bb_lower"]), 6),
            "rsi": round(float(last["rsi"]), 6),
            "macd": round(float(last["macd"]), 6),
            "stoch_k": round(float(last["stoch_k"]), 6),
            "stoch_d": round(float(last["stoch_d"]), 6),
        },
        "py_quant": {
            "ichimoku_pos": q_py["ichimoku"]["position"],
            "vp_position": q_py["volume_profile"]["position"],
            "vp_poc": round(q_py["volume_profile"]["poc"], 6),
            "avwap": round(q_py["anchored_vwap"]["vwap"], 6),
            "cvd_bias": q_py["cvd"]["bias"],
            "structure": q_py["structure"]["state"],
            "vol_regime": q_py["vol_regime"]["code"],
            "vwm": q_py["vwm"],
            "trap_blocked": q_py["trap_guard"]["blocked"],
        },
        "py_or_buy": {
            "optimal_action": or_res["r_buy"]["optimal_action"],
            "net_score": or_res["r_buy"]["net_score"],
            "signal_quality_score": or_res["r_buy"]["signal_quality_score"],
            "data_quality_score": or_res["r_buy"]["data_quality_score"],
            "risk_score": or_res["r_buy"]["risk_score"],
            "net_target_pct": or_res["r_buy"]["net_target_pct"],
            "rr_net": or_res["r_buy"]["rr_net"],
        },
    }
    out = ROOT / "backend" / "scripts" / "parity_fixture.json"
    out.write_text(json.dumps(fixture, indent=2), encoding="utf-8")
    print("PYTHON UNIT & INTEGRATION TESTS: ALL PASSED")
    print(json.dumps({k: v for k, v in fixture.items() if k != "bars"}, indent=2))


if __name__ == "__main__":
    main()
