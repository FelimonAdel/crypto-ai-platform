"""Portable, deterministic Spot models. No unpickling or client credentials."""

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression, Ridge
from .indicators import add_indicators, build_features

# Seconds per candle, horizons in CLOSED bars. No horizon interpolation.
CADENCE = {
    "5m": (300, [1, 3, 6]),
    "1h": (3600, [1, 4, 24]),
    "4h": (14400, [18, 30]),
    "1d": (86400, [7, 30]),
}
X = [
    "ret_1",
    "ret_6",
    "ret_24",
    "rsi",
    "macd_hist_n",
    "atr_pct",
    "vol_ratio",
    "obv_slope",
    "volatility_24",
    "range_pos_48",
    "rel_strength_24",
    "btc_ret_6",
    "trend",
    "corr",
]
COST = 0.0035  # assumed 10 bp fee + 5 bp slippage per side + 5 bp spread


def prepare(frames, seconds):
    parts = []
    btc = add_indicators(frames["BTCUSDT"])
    for symbol, df in frames.items():
        if (
            len(df) < 500
            or not np.isfinite(df.values).all()
            or (np.diff(df.index) != seconds).any()
        ):
            continue
        if (
            (df.low <= 0)
            | (df.volume < 0)
            | (df.high < df[["close", "open"]].max(axis=1))
            | (df.low > df[["close", "open"]].min(axis=1))
        ).any():
            continue
        ind = add_indicators(df)
        f = build_features(ind, btc)
        f["trend"] = f.ema20_50
        f["corr"] = df.close.pct_change().rolling(60).corr(btc.close.pct_change())
        f["price"] = df.close
        f["low"], f["high"] = df.low, df.high
        f["symbol"], f["t"] = symbol, df.index + seconds
        f["regime"] = np.select(
            [f.trend > 0.005, f.trend < -0.005], ["bull", "bear"], default="range"
        )
        parts.append(f[X + ["symbol", "t", "price", "regime", "low", "high"]])
    return pd.concat(parts, ignore_index=True).replace([np.inf, -np.inf], np.nan)


def targets(frame, h):
    d = frame.copy()
    by = d.groupby("symbol", sort=False)
    d["r"] = by.price.shift(-h) / d.price - 1
    d["end"] = by.t.shift(-h)
    d["floor"] = by.low.transform(lambda x: x.rolling(h).min().shift(-h)) / d.price - 1
    d["ceiling"] = (
        by.high.transform(lambda x: x.rolling(h).max().shift(-h)) / d.price - 1
    )
    return d.dropna(subset=X).sort_values(["t", "symbol"]).reset_index(drop=True)


def split(data, start):
    """Labels must be observed strictly before calibration, validation and test origins."""
    available = data[data.end < start]
    stamps = available.t.unique()
    if len(stamps) < 240:
        raise ValueError("short history")
    cut = stamps[int(0.75 * len(stamps))]
    return available[available.end < cut], available[available.t >= cut]


def features(data, m):
    return np.clip((data[X].values - m["mu"]) / m["sd"], -6, 6)


def component(d, m):
    z = features(d, m)
    p = 1 / (1 + np.exp(-np.clip(z @ np.array(m["beta"]) + m["intercept"], -32, 32)))
    return p, d.regime.map(m["rates"]).fillna(m["prior"]).values


def fit(data, start):
    tr, cal = split(data, start)
    y = (tr.r > 0).astype(int)
    m = dict(
        mu=tr[X].mean().tolist(),
        sd=tr[X].std().clip(lower=1e-8).tolist(),
        prior=float(y.mean()),
        trainEnd=int(cal.end.max()),
        rows=len(tr),
        rates={},
    )
    for k, g in tr.groupby("regime"):
        m["rates"][k] = float(((g.r > 0).sum() + 50 * m["prior"]) / (len(g) + 50))
    z = features(tr, m)
    lr = LogisticRegression(C=0.015, max_iter=400).fit(z, y)
    reg = Ridge(alpha=len(tr) * 0.2).fit(z, tr.r.values)
    m.update(
        beta=lr.coef_[0].tolist(),
        intercept=float(lr.intercept_[0]),
        coef=reg.coef_.tolist(),
        bias=float(reg.intercept_),
    )
    a, b = component(cal, m)
    truth = (cal.r > 0).values
    scores = [float(np.mean((v - truth) ** 2)) for v in [a, b]]
    # Optimise a bounded blend only on the calibration window.
    w = float(
        min(
            [0, 0.25, 0.5, 0.75, 1],
            key=lambda x: np.mean((x * a + (1 - x) * b - truth) ** 2),
        )
    )
    p = w * a + (1 - w) * b
    # Regularized logistic recalibration. OOS reliability checked separately.
    recal = LogisticRegression(C=0.1).fit((p - 0.5).reshape(-1, 1) * 10, truth)
    errors = cal.r.values - (features(cal, m) @ reg.coef_ + reg.intercept_)
    m.update(
        weight=w,
        slope=float(recal.coef_[0, 0]),
        offset=float(recal.intercept_[0]),
        residual=np.quantile(errors, [0.1, 0.9]).tolist(),
        scores=scores,
    )
    return m


def forecast(d, m):
    if d.empty or d.t.min() <= m["trainEnd"]:
        raise ValueError("overlap or empty evaluation")
    a, b = component(d, m)
    raw = m["weight"] * a + (1 - m["weight"]) * b
    p = 1 / (1 + np.exp(-np.clip((raw - 0.5) * 10 * m["slope"] + m["offset"], -30, 30)))
    z = features(d, m)
    r = z @ np.array(m["coef"]) + m["bias"]
    return d.assign(
        p=p,
        estimate=r,
        lo=r + m["residual"][0],
        hi=r + m["residual"][1],
        drift=(np.abs(z) >= 5).sum(axis=1),
        base=m["prior"],
    )


def metrics(d):
    if not len(d):
        return {"n": 0}
    p = d.p.values
    r = d.r.values
    y = r > 0
    hit = (p >= 0.5) == y
    error = d.estimate.values - r
    bins = np.minimum((p * 10).astype(int), 9)
    ece = sum(abs((p[bins == b] - y[bins == b]).sum()) for b in set(bins)) / len(y)
    tp = int(((p >= 0.5) & y).sum())
    return dict(
        n=len(d),
        correct=int(hit.sum()),
        accuracy=float(hit.mean()),
        mae=float(abs(error).mean()),
        rmse=float(np.sqrt((error**2).mean())),
        brier=float(((p - y) ** 2).mean()),
        ece=float(ece),
        precision=tp / int((p >= 0.5).sum()) if (p >= 0.5).any() else None,
        recall=tp / int(y.sum()) if y.any() else None,
        baseline=float(((d.base.values - y) ** 2).mean()) if "base" in d else 0.25,
    )


def qualifies(s):
    return (
        s["n"] >= 250
        and s["brier"] < min(0.25, s["baseline"]) - 0.001
        and s["ece"] < 0.06
        and s["accuracy"] > 0.52
    )


def folds(d):
    labeled = d.dropna(subset=["r"])
    times = labeled.t.unique()
    blocks = []
    for group in np.array_split(times[int(0.60 * len(times)) :], 3):
        model = fit(d, group[0])
        predicted = forecast(labeled[labeled.t.isin(group)], model)
        blocks.append(predicted.assign(trainedThrough=model["trainEnd"]))
    return pd.concat(blocks, ignore_index=True)


def portfolio_stats(returns, count):
    a = np.asarray(returns)
    equity = np.r_[1, np.cumprod(1 + a)]
    neg = abs(a[a < 0].sum())
    downside = np.sqrt((np.minimum(0, a) ** 2).mean())
    return {
        "days": len(a),
        "trades": count,
        "net": float(equity[-1] - 1),
        "avgWin": float(a[a > 0].mean()) if (a > 0).any() else None,
        "avgLoss": float(a[a < 0].mean()) if (a < 0).any() else None,
        "expectancy": float(a.sum()/count) if count else None,
        "drawdown": float((1 - equity / np.maximum.accumulate(equity)).max()),
        "winRate": float((a > 0).sum() / count) if count else None,
        "profitFactor": float(a[a > 0].sum() / neg) if neg else None,
        "sharpe": float(a.mean() / a.std() * np.sqrt(365)) if a.std() else None,
        "sortino": float(a.mean() / downside * np.sqrt(365)) if downside else None,
    }


def benchmark(test):
    """One position maximum. Mutually exclusive daily intervals. Research policy, not fills."""
    days = []
    for ts in test.t.unique()[::24]:
        g = test[test.t == ts]
        btc = g[g.symbol == "BTCUSDT"]
        if btc.empty:
            continue
        r = float(btc.r.iloc[0])
        eligible = g[
            (g.p >= 0.58) & (g.estimate > COST) & (g.trend > 0) & (g.drift == 0)
        ]
        pick = None if eligible.empty else eligible.sort_values("estimate").iloc[-1]
        days.append((r, btc.trend.iloc[0] > 0, None if pick is None else float(pick.r)))
    if not days:
        return {}
    hold = [a for a, _, _ in days]
    hold[0] = (1 + hold[0]) * (1 - COST / 2) - 1
    hold[-1] = (1 + hold[-1]) * (1 - COST / 2) - 1
    out = {"cash": portfolio_stats([0] * len(days), 0), "BTC": portfolio_stats(hold, 0)}
    for k, c in [("trend", COST), ("model", COST), ("doubleCost", COST * 2)]:
        moves = [(a if b else None) if k == "trend" else v for a, b, v in days]
        out[k] = portfolio_stats(
            [v - c if v is not None else 0 for v in moves],
            sum(v is not None for v in moves),
        )
    return out


def correlations(hourly, anchor):
    """Pearson correlations from 168 one-hour log returns ending at one shared close."""
    ix = pd.Index(np.arange(anchor - 169 * 3600, anchor, 3600))
    aligned = pd.DataFrame(
        {s: df.close.reindex(ix) for s, df in hourly.items() if df.index.is_unique}
    )
    valid = aligned.loc[:, (aligned.gt(0) & np.isfinite(aligned)).all()]
    matrix = np.log(valid).diff().iloc[1:].corr(min_periods=168)
    return {
        s: {
            other: float(np.clip(v, -1, 1))
            for other, v in col.items()
            if s != other and np.isfinite(v)
        }
        for s, col in matrix.items()
    }
