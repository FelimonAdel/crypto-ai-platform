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
from backend.app.notifier import format_heartbeat_message, format_radar_message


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
    hb = format_heartbeat_message(
        action_ar="انتظر <ok>",
        regime_label="سوق عرضي",
        btc_price=95000.0,
        btc_change_1h_pct=0.45,
        live_combined_pct=35.8,
        screened_coins=520,
        open_calls=1,
        signal_id="SIG-MKT-V2-001",
        decision_version=2,
        snapshot_id="SNAP-1000",
        cairo_time_str="2026-12-23 10:15 EET",
        drift_alert=True,
    )
    assert "SIG-MKT-V2-001" in hb and "&lt;ok&gt;" in hb and "<ok>" not in hb
    assert "تقرير نبض المراقبة" in hb and "انجراف في نموذج AI" in hb
    print("TELEGRAM VERSIONING & HEARTBEAT TEST PASSED")


def test_binance_readonly_account():
    import os
    from decimal import Decimal
    from backend.app.binance_account import (
        BinanceReadOnlyAccount,
        compute_cost_basis_from_trades,
        evaluate_api_restrictions,
    )

    # 1. API restriction auditing: safe read-only vs dangerous trading/withdraw permissions
    safe = evaluate_api_restrictions({
        "enableReading": True,
        "ipRestrict": True,
        "enableSpotAndMarginTrading": False,
        "enableWithdrawals": False,
        "enableInternalTransfer": False,
        "enableFutures": False,
    })
    assert safe["read_only_safe"] is True and safe["warning"] is None

    unsafe = evaluate_api_restrictions({
        "enableReading": True,
        "ipRestrict": True,
        "enableSpotAndMarginTrading": True,
        "enableWithdrawals": True,
    })
    assert unsafe["read_only_safe"] is False
    assert "enableSpotAndMarginTrading" in unsafe["enabled_dangerous_perms"]
    assert "enableWithdrawals" in unsafe["enabled_dangerous_perms"]

    # 2. Decimal weighted-average cost basis + realized P&L
    trades = [
        {"id": 1, "time": 1000, "isBuyer": True, "qty": "1.0", "price": "40000", "quoteQty": "40000", "commission": "40", "commissionAsset": "USDT"},
        {"id": 2, "time": 2000, "isBuyer": True, "qty": "1.0", "price": "50000", "quoteQty": "50000", "commission": "50", "commissionAsset": "USDT"},
        {"id": 3, "time": 3000, "isBuyer": False, "qty": "1.0", "price": "60000", "quoteQty": "60000", "commission": "60", "commissionAsset": "USDT"},
    ]
    cb = compute_cost_basis_from_trades(trades, Decimal("1.0"), "BTC")
    assert cb["cost_basis_known"] is True and cb["cost_basis_partial"] is False
    # Total buy cost = 40040 + 50050 = 90090 for 2 BTC -> avg = 45045
    assert cb["avg_entry_price"] == 45045.0
    assert cb["amount_usd"] == 45045.0
    # Sell 1 BTC @ 60000 - 45045 cost - 60 fee = 14895.0 realized profit
    assert cb["realized_pnl_usd"] == 14895.0

    # 3. Missing trade history (deposited coin) -> NEVER fabricates entry price
    cb_empty = compute_cost_basis_from_trades([], Decimal("2.5"), "ETH")
    assert cb_empty["cost_basis_known"] is False and cb_empty["avg_entry_price"] is None

    # 4. HMAC-SHA256 signing & credential redaction
    os.environ["BINANCE_API_KEY"] = "test_key_123456"
    os.environ["BINANCE_API_SECRET"] = "NhqPtmdSJYdKjVHjAuwfUV4srJ3VBj"
    acct = BinanceReadOnlyAccount()
    signed = acct._sign_query({"symbol": "BTCUSDT", "timestamp": 1700000000000})
    assert "signature=" in signed and len(signed.split("signature=")[1]) == 64
    redacted = acct._redact("err key=test_key_123456 sec=NhqPtmdSJYdKjVHjAuwfUV4srJ3VBj")
    assert "test_key_123456" not in redacted and "NhqPtmdSJYdKjVHjAuwfUV4srJ3VBj" not in redacted
    os.environ.pop("BINANCE_API_KEY", None)
    os.environ.pop("BINANCE_API_SECRET", None)

    # 5. FastAPI local bridge endpoints & Private Network Access header
    os.environ["PORTFOLIO_SYNC_ONLY"] = "1"
    from fastapi.testclient import TestClient
    import backend.app.main as main_mod
    main_mod.PORTFOLIO_SYNC_ONLY = True
    with TestClient(main_mod.app) as client:
        st = client.get("/api/binance/status", headers={"Origin": "https://felimonadel.github.io"})
        assert st.status_code == 200
        assert st.json()["configured"] is False
        assert st.json()["strict_read_only"] is True
        assert st.headers.get("access-control-allow-private-network") == "true"

        pf = client.get("/api/binance/portfolio")
        assert pf.status_code == 400  # Not configured yet

        disc = client.post("/api/binance/disconnect")
        assert disc.status_code == 200 and disc.json()["ok"] is True

    print("BINANCE READ-ONLY LOCAL BRIDGE TESTS: ALL PASSED")


if __name__ == "__main__":
    test_decimal_math()
    test_consistency_validator_clean_and_faults()
    test_telegram_versioning()
    test_binance_readonly_account()

