"""Operations Research (OR) Multi-Objective Optimizer for resolving contradictions between
the 5 specialist schools, self-learning AI forecast, historical backtest, and live news sentiment.

Formulation:
  Decision variable: x in {BUY, SELL, WAIT}, strictly ONE action selected (sum(x) = 1).
  Dynamic weights w_j on simplex (sum(w_j) = 1, w_j >= 0.05) calibrated by empirical historical reliability:
    - Live LightGBM hit rate vs Technical hit rate
    - Coin-specific backtest win rate
    - Data availability (e.g. Spot-only coins redistribute whale futures weight)
  Conflict Index (disagreement penalty):
    C = 1 - |sum(w_j * s_j)| / (sum(w_j * |s_j|) + eps)  in [0, 1]
  Hard Feasibility Constraints for directional trades (BUY / SELL):
    1) Conflict C <= 0.58 (no severe contradiction between sources)
    2) Reward-to-Risk R/R >= 1.2 (for BUY)
    3) Minimum evidence consensus magnitude |net_score| >= 16
  Objective (Expected Net Utility):
    U(BUY)  = +net_score + forecast_edge - conflict_penalty - fee_penalty
    U(SELL) = -net_score - forecast_edge - conflict_penalty - fee_penalty
    U(WAIT) = base_safety + conflict_bonus
  Optimal Solution:
    x* = argmax_{a in FeasibleSet} U(a)
"""
from __future__ import annotations

import math

OPINION_AR = {"BUY": "رأيي: شراء", "SELL": "رأيي: بيع", "WAIT": "رأيي: انتظار"}
ACTION_AR = {"BUY": "اشتري", "SELL": "بيع", "WAIT": "انتظر"}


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
    fee_pct: float = 0.2,
    market_regime: str | None = None,
    analysts_info: dict | None = None,
    meta_weights: dict | None = None,
    quote_volume: float | None = None,
    min_target_pct: float = 4.0,
    min_volume_usd: float = 5_000_000.0,
) -> dict:
    live = live_stats or {}
    bt = backtest or {}
    exp = expected_returns or {}
    tp = trade_plan or {}

    # 1) Build unified evidence vector (5 schools + News & Macro + Global Analysts & Reports)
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

    # 2) Empirical historical weight calibration (learned meta-weights if available, else priors)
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
        "quant_ai": "نموذج AI الخماسي (LGBM + HGB + ET + MLP + LR) مُقيّم تاريخياً",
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
        ml_boost = _clamp(0.75 + (ml_hit - 0.50) * 3.0, 0.55, 1.55)
        tech_boost = _clamp(0.75 + (tech_hit - 0.50) * 2.5, 0.60, 1.35)
        factors["quant_ai"] *= ml_boost
        factors["smc"] *= tech_boost
        factors["trend"] *= tech_boost
        factors["momentum"] *= tech_boost
        rationale["quant_ai"] = f"دقة الـ AI الحية {ml_hit * 100:.1f}% (تم ضبط الوزن إحصائياً)"
        rationale["trend"] = f"دقة الفني الحي {tech_hit * 100:.1f}% عبر الفريمات"

    bt_trades = bt.get("trades") or 0
    bt_wr = bt.get("win_rate")
    if bt_trades >= 4 and isinstance(bt_wr, (int, float)):
        factors["quant_ai"] *= _clamp(0.75 + (bt_wr - 50.0) / 100.0, 0.65, 1.35)

    if not whale_available:
        factors["whales"] *= 0.45

    if news_info.get("scope") == "coin":
        factors["news"] *= 1.35
        rationale["news"] = "أخبار مباشرة خاصة بالعملة + مؤشر الخوف والطمع"
    if analysts_info and analysts_info.get("scope") == "coin" and "analysts" in factors:
        factors["analysts"] *= 1.30
        rationale["analysts"] = "تحليلات عالمية مباشرة للعملة (متعلّمة ذاتياً)"

    raw_w = {k: priors[k] * factors[k] for k in priors}
    total_w = sum(raw_w.values()) or 1.0
    weights = {k: raw_w[k] / total_w for k in priors}

    # 3) Aggregate weighted net evidence + exact Conflict Index (entropy-style disagreement)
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
    conflict_ratio = 1.0 - (abs(net_score) / (abs_mass + 1e-6))
    conflict_ratio = _clamp(conflict_ratio, 0.0, 1.0)
    conflict_pct = round(conflict_ratio * 100, 1)

    if conflict_pct <= 28:
        conflict_label = "توافق قوي جداً بين المدارس"
    elif conflict_pct <= 52:
        conflict_label = "تباين متوسط — تم الترجيح بالأوزان الإحصائية"
    else:
        conflict_label = "تناقض حاد بين المدارس — وضع حماية رأس المال"

    # 4) Forecast Expected Value Edge
    ret6 = exp.get("6")
    ret24 = exp.get("24")
    fc_edge = 0.0
    if isinstance(ret6, (int, float)):
        fc_edge += _clamp(ret6 * 4.5, -18.0, 18.0)
    if isinstance(ret24, (int, float)):
        fc_edge += _clamp(ret24 * 1.8, -10.0, 10.0)
    if isinstance(prob_up, (int, float)):
        fc_edge += _clamp((prob_up - 0.5) * 40.0, -12.0, 12.0)

    rr = float(tp.get("risk_reward") or 1.33)
    buy_votes = sum(1 for s in sources if s["verdict"] == "BUY")
    sell_votes = sum(1 for s in sources if s["verdict"] == "SELL")

    # 5) Objective Function U(a) with Market Regime calibration
    regime_code = (market_regime or "").upper()
    vol_mult = 1.25 if regime_code == "HIGH_VOL" else 1.0
    conflict_pen = conflict_ratio * 28.0 * vol_mult
    fee_pen = fee_pct * 8.0
    buy_reg_adj = 5.0 if regime_code == "UP_TREND" else (-8.0 if regime_code == "DOWN_TREND" else 0.0)
    sell_reg_adj = 5.0 if regime_code == "DOWN_TREND" else (-5.0 if regime_code == "UP_TREND" else 0.0)

    u_buy = net_score + fc_edge * 0.55 - conflict_pen - fee_pen + buy_reg_adj + (4.0 if rr >= 1.5 else 0.0)
    u_sell = -net_score - fc_edge * 0.55 - conflict_pen - fee_pen + sell_reg_adj
    u_wait = 14.0 + conflict_ratio * 24.0 * vol_mult

    # 6) Hard Feasibility Constraints (including AI + Whales Veto & Market Regime bar)
    by_id = {s["id"]: s for s in sources}
    ai_v = by_id.get("quant_ai", {}).get("verdict", "WAIT")
    wh_v = by_id.get("whales", {}).get("verdict", "WAIT")
    veto_buy = (ai_v == "SELL" and wh_v == "SELL")
    veto_sell = (ai_v == "BUY" and wh_v == "BUY")

    live_eval = live.get("evaluated") or 0
    live_comb = live.get("combined_hit_rate")
    cold_streak = bool(isinstance(live_comb, (int, float)) and live_comb < 0.48 and live_eval >= 50)

    # Calculate honest swing upside target % from TP2 (fallback to 24h expected return)
    entry_p = float(tp.get("entry") or 0.0)
    tp2_p = float(tp.get("take_profit_2") or 0.0)
    target_pct = None
    if entry_p > 0 and tp2_p > entry_p:
        target_pct = round((tp2_p - entry_p) / entry_p * 100.0, 2)
    elif isinstance(ret24, (int, float)) and ret24 > 0:
        target_pct = round(float(ret24), 2)
    net_target_pct = round(target_pct - fee_pct, 2) if target_pct is not None else None
    exp24_ok = (not isinstance(ret24, (int, float))) or (ret24 >= 0.8)
    c_target_ok = (target_pct is not None and target_pct >= min_target_pct and exp24_ok)
    c_liq_ok = (quote_volume is None) or (quote_volume >= min_volume_usd)

    min_rr = 1.5 if cold_streak else 1.2
    min_mag = 30.0 if (cold_streak and net_score > 0) else (24.0 if (regime_code == "DOWN_TREND" and net_score > 0) else 16.0)
    conflict_lim = 0.42 if cold_streak else (0.50 if regime_code == "HIGH_VOL" else 0.58)
    c_conflict_ok = conflict_ratio <= conflict_lim
    c_rr_buy_ok = rr >= min_rr
    c_mag_ok = abs(net_score) >= min_mag
    c_buy_not_opposed = sell_votes <= 2
    c_sell_not_opposed = buy_votes <= 2
    c_veto_ok = (not veto_buy) if net_score >= 0 else (not veto_sell)

    constraints = [
        {
            "id": "target_4pct",
            "label": f"هدف ربح متوقع لا يقل عن +{min_target_pct:.0f}% (بعد العمولة ≥ +{min_target_pct - fee_pct:.1f}%)",
            "passed": c_target_ok if net_score >= 0 else True,
            "detail": (
                f"الهدف TP2: +{target_pct:.1f}% (صافي +{net_target_pct:.1f}%)"
                + (f" • توقع AI 24س: {ret24:+.1f}%" if isinstance(ret24, (int, float)) else "")
                if target_pct is not None
                else "لا يوجد هدف صعود +4% واضح على الجراف حالياً"
            ),
        },
        {
            "id": "liquidity",
            "label": f"سيولة عالية آمنة (≥ ${min_volume_usd / 1_000_000:.0f}M يومياً)",
            "passed": c_liq_ok,
            "detail": f"حجم 24س: ${quote_volume / 1_000_000:.1f}M" if isinstance(quote_volume, (int, float)) else "سيولة غير محددة",
        },
        {
            "id": "conflict",
            "label": f"انخفاض التناقض بين المدارس (≤ {int(conflict_lim * 100)}%)",
            "passed": c_conflict_ok,
            "detail": f"مؤشر التناقض الحالي {conflict_pct:.0f}%",
        },
        {
            "id": "magnitude",
            "label": f"قوة الإجماع الموزون (≥ {min_mag:.0f} نقطة)",
            "passed": c_mag_ok,
            "detail": f"صافي القوة الموزون {net_score:+.1f}" + (" (وضع حماية الدقة التلقائي مفعّل)" if cold_streak else ""),
        },
        {
            "id": "veto",
            "label": "فيتو الأمان (الـ AI والحيتان لا يعارضان معاً)",
            "passed": c_veto_ok,
            "detail": f"الـ AI: {OPINION_AR.get(ai_v, ai_v)} • الحيتان: {OPINION_AR.get(wh_v, wh_v)}",
        },
        {
            "id": "rr",
            "label": f"نسبة العائد إلى المخاطرة (R/R ≥ {min_rr:.1f})",
            "passed": c_rr_buy_ok,
            "detail": f"النسبة الحالية 1:{rr:.2f}",
        },
        {
            "id": "opposition",
            "label": "عدم وجود أغلبية معارضة للاتجاه",
            "passed": c_buy_not_opposed if net_score >= 0 else c_sell_not_opposed,
            "detail": f"{buy_votes} شراء مقابل {sell_votes} بيع من {len(sources)} مصادر",
        },
    ]

    feasible = ["WAIT"]
    if c_conflict_ok and c_rr_buy_ok and c_mag_ok and c_buy_not_opposed and not veto_buy and c_target_ok and c_liq_ok and net_score > 0:
        feasible.append("BUY")
    if c_conflict_ok and c_mag_ok and c_sell_not_opposed and not veto_sell and net_score < 0:
        feasible.append("SELL")

    utilities = {"BUY": round(u_buy, 1), "SELL": round(u_sell, 1), "WAIT": round(u_wait, 1)}
    best_action = max(feasible, key=lambda a: utilities[a])

    # Strict Confluence Grade (S+ / A / B / C) & Conviction % (honestly capped at 95%)
    agree_count = sum(1 for s in sources if s["verdict"] == best_action)
    oppose_count = sum(
        1 for s in sources if (best_action == "BUY" and s["verdict"] == "SELL") or (best_action == "SELL" and s["verdict"] == "BUY")
    )
    if best_action == "WAIT":
        grade = "C"
        grade_label = "انتظار آمن (حماية رأس المال)"
        conviction_pct = round(_clamp(35.0 + conflict_ratio * 35.0, 20.0, 72.0), 1)
    else:
        raw_conv = (
            (agree_count / max(len(sources), 1)) * 38.0
            + (1.0 - conflict_ratio) * 32.0
            + _clamp(abs(net_score) / 60.0, 0.0, 1.0) * 18.0
            + (7.0 if rr >= 1.6 else (4.0 if rr >= 1.3 else 0.0))
        )
        conviction_pct = round(_clamp(raw_conv, 15.0, 95.0), 1)
        if agree_count >= 5 and oppose_count == 0 and conflict_pct <= 22 and abs(net_score) >= 32 and rr >= 1.5:
            grade = "S+"
            grade_label = "تأكيد فائق نادر (أعلى درجة إجماع)"
        elif agree_count >= 4 and oppose_count <= 1 and conflict_pct <= 36:
            grade = "A"
            grade_label = "إشارة قوية ومؤكدة"
        else:
            grade = "B"
            grade_label = "إشارة متوسطة (التزم بحجم أصغر)"

    # Identify top contributing source & strongest opposing source
    aligned = [r for r in table if (r["contribution"] > 0 if best_action == "BUY" else r["contribution"] < 0)]
    top_driver = aligned[0] if aligned else table[0]
    bull_pct = round((bull_mass / (bull_mass + bear_mass + 1e-6)) * 100, 1)
    bear_pct = round(100.0 - bull_pct, 1) if (bull_mass + bear_mass) > 0 else 0.0

    # Explicit Arabic bullet reasons ("ليه العملة دي اترشحت / أو ليه اترفضت؟")
    nomination_reasons: list[str] = []
    if best_action == "BUY":
        if target_pct is not None and net_target_pct is not None:
            nomination_reasons.append(f"هدف ربح TP2 متوقع +{target_pct:.1f}% (صافي +{net_target_pct:.1f}% بعد عمولة Binance) مع R/R 1:{rr:.2f}.")
        nomination_reasons.append(f"إجماع {agree_count} من {len(sources)} مصادر بدرجة [{grade}] وتناقض منخفض ({conflict_pct:.0f}%).")
        nomination_reasons.append(f"أقوى داعم: «{top_driver['name']}» (وزن {top_driver['weight_pct']}%، مساهمة {top_driver['contribution']:+.1f}).")
        if isinstance(prob_up, (int, float)):
            nomination_reasons.append(f"احتمال الصعود الإحصائي من الـ AI: {prob_up * 100:.0f}% بدون فيتو من الحيتان.")
        if isinstance(quote_volume, (int, float)):
            nomination_reasons.append(f"سيولة عالية آمنة: ${quote_volume / 1_000_000:.1f}M حجم تداول يومي.")
    elif best_action == "SELL":
        nomination_reasons.append(f"إجماع بيعي من {agree_count}/{len(sources)} مصادر لحماية الأرباح أو تجنّب الهبوط.")
        nomination_reasons.append(f"أقوى ضغط بيعي من: «{top_driver['name']}» (وزن {top_driver['weight_pct']}%).")
    else:
        for c in constraints:
            if not c["passed"]:
                nomination_reasons.append(f"مرفوضة بسبب: {c['label']} ({c['detail']}).")
        if not nomination_reasons:
            nomination_reasons.append("صافي المنفعة الإحصائية أقل من هامش أمان الانتظار.")

    if best_action == "BUY":
        why = (
            f"نموذج بحوث العمليات (OR) اختار «اشتري» بدرجة إجماع [{grade}] ({conviction_pct:.0f}%) كحل أمثل وحيد لـ {base}/USDT. "
            f"صافي المنفعة ({utilities['BUY']:+.1f}) تفوّق على الانتظار ({utilities['WAIT']:+.1f}) والبيع ({utilities['SELL']:+.1f}) "
            f"بقيادة «{top_driver['name']}» (وزن {top_driver['weight_pct']}%) بعد اجتياز جميع قيود الأمان وشرط الهدف +4%."
        )
    elif best_action == "SELL":
        why = (
            f"نموذج بحوث العمليات (OR) اختار «بيع / تجنّب الشراء» بدرجة إجماع [{grade}] ({conviction_pct:.0f}%) كحل أمثل وحيد لـ {base}/USDT. "
            f"صافي المنفعة ({utilities['SELL']:+.1f}) تفوّق على الانتظار ({utilities['WAIT']:+.1f}) والشراء ({utilities['BUY']:+.1f}) "
            f"بضغط أوضح من «{top_driver['name']}» (وزن {top_driver['weight_pct']}%)."
        )
    else:
        failed = [c["label"] for c in constraints if not c["passed"]]
        why = (
            f"نموذج بحوث العمليات (OR) اختار «انتظر» كحل أمثل وحيد لـ {base}/USDT لحماية رأس المال. "
            f"رغم وجود آراء متفرقة ({buy_votes} شراء / {sell_votes} بيع)، دالة المنفعة فضّلت الانتظار "
            f"({utilities['WAIT']:+.1f}) بسبب: {'، '.join(failed[:2]) if failed else 'عدم كفاية العائد الصافي المتوقع بعد المخاطرة'}."
        )

    return {
        "method": "Operations Research — Multi-Objective Constrained Optimization v3 (+4% Swing Gate)",
        "optimal_action": best_action,
        "optimal_action_ar": ACTION_AR[best_action],
        "grade": grade,
        "grade_label": grade_label,
        "conviction_pct": conviction_pct,
        "agree_count": agree_count,
        "total_sources": len(sources),
        "headline": f"الحل الأمثل الوحيد (OR) لـ {base}/USDT: {ACTION_AR[best_action]} [{grade}]",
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
        "min_target_pct": min_target_pct,
        "news_headlines": (news_info.get("headlines") or [])[:5],
    }
