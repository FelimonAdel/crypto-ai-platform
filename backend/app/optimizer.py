"""OR v4 QUANT ENGINE — Multi-Objective Constrained Optimizer & Independent Verification Layer.

Phase 2 upgrades over v3:
  1) Removes hardcoded +4% target gate -> dynamic ATR / Volatility-Regime / S&R target & net edge after fees + slippage.
  2) Separates Signal Quality Score (0-100), Data Quality Score (0-100), Risk Score (0-100),
     and statistically calibrated Estimated Probability of Success (returns None if sample/calibration insufficient).
  3) Integrates Phase 2 quant signals (Ichimoku, Volume Profile, Anchored VWAP, CVD proxy, Market Structure,
     Volatility Regime, anti-chase / fake-breakout / pump-and-dump trap guards).
  4) Strict Safe Mode & Independent Gate -> final decision strictly in:
     {BUY, SELL, HOLD, WAIT, AVOID, NO TRADE}.
  5) Generates plain Egyptian Arabic 12-question decision summary (`plain_answers`).
"""
from __future__ import annotations

OPINION_AR = {"BUY": "رأيي: شراء", "SELL": "رأيي: بيع", "WAIT": "رأيي: انتظار"}
ACTION_AR = {
    "BUY": "اشتري",
    "SELL": "بيع",
    "HOLD": "احتفظ",
    "WAIT": "انتظر",
    "AVOID": "تجنّب العملة",
    "NO TRADE": "لا تتداول (حماية)",
}


def _clamp(x: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, x))


def solve_or_decision(
    base: str,
    schools: list[dict],
    news_info: dict | None,
    *,
    live_stats: dict | None = None,
    backtest: dict | None = None,
    expected_returns: dict | None = None,
    trade_plan: dict | None = None,
    whale_available: bool = False,
    prob_up: float | None = None,
    fee_pct: float = 0.20,
    slippage_pct: float = 0.10,
    market_regime: str | None = None,
    btc_shock_pct: float | None = None,
    order_book: dict | None = None,
    analysts_info: dict | None = None,
    meta_weights: dict | None = None,
    quote_volume: float | None = None,
    min_volume_usd: float = 5_000_000.0,
    atr_pct: float | None = None,
    quant: dict | None = None,
    is_held: bool = False,
    data_age_sec: float | None = None,
    ws_connected: bool = True,
    model_metrics: dict | None = None,
    max_risk_pct_account: float = 1.0,
    # Legacy alias kept for backwards compatibility (ignored as fixed gate in OR v4)
    min_target_pct: float | None = None,
) -> dict:
    live = live_stats or {}
    bt = backtest or {}
    exp = expected_returns or {}
    tp = trade_plan or {}
    q = quant or {}
    ob = order_book or {}
    mm = model_metrics or {}
    rt_cost_pct = round(fee_pct + slippage_pct, 3)

    # 1) Build unified evidence vector (5 specialist schools + News + Global Analysts)
    news_info = news_info or {
        "score": 0.0,
        "verdict": "WAIT",
        "opinion": OPINION_AR["WAIT"],
        "summary": "لا توجد أخبار متاحة حالياً.",
        "headlines": [],
    }
    analysts_info = analysts_info or news_info.get("analysts")
    sources = [
        {
            "id": s["id"],
            "name": s["name"],
            "role": s.get("role", ""),
            "verdict": s["verdict"],
            "opinion": OPINION_AR.get(s["verdict"], OPINION_AR["WAIT"]),
            "score": float(s.get("score") or 0.0),
            "summary": s.get("summary", ""),
        }
        for s in schools
    ]
    sources.append(
        {
            "id": "news",
            "name": "الأخبار والمزاج العام",
            "role": "تحليل أخبار السوق + الخوف والطمع",
            "verdict": news_info.get("verdict", "WAIT"),
            "opinion": OPINION_AR.get(news_info.get("verdict", "WAIT"), OPINION_AR["WAIT"]),
            "score": float(news_info.get("score") or 0.0),
            "summary": news_info.get("summary", ""),
        }
    )
    if analysts_info:
        sources.append(
            {
                "id": "analysts",
                "name": "المحللون والتقارير العالمية",
                "role": "BeInCrypto • NewsBTC • Bitcoinist • AMBCrypto",
                "verdict": analysts_info.get("verdict", "WAIT"),
                "opinion": OPINION_AR.get(analysts_info.get("verdict", "WAIT"), OPINION_AR["WAIT"]),
                "score": float(analysts_info.get("score") or 0.0),
                "summary": analysts_info.get("summary", ""),
            }
        )

    # 2) Empirical weight calibration
    base_priors = {
        "quant_ai": 0.25 if analysts_info else 0.28,
        "smc": 0.16 if analysts_info else 0.18,
        "whales": 0.16 if analysts_info else 0.18,
        "trend": 0.14 if analysts_info else 0.16,
        "momentum": 0.09 if analysts_info else 0.10,
        "news": 0.09 if analysts_info else 0.10,
    }
    if analysts_info:
        base_priors["analysts"] = 0.11
    priors = {}
    for k, pv in base_priors.items():
        if isinstance(meta_weights, dict) and isinstance(meta_weights.get(k), (int, float)) and meta_weights[k] > 0:
            priors[k] = 0.4 * pv + 0.6 * float(meta_weights[k])
        else:
            priors[k] = pv

    factors = {k: 1.0 for k in priors}
    rationale = {
        "quant_ai": "نموذج AI الخماسي المعايَر (LGBM + HGB + ET + MLP + LR)",
        "smc": "هيكل السوق ومناطق السيولة والطلب/العرض",
        "whales": "تمركز الحيتان والسيولة الهجومية" if whale_available else "سيولة فورية OBV (لا يوجد عقود آجلة)",
        "trend": "توافق الاتجاه عبر 4 فريمات زمنية",
        "momentum": "مؤشرات الزخم والتشبع السعري",
        "news": "عناوين أخبار الكريبتو الحية + الخوف والطمع",
        "analysts": "تقارير المحللين العالميين (تتعلّم دقتها تلقائياً)",
    }

    ml_hit = live.get("ml_hit_rate")
    tech_hit = live.get("tech_hit_rate")
    if isinstance(ml_hit, (int, float)) and isinstance(tech_hit, (int, float)):
        factors["quant_ai"] *= _clamp(0.75 + (ml_hit - 0.50) * 3.0, 0.50, 1.50)
        tech_boost = _clamp(0.75 + (tech_hit - 0.50) * 2.5, 0.55, 1.35)
        factors["smc"] *= tech_boost
        factors["trend"] *= tech_boost
        factors["momentum"] *= tech_boost
        rationale["quant_ai"] = f"دقة الـ AI الحية {ml_hit * 100:.1f}% (وزن معدّل إحصائياً)"
        rationale["trend"] = f"دقة الفني الحي {tech_hit * 100:.1f}% عبر الفريمات"

    bt_trades = bt.get("trades") or 0
    bt_wr = bt.get("win_rate")
    if bt_trades >= 4 and isinstance(bt_wr, (int, float)):
        factors["quant_ai"] *= _clamp(0.75 + (bt_wr - 50.0) / 100.0, 0.65, 1.35)
    if not whale_available:
        factors["whales"] *= 0.45
    if news_info.get("scope") == "coin":
        factors["news"] *= 1.35
        rationale["news"] = "أخبار مباشرة خاصة بالعملة + الخوف والطمع"
    if analysts_info and analysts_info.get("scope") == "coin" and "analysts" in factors:
        factors["analysts"] *= 1.30
        rationale["analysts"] = "تحليلات عالمية مباشرة للعملة (متعلّمة ذاتياً)"

    raw_w = {k: priors[k] * factors[k] for k in priors}
    total_w = sum(raw_w.values()) or 1.0
    weights = {k: raw_w[k] / total_w for k in priors}

    # 3) Weighted consensus + conflict index
    net_score = 0.0
    abs_mass = 0.0
    bull_mass = 0.0
    bear_mass = 0.0
    table = []
    for s in sources:
        sid = s["id"]
        w = weights.get(sid, 0.1)
        sc = s["score"]
        contrib = w * sc
        net_score += contrib
        abs_mass += w * abs(sc)
        if sc > 5:
            bull_mass += w * sc
        elif sc < -5:
            bear_mass += w * abs(sc)
        table.append(
            {
                "id": sid,
                "name": s["name"],
                "role": s["role"],
                "verdict": s["verdict"],
                "opinion": s["opinion"],
                "score": round(sc, 1),
                "weight_pct": round(w * 100, 1),
                "contribution": round(contrib, 2),
                "why_weight": rationale.get(sid, ""),
                "summary": s["summary"],
            }
        )
    table.sort(key=lambda r: abs(r["contribution"]), reverse=True)

    # Small quant confirmation adjustment (Ichimoku / Anchored VWAP / CVD / Structure) — never double-counted
    quant_bonus = 0.0
    ichi = q.get("ichimoku") or {}
    vp = q.get("volume_profile") or {}
    avwap = q.get("anchored_vwap") or {}
    cvd = q.get("cvd") or {}
    struct = q.get("structure") or {}
    vol_reg = q.get("vol_regime") or {}
    trap = q.get("trap_guard") or {}

    if ichi.get("available"):
        quant_bonus += 4.0 if ichi.get("position") == "ABOVE_CLOUD" else (-4.0 if ichi.get("position") == "BELOW_CLOUD" else 0.0)
    if avwap.get("available"):
        quant_bonus += 3.0 if avwap.get("above") else -3.0
    if cvd.get("available"):
        quant_bonus += 3.0 if cvd.get("bias") == "BUY_PRESSURE" else (-3.0 if cvd.get("bias") == "SELL_PRESSURE" else 0.0)
    if struct.get("available"):
        quant_bonus += 4.0 if struct.get("state") == "BULLISH_HH_HL" else (-4.0 if struct.get("state") == "BEARISH_LH_LL" else 0.0)
    quant_bonus = _clamp(quant_bonus, -10.0, 10.0)
    net_score = _clamp(net_score + quant_bonus * 0.6, -100.0, 100.0)

    conflict_ratio = _clamp(1.0 - (abs(net_score) / (abs_mass + 1e-6)), 0.0, 1.0)
    conflict_pct = round(conflict_ratio * 100, 1)
    if conflict_pct <= 28:
        conflict_label = "توافق قوي جداً بين المصادر"
    elif conflict_pct <= 52:
        conflict_label = "تباين متوسط — تم الترجيح بالأوزان الإحصائية"
    else:
        conflict_label = "تناقض حاد بين المصادر — حماية رأس المال"

    # 4) Forecast edge & Dynamic Targets (NO hardcoded +4%!)
    ret6 = exp.get("6")
    ret24 = exp.get("24")
    fc_edge = 0.0
    if isinstance(ret6, (int, float)):
        fc_edge += _clamp(ret6 * 4.5, -18.0, 18.0)
    if isinstance(ret24, (int, float)):
        fc_edge += _clamp(ret24 * 1.8, -10.0, 10.0)
    if isinstance(prob_up, (int, float)):
        fc_edge += _clamp((prob_up - 0.5) * 40.0, -12.0, 12.0)

    entry_p = float(tp.get("entry") or 0.0)
    sl_p = float(tp.get("stop_loss") or 0.0)
    tp1_p = float(tp.get("take_profit_1") or 0.0)
    tp2_p = float(tp.get("take_profit_2") or 0.0)
    eff_atr_pct = float(atr_pct if isinstance(atr_pct, (int, float)) and atr_pct > 0 else (vol_reg.get("atr_pct") or 1.2))
    # Dynamic minimum target scales with volatility and trading costs (never fixed +4%)
    dyn_min_net_pct = round(_clamp(max(rt_cost_pct * 3.0, eff_atr_pct * 1.6), 0.9, 6.0), 2)
    dyn_min_gross_pct = round(dyn_min_net_pct + rt_cost_pct, 2)

    target_pct = None
    if entry_p > 0 and tp2_p > entry_p:
        target_pct = round((tp2_p - entry_p) / entry_p * 100.0, 2)
    elif isinstance(ret24, (int, float)) and ret24 > 0:
        target_pct = round(float(ret24), 2)
    net_target_pct = round(target_pct - rt_cost_pct, 2) if target_pct is not None else None
    stop_pct = round(abs(entry_p - sl_p) / entry_p * 100.0, 2) if (entry_p > 0 and sl_p > 0) else round(eff_atr_pct * 1.5, 2)
    rr_gross = float(tp.get("risk_reward") or (abs(tp1_p - entry_p) / max(abs(entry_p - sl_p), 1e-12) if entry_p > 0 and sl_p > 0 else 1.0))
    rr_net = round(max(0.0, ((abs(tp1_p - entry_p) / entry_p * 100.0) - rt_cost_pct)) / max(stop_pct + rt_cost_pct, 0.1), 2) if (entry_p > 0 and tp1_p > 0) else round(max(0.0, rr_gross - 0.15), 2)

    # 5) Separate 4 Independent Scores: Data Quality / Risk / Signal Quality / Calibrated Probability
    data_q = 100.0
    stale = bool(isinstance(data_age_sec, (int, float)) and data_age_sec > 3600)
    if stale:
        data_q -= 45.0
    if not ws_connected:
        data_q -= 15.0
    if not whale_available:
        data_q -= 8.0
    if not ob.get("available"):
        data_q -= 8.0
    if not ichi.get("available"):
        data_q -= 12.0
    if quote_volume is None:
        data_q -= 10.0
    data_quality_score = round(_clamp(data_q, 0.0, 100.0), 1)

    vol_code = str(vol_reg.get("code") or "NORMAL").upper()
    regime_code = (market_regime or "").upper()
    spread_pct = float(ob.get("spreadPct") or ob.get("spread_pct") or 0.0)
    spread_bad = bool(ob.get("available") and spread_pct > 0.35)
    sell_wall = bool(ob.get("available") and (ob.get("sellWall") or ob.get("sell_wall")))
    btc_shock = bool(isinstance(btc_shock_pct, (int, float)) and btc_shock_pct <= -1.4)
    model_drift = bool(mm.get("drift_alert"))

    risk_sc = 30.0
    if vol_code == "EXTREME":
        risk_sc += 45.0
    elif vol_code == "HIGH":
        risk_sc += 22.0
    elif vol_code == "LOW":
        risk_sc -= 5.0
    if regime_code == "DOWN_TREND":
        risk_sc += 18.0
    if btc_shock:
        risk_sc += 30.0
    if trap.get("blocked"):
        risk_sc += 28.0
    if spread_bad:
        risk_sc += 20.0
    if sell_wall:
        risk_sc += 12.0
    if isinstance(quote_volume, (int, float)) and quote_volume < min_volume_usd:
        risk_sc += 25.0
    if conflict_pct > 55:
        risk_sc += 12.0
    risk_score = round(_clamp(risk_sc, 5.0, 100.0), 1)

    live_eval = int(live.get("evaluated") or 0)
    live_comb = live.get("combined_hit_rate")
    cold_streak = bool(isinstance(live_comb, (int, float)) and live_comb < 0.48 and live_eval >= 50)
    brier = mm.get("brier_score")
    calib_ok = bool(
        isinstance(prob_up, (int, float))
        and live_eval >= 100
        and not model_drift
        and (brier is None or brier <= 0.255)
    )
    if calib_ok and isinstance(prob_up, (int, float)):
        # Already temperature-shrunk inside model.py; attach explicit uncertainty note
        estimated_prob_success = round(_clamp(prob_up, 0.05, 0.90), 3)
        prob_status_ar = f"احتمال معايَر تجريبياً (عينة {live_eval} — ليس ضماناً)"
    else:
        estimated_prob_success = None
        prob_status_ar = "لا يمكن تقدير الاحتمال بصورة موثوقة (العينة أو المعايرة غير كافية)"

    # 6) Utility Function U(a)
    buy_votes = sum(1 for s in sources if s["verdict"] == "BUY")
    sell_votes = sum(1 for s in sources if s["verdict"] == "SELL")
    vol_mult = 1.35 if vol_code == "EXTREME" else (1.15 if vol_code == "HIGH" else 1.0)
    conflict_pen = conflict_ratio * 28.0 * vol_mult
    cost_pen = rt_cost_pct * 9.0
    buy_reg_adj = 5.0 if regime_code == "UP_TREND" else (-9.0 if regime_code == "DOWN_TREND" else 0.0)
    sell_reg_adj = 5.0 if regime_code == "DOWN_TREND" else (-5.0 if regime_code == "UP_TREND" else 0.0)

    u_buy = net_score + fc_edge * 0.55 - conflict_pen - cost_pen + buy_reg_adj + (4.0 if rr_net >= 1.4 else 0.0)
    u_sell = -net_score - fc_edge * 0.55 - conflict_pen - cost_pen + sell_reg_adj
    u_wait = 14.0 + conflict_ratio * 24.0 * vol_mult

    # 7) Hard Independent Verification & Safe Mode Gates
    by_id = {s["id"]: s for s in sources}
    ai_v = by_id.get("quant_ai", {}).get("verdict", "WAIT")
    wh_v = by_id.get("whales", {}).get("verdict", "WAIT")
    veto_buy = ai_v == "SELL" and wh_v == "SELL"
    veto_sell = ai_v == "BUY" and wh_v == "BUY"

    min_rr = 1.45 if cold_streak else 1.2
    min_mag = 28.0 if (cold_streak and net_score > 0) else (24.0 if (regime_code == "DOWN_TREND" and net_score > 0) else 16.0)
    conflict_lim = 0.42 if cold_streak else (0.48 if vol_code == "HIGH" else 0.56)

    c_data_ok = data_quality_score >= 55.0 and not stale
    c_safe_ok = (vol_code != "EXTREME") and (not btc_shock) and (not model_drift) and (not spread_bad)
    c_trap_ok = not bool(trap.get("blocked"))
    c_liq_ok = (quote_volume is None) or (quote_volume >= min_volume_usd)
    c_edge_ok = (net_target_pct is not None and net_target_pct >= dyn_min_net_pct)
    c_conflict_ok = conflict_ratio <= conflict_lim
    c_rr_ok = rr_net >= min_rr
    c_mag_ok = abs(net_score) >= min_mag
    c_buy_not_opp = sell_votes <= 2
    c_sell_not_opp = buy_votes <= 2
    c_veto_ok = (not veto_buy) if net_score >= 0 else (not veto_sell)
    c_ob_ok = not sell_wall

    constraints = [
        {
            "id": "data_quality",
            "label": "سلامة وحداثة البيانات (≥ 55/100)",
            "passed": c_data_ok,
            "detail": f"جودة البيانات: {data_quality_score:.0f}/100" + (" (بيانات قديمة)" if stale else ""),
        },
        {
            "id": "safe_mode",
            "label": "صمام الأمان العام (تذبذب/صدمة BTC/سبريد/انجراف نموذج)",
            "passed": c_safe_ok,
            "detail": (
                f"تذبذب: {vol_code} • سبريد: {spread_pct:.2f}%"
                + (" • صدمة BTC" if btc_shock else "")
                + (" • انجراف موديل" if model_drift else "")
            ),
        },
        {
            "id": "trap_guard",
            "label": "مانع المطاردة والاختراق الكاذب وPump & Dump",
            "passed": c_trap_ok if net_score >= 0 else True,
            "detail": "؛ ".join(trap.get("flags") or []) if trap.get("flags") else "لا توجد مطاردة سعرية أو ذيل رفض خطر",
        },
        {
            "id": "dynamic_edge",
            "label": f"عائد ديناميكي صافي بعد الرسوم والانزلاق (≥ +{dyn_min_net_pct:.2f}%)",
            "passed": c_edge_ok if net_score >= 0 else True,
            "detail": (
                f"الهدف TP2: +{target_pct:.2f}% | الصافي بعد {rt_cost_pct:.2f}% تكلفة: +{net_target_pct:.2f}% (مطلوب ≥ +{dyn_min_net_pct:.2f}%)"
                if target_pct is not None
                else f"لا يوجد هدف يتجاوز التكلفة الديناميكية (+{dyn_min_gross_pct:.2f}%)"
            ),
        },
        {
            "id": "liquidity",
            "label": f"سيولة كافية لتنفيذ آمن (≥ ${min_volume_usd / 1_000_000:.0f}M يومياً)",
            "passed": c_liq_ok,
            "detail": f"حجم 24س: ${quote_volume / 1_000_000:.1f}M" if isinstance(quote_volume, (int, float)) else "سيولة غير محددة",
        },
        {
            "id": "conflict",
            "label": f"انخفاض التناقض بين المصادر (≤ {int(conflict_lim * 100)}%)",
            "passed": c_conflict_ok,
            "detail": f"مؤشر التناقض الحالي {conflict_pct:.0f}%",
        },
        {
            "id": "magnitude",
            "label": f"قوة الإجماع الموزون (≥ {min_mag:.0f} نقطة)",
            "passed": c_mag_ok,
            "detail": f"صافي القوة الموزون {net_score:+.1f}" + (" (وضع حماية الدقة مفعّل)" if cold_streak else ""),
        },
        {
            "id": "veto",
            "label": "فيتو الأمان (الـ AI والحيتان لا يعارضان معاً)",
            "passed": c_veto_ok,
            "detail": f"الـ AI: {OPINION_AR.get(ai_v, ai_v)} • الحيتان: {OPINION_AR.get(wh_v, wh_v)}",
        },
        {
            "id": "rr_net",
            "label": f"نسبة العائد/المخاطرة الصافية بعد التكلفة (≥ {min_rr:.2f})",
            "passed": c_rr_ok if net_score >= 0 else True,
            "detail": f"R/R صافي 1:{rr_net:.2f} (إجمالي 1:{rr_gross:.2f})",
        },
        {
            "id": "opposition",
            "label": "عدم وجود أغلبية معارضة للاتجاه",
            "passed": c_buy_not_opp if net_score >= 0 else c_sell_not_opp,
            "detail": f"{buy_votes} شراء مقابل {sell_votes} بيع من {len(sources)} مصادر",
        },
    ]
    if ob.get("available"):
        constraints.append(
            {
                "id": "order_book",
                "label": "درع دفتر الأوامر (عدم وجود جدار بيع ضخم)",
                "passed": c_ob_ok,
                "detail": f"طلبات الشراء {round(float(ob.get('imbalance', 0.5)) * 100)}% • السبريد {spread_pct:.2f}%",
            }
        )

    # Strict 6-action decision matrix
    safe_mode_triggered = not (c_data_ok and c_safe_ok)
    feasible: list[str] = ["WAIT"]
    if (
        not safe_mode_triggered
        and c_trap_ok
        and c_liq_ok
        and c_edge_ok
        and c_conflict_ok
        and c_rr_ok
        and c_mag_ok
        and c_buy_not_opp
        and not veto_buy
        and c_ob_ok
        and net_score > 0
    ):
        feasible.append("BUY")
    if (
        not safe_mode_triggered
        and c_conflict_ok
        and c_mag_ok
        and c_sell_not_opp
        and not veto_sell
        and net_score < 0
    ):
        feasible.append("SELL")

    utilities = {"BUY": round(u_buy, 1), "SELL": round(u_sell, 1), "WAIT": round(u_wait, 1)}
    best_base = max(feasible, key=lambda a: utilities[a])

    if safe_mode_triggered:
        best_action = "NO TRADE"
    elif best_base == "WAIT" and (trap.get("blocked") or not c_liq_ok):
        best_action = "AVOID"
    elif best_base == "WAIT" and is_held:
        best_action = "HOLD"
    else:
        best_action = best_base

    # Signal Quality Score (STRICTLY separate from calibrated probability of success!)
    agree_count = sum(1 for s in sources if s["verdict"] == best_base)
    oppose_count = sum(
        1 for s in sources if (best_base == "BUY" and s["verdict"] == "SELL") or (best_base == "SELL" and s["verdict"] == "BUY")
    )
    if best_action in ("WAIT", "HOLD", "AVOID", "NO TRADE"):
        grade = "C"
        grade_label = ACTION_AR[best_action]
        signal_quality = round(_clamp(30.0 + (1.0 - conflict_ratio) * 20.0 + (data_quality_score - 50.0) * 0.2, 10.0, 62.0), 1)
    else:
        raw_q = (
            (agree_count / max(len(sources), 1)) * 38.0
            + (1.0 - conflict_ratio) * 30.0
            + _clamp(abs(net_score) / 60.0, 0.0, 1.0) * 17.0
            + (10.0 if rr_net >= 1.6 else (5.0 if rr_net >= 1.3 else 0.0))
            + (5.0 if data_quality_score >= 85 else 0.0)
        )
        signal_quality = round(_clamp(raw_q, 15.0, 95.0), 1)
        if agree_count >= 5 and oppose_count == 0 and conflict_pct <= 22 and abs(net_score) >= 32 and rr_net >= 1.5 and data_quality_score >= 80:
            grade = "S+"
            grade_label = "توافق فائق نادر"
        elif agree_count >= 4 and oppose_count <= 1 and conflict_pct <= 36:
            grade = "A"
            grade_label = "إشارة قوية ومؤهلة"
        else:
            grade = "B"
            grade_label = "إشارة متوسطة (حجم أصغر)"

    aligned = [r for r in table if (r["contribution"] > 0 if best_action == "BUY" else r["contribution"] < 0)]
    top_driver = aligned[0] if aligned else table[0]
    bull_pct = round((bull_mass / (bull_mass + bear_mass + 1e-6)) * 100, 1)
    bear_pct = round(100.0 - bull_pct, 1) if (bull_mass + bear_mass) > 0 else 0.0

    # Reasons list
    nomination_reasons: list[str] = []
    if best_action == "BUY":
        if target_pct is not None and net_target_pct is not None:
            nomination_reasons.append(f"هدف ديناميكي TP2: +{target_pct:.2f}% (صافي +{net_target_pct:.2f}% بعد رسوم وانزلاق {rt_cost_pct:.2f}%) وR/R صافي 1:{rr_net:.2f}.")
        nomination_reasons.append(f"إجماع {agree_count}/{len(sources)} مصادر بدرجة [{grade}] وتناقض منخفض ({conflict_pct:.0f}%) وجودة إشارة {signal_quality:.0f}/100.")
        nomination_reasons.append(f"أقوى داعم: «{top_driver['name']}» (وزن {top_driver['weight_pct']}%، مساهمة {top_driver['contribution']:+.1f}).")
        if vp.get("available") and vp.get("poc"):
            nomination_reasons.append(f"Volume Profile: السعر {vp.get('position')} (POC ≈ {vp.get('poc')}).")
        if isinstance(quote_volume, (int, float)):
            nomination_reasons.append(f"سيولة يومية آمنة: ${quote_volume / 1_000_000:.1f}M بدون إشارات فخ سعري.")
    elif best_action == "SELL":
        nomination_reasons.append(f"إجماع بيعي من {agree_count}/{len(sources)} مصادر لحماية الأرباح أو تقليل الخسارة.")
        nomination_reasons.append(f"أقوى ضغط بيعي من: «{top_driver['name']}» (وزن {top_driver['weight_pct']}%).")
    else:
        for c in constraints:
            if not c["passed"]:
                nomination_reasons.append(f"مرفوضة بسبب: {c['label']} ({c['detail']}).")
        if not nomination_reasons:
            nomination_reasons.append("العائد المتوقع بعد التكلفة لا يتفوق على أمان الانتظار.")

    # Direct 12-question Egyptian Arabic plain summary (Phase 2 UX requirement)
    max_entry = round(entry_p * (1.0 + min(0.008, eff_atr_pct / 200.0)), 8) if entry_p > 0 else None
    alloc_pct = round(_clamp((max_risk_pct_account / max(stop_pct + rt_cost_pct, 0.5)) * 100.0, 2.0, 25.0), 1)
    failure_risks = []
    if cold_streak:
        failure_risks.append(f"الدقة الحية الحالية ({(live_comb or 0)*100:.1f}%) تحت 48%.")
    if trap.get("flags"):
        failure_risks.extend(trap["flags"][:2])
    if conflict_pct > 30:
        failure_risks.append(f"وجود تباين {conflict_pct:.0f}% بين المصادر.")
    if regime_code == "DOWN_TREND":
        failure_risks.append("الاتجاه العام للبيتكوين هابط حالياً.")
    if not failure_risks:
        failure_risks.append("أي هبوط مفاجئ في البيتكوين أو خبر تنظيمي عاجل قد يلغي الفرضية.")

    plain_answers = {
        "buy_or_wait": f"{ACTION_AR[best_action]} دلوقتي" if best_action in ("BUY", "SELL") else f"{ACTION_AR[best_action]} — متستعجلش",
        "which_coin": f"{base}/USDT" if best_action in ("BUY", "SELL", "HOLD") else f"USDT (الاحتفاظ بالسيولة أفضل من {base})",
        "entry": entry_p if entry_p > 0 else None,
        "max_entry": max_entry,
        "allocation_pct": alloc_pct if best_action == "BUY" else 0.0,
        "take_profit": tp2_p if tp2_p > 0 else None,
        "invalidate_at": sl_p if sl_p > 0 else None,
        "exit_protect": "اخرج فوراً إذا كسرت الشمعة وقف الخسارة أو هبط BTC بأكثر من 1.4% في ساعة.",
        "potential_profit_pct": net_target_pct,
        "potential_loss_pct": round(-(stop_pct + rt_cost_pct), 2),
        "why_better": nomination_reasons[0] if nomination_reasons else "أفضل موازنة بين العائد الصافي والمخاطرة حالياً.",
        "what_could_go_wrong": " ".join(failure_risks),
    }

    if best_action == "BUY":
        why = (
            f"محرك OR v4 اختار «اشتري» بدرجة [{grade}] (جودة الإشارة {signal_quality:.0f}/100) لـ {base}/USDT "
            f"بهدف ديناميكي صافي +{net_target_pct:.2f}% بعد رسوم وانزلاق {rt_cost_pct:.2f}%. {prob_status_ar}."
        )
    elif best_action == "SELL":
        why = (
            f"محرك OR v4 اختار «بيع» بدرجة [{grade}] (جودة الإشارة {signal_quality:.0f}/100) لـ {base}/USDT "
            f"بضغط من «{top_driver['name']}» لحماية رأس المال."
        )
    elif best_action == "NO TRADE":
        why = f"تم تفعيل Safe Mode / لا تتداول على {base}/USDT بسبب خطر سوقي أو ضعف حداثة/جودة البيانات أو انجراف النموذج."
    elif best_action == "AVOID":
        why = f"تجنّب {base}/USDT حالياً: رصد مانع المطاردة/الاختراق الكاذب أو سيولة ضعيفة لا تسمح بتنفيذ آمن."
    else:
        failed = [c["label"] for c in constraints if not c["passed"]]
        why = (
            f"محرك OR v4 اختار «{ACTION_AR[best_action]}» لـ {base}/USDT لحماية رأس المال. "
            f"السبب: {'، '.join(failed[:2]) if failed else 'العائد الصافي بعد التكلفة غير كافٍ'}."
        )

    return {
        "method": "OR v4 QUANT ENGINE — Dynamic ATR/Cost-Adjusted Optimization",
        "strategy_version": "OR-v4.0",
        "optimal_action": best_action,
        "optimal_action_ar": ACTION_AR[best_action],
        "grade": grade,
        "grade_label": grade_label,
        "signal_quality_score": signal_quality,
        "data_quality_score": data_quality_score,
        "risk_score": risk_score,
        "estimated_prob_success": estimated_prob_success,
        "prob_status_ar": prob_status_ar,
        "conviction_pct": signal_quality,  # kept for legacy UI compatibility (explicitly labeled as Signal Quality!)
        "agree_count": agree_count,
        "total_sources": len(sources),
        "headline": f"قرار OR v4 لـ {base}/USDT: {ACTION_AR[best_action]} [{grade}]",
        "net_score": round(net_score, 1),
        "conflict_pct": conflict_pct,
        "conflict_label": conflict_label,
        "bull_weight_pct": bull_pct,
        "bear_weight_pct": bear_pct,
        "utilities": utilities,
        "feasible_actions": feasible,
        "constraints": constraints,
        "sources": table,
        "top_driver": top_driver["name"],
        "why": why,
        "nomination_reasons": nomination_reasons[:5],
        "target_pct": target_pct,
        "net_target_pct": net_target_pct,
        "min_target_pct": dyn_min_gross_pct,
        "cost_model_pct": rt_cost_pct,
        "rr_net": rr_net,
        "safe_mode": safe_mode_triggered,
        "quant_summary": {
            "ichimoku": ichi.get("position") if ichi.get("available") else None,
            "vp_position": vp.get("position") if vp.get("available") else None,
            "avwap_above": avwap.get("above") if avwap.get("available") else None,
            "cvd_bias": cvd.get("bias") if cvd.get("available") else None,
            "structure": struct.get("state") if struct.get("available") else None,
            "vol_regime": vol_code,
            "trap_blocked": bool(trap.get("blocked")),
        },
        "plain_answers": plain_answers,
        "news_headlines": (news_info.get("headlines") or [])[:5],
    }
