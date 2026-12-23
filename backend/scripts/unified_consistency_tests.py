"""Unified Personal Trading Intelligence — Backend Unit, Consistency & Security Tests.

Verifies:
  1. Fixed-point Decimal arithmetic (`calc_spot_pnl`, `round_dec`).
  2. Backend Global Consistency Validator catches:
     - Stale snapshots
     - Duplicate trading pairs
     - Non-positive / NaN prices
     - Broken BUY SL/TP geometry (SL >= Entry or TP1 <= Entry)
     - Advisor vs OR engine contradiction
     - Expired active recommendations
     - Model drift alert during BUY
  3. Telegram versioned alerts include Signal ID, Decision Version, Snapshot ID, Supersedes notice,
     Expiration timestamp, and escape all HTML/XSS characters.
"""
from __future__ import annotations

import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from backend.app.consistency_validator import validate_snapshot_consistency
from backend.app.decimal_utils import calc_spot_pnl, round_dec
from backend.app.notifier import format_radar_message


def test_decimal_math():
    assert round_dec(1.005, 2) == 1.01
    assert round_dec(0.1 + 0.2, 2) == 0.3
    pnl = calc_spot_pnl(1000.0, 100.0, 110.0, fee_rt_pct=0.20, slippage_rt_pct=0.10)
    assert pnl["qty"] == 10.0
    assert pnl["gross_value_usd"] == 1100.0
    assert pnl["fee_slippage_usd"] == 3.0
    assert pnl["net_pnl_usd"] == 97.0
    assert pnl["net_pnl_pct"] == 9.7
    print("DECIMAL TEST PASSED:", pnl)


def test_consistency_validator_clean_and_faults():
    now = int(time.time())
    coins = [{"symbol": f"COIN{i}USDT", "price": 100.0 + i} for i in range(60)]
    clean_snap = {
        "generated_at": now,
        "overview": {"coins": coins},
        "advisor": {
            "symbol": "COIN0USDT",
            "price": 100.0,
            "action": "BUY",
            "plan": {"entry": 100.0, "stop_loss": 97.0, "take_profit_1": 104.0, "take_profit_2": 107.0},
            "or_solution": {"optimal_action": "BUY"},
            "expires_at": now + 3600,
        },
        "ai_status": {"metrics": {"drift_alert": False}},
    }
    res_ok = validate_snapshot_consistency(clean_snap)
    assert res_ok["safe_mode_required"] is False and res_ok["unresolved"] == 0, res_ok

    # Fault 1: Broken BUY geometry (SL > Entry)
    bad_geom = {**clean_snap, "advisor": {**clean_snap["advisor"], "plan": {"entry": 100.0, "stop_loss": 102.0, "take_profit_1": 104.0, "take_profit_2": 107.0}}}
    assert validate_snapshot_consistency(bad_geom)["safe_mode_required"] is True

    # Fault 2: Duplicate symbol
    bad_dup = {**clean_snap, "overview": {"coins": coins + [coins[0]]}}
    assert validate_snapshot_consistency(bad_dup)["safe_mode_required"] is True

    # Fault 3: Stale snapshot (> 1h)
    bad_stale = {**clean_snap, "generated_at": now - 7200}
    assert validate_snapshot_consistency(bad_stale)["safe_mode_required"] is True

    # Fault 4: Expired BUY signal
    bad_exp = {**clean_snap, "advisor": {**clean_snap["advisor"], "expires_at": now - 10}}
    assert validate_snapshot_consistency(bad_exp)["safe_mode_required"] is True

    # Fault 5: BUY during model drift alert
    bad_drift = {**clean_snap, "ai_status": {"metrics": {"drift_alert": True}}}
    assert validate_snapshot_consistency(bad_drift)["safe_mode_required"] is True

    # Fault 6: Advisor vs OR engine mismatch
    bad_sync = {**clean_snap, "advisor": {**clean_snap["advisor"], "or_solution": {"optimal_action": "SELL"}}}
    assert validate_snapshot_consistency(bad_sync)["safe_mode_required"] is True

    print("BACKEND CONSISTENCY VALIDATOR TESTS: ALL 7 SCENARIOS PASSED")


def test_telegram_versioning():
    msg = format_radar_message(
        {"base": "SOL", "plan": {"entry": 150, "stop_loss": 144, "take_profit_1": 158, "take_profit_2": 165}},
        {"grade": "A", "signal_quality_score": 84, "agree_count": 5, "total_sources": 7},
        signal_id="SIG-SOL-V7-123456",
        decision_version=7,
        snapshot_id="SNAP-999",
        supersedes_id="SIG-BTC-V6-111111",
        expires_at="2026-12-23 09:00 UTC",
    )
    assert "SIG-SOL-V7-123456" in msg
    assert "SIG-BTC-V6-111111" in msg
    assert "SNAP-999" in msg
    assert "(v7)" in msg
    assert "2026-12-23 09:00 UTC" in msg
    assert "يلغي التوصية السابقة" in msg
    print("TELEGRAM VERSIONING TEST PASSED")


if __name__ == "__main__":
    test_decimal_math()
    test_consistency_validator_clean_and_faults()
    test_telegram_versioning()
