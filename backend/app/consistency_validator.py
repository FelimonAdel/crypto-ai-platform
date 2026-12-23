"""Backend Global Consistency Validator mirroring frontend/src/core/consistencyValidator.ts.

Checks critical invariants before exporting snapshots or sending Telegram alerts.
If any critical check fails, blocks active BUY/SELL publication and triggers SAFE MODE.
"""
from __future__ import annotations

import math
import time


def validate_snapshot_consistency(snap: dict) -> dict:
    checks: list[dict] = []

    def add(cid: str, label: str, ok: bool, critical: bool, detail: str):
        checks.append({"id": cid, "label": label, "ok": bool(ok), "critical": critical, "detail": detail})

    now = int(time.time())
    gen = int(snap.get("generated_at") or 0)
    age = now - gen if gen else 999999
    add("snapshot_freshness", "حداثة Snapshot البيانات", age <= 3600, True, f"عمر اللقطة: {age} ثانية")

    coins = (snap.get("overview") or {}).get("coins") or []
    add("universe_nonempty", "قائمة عملات Binance فعالة", len(coins) >= 50, True, f"عدد الأزواج: {len(coins)}")

    # Duplicate symbols check
    syms = [c.get("symbol") for c in coins if c.get("symbol")]
    dup_count = len(syms) - len(set(syms))
    add("no_duplicate_symbols", "عدم تكرار نفس الزوج داخل Snapshot", dup_count == 0, True, f"مكررات: {dup_count}")

    # Valid finite positive prices check
    bad_prices = [
        c.get("symbol") for c in coins
        if c.get("price") is None or not math.isfinite(float(c["price"])) or float(c["price"]) <= 0
    ]
    add("valid_prices", "سلامة وإيجابية جميع الأسعار", len(bad_prices) == 0, True, f"أسعار غير صالحة: {len(bad_prices)}")

    # Advisor plan geometry & price alignment check
    adv = snap.get("advisor") or {}
    adv_sym = adv.get("symbol")
    adv_action = adv.get("action")
    plan = adv.get("plan") or {}
    or_sol = adv.get("or_solution") or {}
    price_map = {c["symbol"]: float(c["price"]) for c in coins if c.get("symbol") and isinstance(c.get("price"), (int, float))}

    if adv_sym and adv_sym in price_map and isinstance(adv.get("price"), (int, float)):
        p_diff_pct = abs(float(adv["price"]) - price_map[adv_sym]) / max(price_map[adv_sym], 1e-12) * 100.0
        add("advisor_price_match", "تطابق سعر المستشار مع السعر المركزي", p_diff_pct <= 2.5, True, f"فرق السعر: {p_diff_pct:.2f}%")
    else:
        add("advisor_price_match", "تطابق سعر المستشار مع السعر المركزي", True, False, "لا يوجد رمز نشط للمقارنة")

    if adv_action == "BUY" and plan:
        entry = float(plan.get("entry") or 0)
        sl = float(plan.get("stop_loss") or 0)
        tp1 = float(plan.get("take_profit_1") or 0)
        tp2 = float(plan.get("take_profit_2") or 0)
        geom_ok = entry > 0 and sl > 0 and sl < entry and tp1 > entry and tp2 >= tp1
        add("buy_plan_geometry", "منطقية SL < Entry < TP1 <= TP2", geom_ok, True, f"SL={sl}, E={entry}, TP1={tp1}, TP2={tp2}")
        or_act = or_sol.get("optimal_action")
        add("advisor_or_sync", "تطابق قرار المستشار مع محرك OR", (or_act in (None, "BUY")), True, f"Advisor={adv_action}, OR={or_act}")
    else:
        add("buy_plan_geometry", "منطقية خطة الشراء", True, False, "لا توجد توصية BUY نشطة")
        add("advisor_or_sync", "تطابق قرار المستشار مع محرك OR", True, False, f"Action={adv_action}")

    # Telegram/expiration metadata
    exp_ts = adv.get("expires_at")
    not_expired = (exp_ts is None) or (int(exp_ts) > now) or (adv_action in ("WAIT", "NO TRADE", "SAFE MODE"))
    add("not_expired", "عدم نشر توصية منتهية الصلاحية", not_expired, True, f"expires_at={exp_ts}")

    # Drift / Safe Mode honesty
    mm = ((snap.get("ai_status") or {}).get("metrics")) or {}
    drift = bool(mm.get("drift_alert"))
    add("model_drift_gate", "فحص انجراف نموذج AI", (not drift) or adv_action != "BUY", True, f"drift_alert={drift}, action={adv_action}")

    failed = [c for c in checks if not c["ok"]]
    crit_failed = [c for c in failed if c["critical"]]
    return {
        "checked_at": now,
        "total_checks": len(checks),
        "passed": len(checks) - len(failed),
        "detected": len(failed),
        "unresolved": len(crit_failed),
        "safe_mode_required": len(crit_failed) > 0,
        "checks": checks,
    }
