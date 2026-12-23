"""Fixed-point Decimal arithmetic utilities for exact Python <-> TypeScript parity.

All monetary values, fees, slippage, P&L, and position sizes pass through Decimal ROUND_HALF_UP
so there is zero floating-point drift between backend calculations and frontend UI.
"""
from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal, InvalidOperation


def d_dec(value: float | int | str | Decimal | None, default: str = "0") -> Decimal:
    if value is None:
        return Decimal(default)
    try:
        d = Decimal(str(value))
        return d if d.is_finite() else Decimal(default)
    except (InvalidOperation, ValueError):
        return Decimal(default)


def round_dec(value: float | int | str | Decimal, places: int = 2) -> float:
    q = Decimal("1") if places <= 0 else Decimal("1." + ("0" * places))
    return float(d_dec(value).quantize(q, rounding=ROUND_HALF_UP))


def calc_spot_pnl(
    amount_usd: float,
    entry_price: float,
    current_price: float,
    fee_rt_pct: float = 0.20,
    slippage_rt_pct: float = 0.10,
) -> dict:
    """Unified Spot P&L calculation (exact mirror of frontend/src/core/decimal.ts)."""
    amt = d_dec(amount_usd)
    ep = d_dec(entry_price)
    cp = d_dec(current_price)
    if amt <= 0 or ep <= 0 or cp <= 0:
        return {
            "qty": 0.0,
            "gross_value_usd": 0.0,
            "fee_slippage_usd": 0.0,
            "net_value_usd": 0.0,
            "net_pnl_usd": 0.0,
            "net_pnl_pct": 0.0,
        }
    qty = amt / ep
    gross_val = qty * cp
    cost_rate = (d_dec(fee_rt_pct) + d_dec(slippage_rt_pct)) / Decimal("100")
    fee_slip = amt * cost_rate
    net_val = gross_val - fee_slip
    net_pnl = net_val - amt
    net_pct = (net_pnl / amt) * Decimal("100")
    return {
        "qty": float(qty.quantize(Decimal("0.00000001"), rounding=ROUND_HALF_UP)),
        "gross_value_usd": float(gross_val.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)),
        "fee_slippage_usd": float(fee_slip.quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)),
        "net_value_usd": float(net_val.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)),
        "net_pnl_usd": float(net_pnl.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)),
        "net_pnl_pct": float(net_pct.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)),
    }
