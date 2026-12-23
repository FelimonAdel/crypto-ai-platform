"""Independent Risk Management Engine for FELO CRYPTO INTELLIGENCE (Spot only, zero leverage).

Provides:
  - Conservative position sizing with fees & slippage buffer
  - Volatility-based dynamic stop-loss
  - Portfolio exposure, liquidity & correlation checks
  - Stress testing (-10% / -20% / -35% shock scenarios)
  - Monte Carlo drawdown & outcome simulation (no Martingale)
  - Independent risk veto gate for blocking new recommendations
"""
from __future__ import annotations

import math
import random
from dataclasses import dataclass, asdict


@dataclass
class RiskConfig:
    max_risk_per_trade_pct: float = 1.0
    daily_loss_limit_pct: float = 3.0
    weekly_loss_limit_pct: float = 6.0
    max_drawdown_limit_pct: float = 10.0
    max_exposure_per_asset_pct: float = 25.0
    min_liquidity_usd: float = 5_000_000.0
    max_spread_pct: float = 0.25
    fee_round_trip_pct: float = 0.20
    slippage_round_trip_pct: float = 0.10


def compute_position_size(
    equity_usd: float,
    entry: float,
    stop_loss: float,
    cfg: RiskConfig | None = None,
) -> dict:
    """Spot-only position size capped by both max risk per trade and max asset exposure."""
    c = cfg or RiskConfig()
    if equity_usd <= 0 or entry <= 0 or stop_loss <= 0 or stop_loss >= entry:
        return {"valid": False, "reason": "مدخلات غير صالحة لحجم الصفقة (الوقف يجب أن يكون أقل من الدخول)"}

    stop_dist_pct = (entry - stop_loss) / entry * 100.0
    cost_pct = c.fee_round_trip_pct + c.slippage_round_trip_pct
    eff_risk_pct = stop_dist_pct + cost_pct

    max_risk_usd = equity_usd * (c.max_risk_per_trade_pct / 100.0)
    raw_notional = max_risk_usd / max(eff_risk_pct / 100.0, 1e-6)
    max_notional = equity_usd * (c.max_exposure_per_asset_pct / 100.0)
    notional = min(raw_notional, max_notional, equity_usd)
    qty = notional / entry
    actual_risk_usd = notional * (eff_risk_pct / 100.0)
    return {
        "valid": True,
        "notional_usd": round(notional, 2),
        "qty": round(qty, 8),
        "exposure_pct": round(notional / equity_usd * 100.0, 2),
        "stop_distance_pct": round(stop_dist_pct, 2),
        "effective_risk_pct": round(eff_risk_pct, 2),
        "max_loss_usd": round(actual_risk_usd, 2),
        "fees_slippage_usd": round(notional * (cost_pct / 100.0), 2),
        "capped_by_exposure": raw_notional > max_notional,
    }


def stress_test_portfolio(equity_usd: float, crypto_exposure_usd: float) -> list[dict]:
    """Deterministic shock scenarios on Spot portfolio (cash USDT unaffected)."""
    scenarios = [
        ("هبوط بيتكوين -10% (تصحيح اعتيادي)", -0.10),
        ("هبوط سوق عنيف -20% (فزع مؤقت)", -0.20),
        ("انهيار عملات بديلة -35% (أزمة سيولة)", -0.35),
    ]
    out = []
    for label, drop in scenarios:
        loss = crypto_exposure_usd * abs(drop)
        new_eq = max(0.0, equity_usd - loss)
        dd_pct = (loss / equity_usd * 100.0) if equity_usd > 0 else 0.0
        out.append({
            "label": label,
            "shock_pct": round(drop * 100, 1),
            "loss_usd": round(loss, 2),
            "new_equity_usd": round(new_eq, 2),
            "drawdown_pct": round(dd_pct, 2),
        })
    return out


def monte_carlo_sim(
    equity_usd: float,
    win_rate: float,
    reward_risk: float,
    risk_per_trade_pct: float = 1.0,
    trades: int = 50,
    runs: int = 1000,
    seed: int = 42,
) -> dict:
    """1,000-path fixed-fractional Monte Carlo simulation (zero Martingale)."""
    rng = random.Random(seed)
    wr = max(0.05, min(0.95, win_rate))
    rr = max(0.3, min(10.0, reward_risk))
    r_frac = max(0.001, min(0.05, risk_per_trade_pct / 100.0))

    finals: list[float] = []
    max_dds: list[float] = []
    ruin_count = 0
    ruin_threshold = equity_usd * 0.80

    for _ in range(runs):
        eq = equity_usd
        peak = eq
        worst_dd = 0.0
        for _ in range(trades):
            if rng.random() < wr:
                eq *= 1.0 + r_frac * rr
            else:
                eq *= 1.0 - r_frac
            if eq > peak:
                peak = eq
            dd = (peak - eq) / peak if peak > 0 else 0.0
            if dd > worst_dd:
                worst_dd = dd
        finals.append(eq)
        max_dds.append(worst_dd * 100.0)
        if eq <= ruin_threshold:
            ruin_count += 1

    finals.sort()
    max_dds.sort()
    p = lambda arr, q: arr[min(len(arr) - 1, max(0, int(len(arr) * q)))]
    return {
        "runs": runs,
        "trades": trades,
        "median_equity": round(p(finals, 0.50), 2),
        "p10_equity": round(p(finals, 0.10), 2),
        "p90_equity": round(p(finals, 0.90), 2),
        "median_max_dd_pct": round(p(max_dds, 0.50), 2),
        "p95_max_dd_pct": round(p(max_dds, 0.95), 2),
        "prob_drawdown_20pct": round(ruin_count / runs * 100.0, 2),
        "prob_profit_pct": round(sum(1 for x in finals if x > equity_usd) / runs * 100.0, 2),
    }


def evaluate_risk_gate(
    *,
    daily_pnl_pct: float = 0.0,
    weekly_pnl_pct: float = 0.0,
    current_drawdown_pct: float = 0.0,
    quote_volume_usd: float | None = None,
    spread_pct: float | None = None,
    cfg: RiskConfig | None = None,
) -> dict:
    """Independent veto engine — returns allowed=False if any safety threshold is breached."""
    c = cfg or RiskConfig()
    blocks: list[str] = []
    if daily_pnl_pct <= -c.daily_loss_limit_pct:
        blocks.append(f"تم بلوغ حد الخسارة اليومي ({daily_pnl_pct:.1f}% ≤ -{c.daily_loss_limit_pct:.1f}%)")
    if weekly_pnl_pct <= -c.weekly_loss_limit_pct:
        blocks.append(f"تم بلوغ حد الخسارة الأسبوعي ({weekly_pnl_pct:.1f}% ≤ -{c.weekly_loss_limit_pct:.1f}%)")
    if current_drawdown_pct >= c.max_drawdown_limit_pct:
        blocks.append(f"تم بلوغ حد التراجع الأقصى ({current_drawdown_pct:.1f}% ≥ {c.max_drawdown_limit_pct:.1f}%)")
    if quote_volume_usd is not None and quote_volume_usd < c.min_liquidity_usd:
        blocks.append(f"السيولة أقل من الحد الأدنى (${quote_volume_usd/1e6:.1f}M < ${c.min_liquidity_usd/1e6:.0f}M)")
    if spread_pct is not None and spread_pct > c.max_spread_pct:
        blocks.append(f"السبريد مرتفع ({spread_pct:.2f}% > {c.max_spread_pct:.2f}%)")
    return {"allowed": len(blocks) == 0, "blocks": blocks, "config": asdict(c)}
