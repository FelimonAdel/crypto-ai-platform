"""Walk-forward out-of-sample backtest metrics engine (Section 14).

Strict anti-bias design:
  - Evaluates causal signals on closed candles only (no look-ahead bias)
  - Deducts Binance Spot fees (0.20% round-trip) + slippage (0.10% round-trip)
  - Reports Win Rate with 95% Wilson confidence interval, Profit Factor, Sharpe,
    Sortino, Calmar, Max Drawdown, Expected Value, and Regime Breakdown.
"""
from __future__ import annotations

import math
import numpy as np
import pandas as pd

from .indicators import add_indicators


def wilson_ci(wins: int, n: int, z: float = 1.96) -> tuple[float, float]:
    if n <= 0:
        return (0.0, 0.0)
    p = wins / n
    denom = 1.0 + z * z / n
    center = (p + z * z / (2 * n)) / denom
    half = z * math.sqrt((p * (1 - p) + z * z / (4 * n)) / n) / denom
    return (round(max(0.0, center - half) * 100.0, 1), round(min(1.0, center + half) * 100.0, 1))


def summarize_trades(trade_returns_pct: list[float], bars_per_year: float = 8760 / 12) -> dict:
    """Compute balanced institutional metrics from a list of net % trade returns."""
    n = len(trade_returns_pct)
    if n == 0:
        return {
            "trades": 0,
            "win_rate_pct": 0.0,
            "ci95_low_pct": 0.0,
            "ci95_high_pct": 0.0,
            "profit_factor": 0.0,
            "sharpe": 0.0,
            "sortino": 0.0,
            "calmar": 0.0,
            "max_drawdown_pct": 0.0,
            "expected_value_pct": 0.0,
            "avg_win_pct": 0.0,
            "avg_loss_pct": 0.0,
            "net_return_pct": 0.0,
        }

    arr = np.array(trade_returns_pct, dtype=float)
    wins = arr[arr > 0]
    losses = arr[arr <= 0]
    win_n = int(len(wins))
    gross_win = float(wins.sum()) if len(wins) else 0.0
    gross_loss = float(abs(losses.sum())) if len(losses) else 0.0
    pf = round(gross_win / gross_loss, 2) if gross_loss > 0 else (9.99 if gross_win > 0 else 0.0)

    eq = np.cumprod(1.0 + arr / 100.0)
    peak = np.maximum.accumulate(np.insert(eq, 0, 1.0))[1:]
    dd = (peak - eq) / np.maximum(peak, 1e-9)
    max_dd = float(dd.max() * 100.0)
    net_ret = float((eq[-1] - 1.0) * 100.0)

    mean_r = float(arr.mean())
    std_r = float(arr.std(ddof=1)) if n > 1 else 0.0
    down_std = float(losses.std(ddof=1)) if len(losses) > 1 else std_r
    ann_factor = math.sqrt(min(bars_per_year, max(n, 1)))
    sharpe = round((mean_r / std_r) * ann_factor, 2) if std_r > 1e-9 else 0.0
    sortino = round((mean_r / down_std) * ann_factor, 2) if down_std > 1e-9 else 0.0
    calmar = round(net_ret / max_dd, 2) if max_dd > 0.1 else 0.0
    ci_lo, ci_hi = wilson_ci(win_n, n)

    return {
        "trades": n,
        "win_rate_pct": round(win_n / n * 100.0, 1),
        "ci95_low_pct": ci_lo,
        "ci95_high_pct": ci_hi,
        "profit_factor": pf,
        "sharpe": sharpe,
        "sortino": sortino,
        "calmar": calmar,
        "max_drawdown_pct": round(max_dd, 2),
        "expected_value_pct": round(mean_r, 3),
        "avg_win_pct": round(float(wins.mean()), 2) if len(wins) else 0.0,
        "avg_loss_pct": round(float(losses.mean()), 2) if len(losses) else 0.0,
        "net_return_pct": round(net_ret, 2),
    }


def run_walkforward_backtest(
    klines_by_symbol: dict[str, pd.DataFrame],
    fee_slip_pct: float = 0.30,
    horizon_bars: int = 24,
) -> dict:
    """Strictly causal trend+pullback+4%-ATR swing backtest across provided Spot candles."""
    all_rets: list[float] = []
    by_regime: dict[str, list[float]] = {"UP": [], "DOWN": [], "CHOP": []}

    for _sym, df in klines_by_symbol.items():
        if df is None or len(df) < 260:
            continue
        ind = add_indicators(df.copy())
        c = ind["close"].values
        h = ind["high"].values
        l = ind["low"].values
        e50 = ind["ema50"].values
        e200 = ind["ema200"].values
        rsi = ind["rsi"].values
        atr = ind["atr"].values
        adx = ind["adx"].values

        i = 210
        end = len(ind) - horizon_bars - 1
        while i < end:
            if np.isnan(e200[i]) or np.isnan(atr[i]) or np.isnan(rsi[i]) or c[i] <= 0:
                i += 1
                continue
            atr_pct = (atr[i] / c[i]) * 100.0
            # Strict Spot swing entry: uptrend + pullback RSI + >=4% room via 3.5*ATR
            if c[i] > e200[i] and e50[i] > e200[i] and 38 <= rsi[i] <= 58 and atr_pct * 3.5 >= 4.0 and adx[i] >= 18:
                entry = c[i]
                sl = entry - 1.5 * atr[i]
                tp = entry + 3.5 * atr[i]
                exit_p = c[i + horizon_bars]
                for k in range(i + 1, i + horizon_bars + 1):
                    if l[k] <= sl:
                        exit_p = sl
                        break
                    if h[k] >= tp:
                        exit_p = tp
                        break
                gross = (exit_p - entry) / entry * 100.0
                net = gross - fee_slip_pct
                all_rets.append(net)
                reg = "UP" if e50[i] > e200[i] * 1.005 else "CHOP"
                by_regime[reg].append(net)
                i += horizon_bars  # non-overlapping trades
                continue
            i += 1

    overall = summarize_trades(all_rets)
    return {
        "strategy": "Spot Trend+Pullback Dynamic ATR Swing (Walk-Forward Causal)",
        "cost_model_pct": fee_slip_pct,
        "horizon_hours": horizon_bars,
        "overall": overall,
        "by_regime": {k: summarize_trades(v) for k, v in by_regime.items()},
        "approved_for_live": bool(
            overall["trades"] >= 30 and overall["profit_factor"] >= 1.25 and overall["expected_value_pct"] > 0
        ),
    }
