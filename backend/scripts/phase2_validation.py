"""Phase 2 Real ML Validation, Calibration & Baseline Backtest Script.

Fetches real 1h OHLCV candles from Binance Spot public REST API (data-api.binance.vision),
enforces strict chronological train/calibration/OOS split with a purge gap (zero look-ahead),
evaluates every candidate model independently + ensemble + Bayesian/Platt calibration,
and compares net-of-cost (0.30% RT: 0.20% fee + 0.10% slippage) returns against baselines.
"""
from __future__ import annotations

import json
import math
import sys
import time
from pathlib import Path

import httpx
import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.ensemble import ExtraTreesClassifier, HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, brier_score_loss, log_loss, roc_auc_score
from sklearn.neural_network import MLPClassifier
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from backend.app.config import CLASS_HORIZON, HORIZONS
from backend.app.indicators import FEATURES, add_indicators, build_features, build_targets

PAIRS = [
    "BTCUSDT", "ETHUSDT", "BNBUSDT", "SOLUSDT", "XRPUSDT", "ADAUSDT",
    "DOGEUSDT", "AVAXUSDT", "LINKUSDT", "DOTUSDT", "LTCUSDT", "ATOMUSDT",
]
RT_COST = 0.003  # 0.20% fee + 0.10% slippage round-trip


def wilson_ci(wins: int, n: int, z: float = 1.96) -> tuple[float, float]:
    if n <= 0:
        return (0.0, 0.0)
    p = wins / n
    denom = 1.0 + z * z / n
    center = (p + z * z / (2 * n)) / denom
    half = z * math.sqrt((p * (1 - p) + z * z / (4 * n)) / n) / denom
    return (round(max(0.0, center - half) * 100, 2), round(min(1.0, center + half) * 100, 2))


def fetch_klines(client: httpx.Client, symbol: str, limit: int = 1000) -> pd.DataFrame:
    r = client.get(
        "https://data-api.binance.vision/api/v3/klines",
        params={"symbol": symbol, "interval": "1h", "limit": limit},
    )
    r.raise_for_status()
    rows = r.json()
    df = pd.DataFrame(
        [
            {
                "time": int(x[0]) // 1000,
                "open": float(x[1]),
                "high": float(x[2]),
                "low": float(x[3]),
                "close": float(x[4]),
                "volume": float(x[5]),
            }
            for x in rows
        ]
    ).set_index("time")
    return df.iloc[:-1]  # strictly drop live unclosed bar


def eval_probs(name: str, y: np.ndarray, p: np.ndarray) -> dict:
    pc = np.clip(p, 1e-6, 1.0 - 1e-6)
    pred = (pc > 0.5).astype(int)
    wins = int((pred == y).sum())
    n = len(y)
    ci = wilson_ci(wins, n)
    auc = float(roc_auc_score(y, pc))
    brier = float(brier_score_loss(y, pc))
    ll = float(log_loss(y, pc, labels=[0, 1]))
    sel_buy = pc > 0.56
    buy_n = int(sel_buy.sum())
    buy_prec = round(float(y[sel_buy].mean() * 100), 2) if buy_n >= 10 else None

    bins = []
    edges = np.linspace(0.0, 1.0, 6)
    for i in range(5):
        mask = (pc >= edges[i]) & (pc < edges[i + 1] if i < 4 else pc <= edges[i + 1])
        cnt = int(mask.sum())
        if cnt > 0:
            bins.append({
                "range": f"{edges[i]:.1f}-{edges[i+1]:.1f}",
                "n": cnt,
                "mean_pred": round(float(pc[mask].mean()), 3),
                "emp_rate": round(float(y[mask].mean()), 3),
            })

    return {
        "model": name,
        "n": n,
        "auc": round(auc, 4),
        "accuracy_pct": round(float(accuracy_score(y, pred) * 100), 2),
        "ci95_low_pct": ci[0],
        "ci95_high_pct": ci[1],
        "brier_score": round(brier, 4),
        "log_loss": round(ll, 4),
        "buy_signals_gt56": buy_n,
        "buy_precision_pct": buy_prec,
        "drift_alert": bool(auc < 0.505 or brier > 0.258),
        "bins": bins,
    }


def backtest_returns(trade_rets: list[float], name: str) -> dict:
    if not trade_rets:
        return {"strategy": name, "trades": 0, "net_return_pct": 0.0, "win_rate_pct": 0.0, "profit_factor": 0.0, "max_dd_pct": 0.0, "expected_value_pct": 0.0}
    arr = np.array(trade_rets, dtype=float)
    eq = np.cumprod(1.0 + arr)
    peak = np.maximum.accumulate(np.insert(eq, 0, 1.0))[1:]
    dd = (peak - eq) / np.where(peak > 0, peak, 1.0)
    gw = float(arr[arr > 0].sum())
    gl = float(abs(arr[arr <= 0].sum()))
    pf = round(gw / gl, 2) if gl > 0 else (9.99 if gw > 0 else 0.0)
    return {
        "strategy": name,
        "trades": len(arr),
        "win_rate_pct": round(float((arr > 0).mean() * 100), 2),
        "net_return_pct": round(float((eq[-1] - 1.0) * 100), 2),
        "profit_factor": pf,
        "max_dd_pct": round(float(dd.max() * 100), 2),
        "expected_value_pct": round(float(arr.mean() * 100), 3),
    }


def non_overlapping_strategy(df_sym: pd.DataFrame, signal_bool: np.ndarray, horizon: int = 6) -> list[float]:
    rets: list[float] = []
    closes = df_sym["close"].values
    i = 0
    n = len(df_sym)
    while i + horizon < n:
        if signal_bool[i]:
            r = (closes[i + horizon] / closes[i]) - 1.0 - RT_COST
            rets.append(float(r))
            i += horizon  # strictly non-overlapping
        else:
            i += 1
    return rets


def main():
    t0 = time.time()
    frames: dict[str, pd.DataFrame] = {}
    with httpx.Client(timeout=15.0, headers={"User-Agent": "felo-phase2-validator/1.0"}) as client:
        for sym in PAIRS:
            try:
                df = fetch_klines(client, sym, 1000)
                if len(df) >= 500:
                    frames[sym] = df
            except Exception as e:
                print(f"WARN: failed {sym}: {e}", file=sys.stderr)

    if "BTCUSDT" not in frames or len(frames) < 5:
        raise SystemExit("Insufficient real Binance data fetched.")

    btc_ind = add_indicators(frames["BTCUSDT"])
    parts = []
    ind_map = {}
    for sym, df in frames.items():
        ind = add_indicators(df)
        ind_map[sym] = ind
        f = build_features(ind, btc_ind)
        t = build_targets(ind)
        d = pd.concat([f, t], axis=1).iloc[200:]
        d = d.dropna(subset=[f"fut_{h}" for h in HORIZONS])
        d["symbol"] = sym
        d["time"] = d.index
        d["close"] = ind["close"].reindex(d.index).values
        d["ema20"] = ind["ema20"].reindex(d.index).values
        d["ema50"] = ind["ema50"].reindex(d.index).values
        d["ret24_lag"] = ind["close"].pct_change(24).reindex(d.index).values
        parts.append(d)

    data = pd.concat(parts, ignore_index=True).sort_values("time").reset_index(drop=True)
    times = data["time"].values
    gap = max(HORIZONS) * 3600
    t_train_end = float(np.quantile(times, 0.60))
    t_cal_end = float(np.quantile(times, 0.75))

    train = data[data["time"] <= t_train_end - gap]
    cal = data[(data["time"] > t_train_end) & (data["time"] <= t_cal_end - gap)]
    oos = data[data["time"] > t_cal_end].copy()

    y_col = f"fut_{CLASS_HORIZON}"
    Xtr, ytr = train[FEATURES], (train[y_col] > 0).astype(int).values
    Xca, yca = cal[FEATURES], (cal[y_col] > 0).astype(int).values
    Xoo, yoo = oos[FEATURES], (oos[y_col] > 0).astype(int).values

    age = (train["time"].max() - train["time"]).values.astype(float)
    w = np.exp(-age / max(age.max(), 1.0) * np.log(3.0))

    Xtr_f, Xca_f, Xoo_f = Xtr.fillna(0.0), Xca.fillna(0.0), Xoo.fillna(0.0)

    models = {
        "LightGBM": (lgb.LGBMClassifier(n_estimators=250, learning_rate=0.03, num_leaves=31, min_child_samples=80, subsample=0.8, colsample_bytree=0.7, reg_lambda=2.0, n_jobs=2, verbose=-1, random_state=42), False, True),
        "HistGB": (HistGradientBoostingClassifier(max_iter=180, learning_rate=0.035, max_leaf_nodes=31, min_samples_leaf=80, l2_regularization=2.0, random_state=42), False, True),
        "RandomForest": (RandomForestClassifier(n_estimators=120, max_depth=10, min_samples_leaf=30, n_jobs=2, random_state=42), True, True),
        "ExtraTrees": (ExtraTreesClassifier(n_estimators=120, max_depth=12, min_samples_leaf=30, n_jobs=2, random_state=42), True, True),
        "MLP_Neural": (make_pipeline(StandardScaler(), MLPClassifier(hidden_layer_sizes=(32, 16), max_iter=150, learning_rate_init=0.002, early_stopping=True, n_iter_no_change=8, alpha=0.05, random_state=42)), True, False),
        "LogReg": (make_pipeline(StandardScaler(), LogisticRegression(C=0.2, max_iter=300)), True, True),
    }

    p_ca_map, p_oo_map = {}, {}
    eval_rows = []
    for name, (clf, fill, use_w) in models.items():
        x_t = Xtr_f if fill else Xtr
        x_c = Xca_f if fill else Xca
        x_o = Xoo_f if fill else Xoo
        if use_w:
            if name == "LogReg":
                clf.fit(x_t, ytr, logisticregression__sample_weight=w)
            else:
                clf.fit(x_t, ytr, sample_weight=w)
        else:
            clf.fit(x_t, ytr)
        p_ca = clf.predict_proba(x_c)[:, 1]
        p_oo = clf.predict_proba(x_o)[:, 1]
        p_ca_map[name] = p_ca
        p_oo_map[name] = p_oo
        eval_rows.append(eval_probs(name, yoo, p_oo))

    # 5-model Ensemble (matching production model.py weights)
    weights = {"LightGBM": 0.35, "HistGB": 0.22, "ExtraTrees": 0.18, "MLP_Neural": 0.15, "LogReg": 0.10}
    ens_ca = np.clip(sum(weights[k] * p_ca_map[k] for k in weights), 0.01, 0.99)
    ens_oo = np.clip(sum(weights[k] * p_oo_map[k] for k in weights), 0.01, 0.99)
    ens_bayes_oo = np.clip(0.5 + (ens_oo - 0.5) * 0.72, 0.05, 0.95)

    # Platt scaling fit strictly on calibration split (NO OOS leakage!)
    platt = LogisticRegression(C=1.0)
    platt.fit(np.log(ens_ca / (1.0 - ens_ca)).reshape(-1, 1), yca)
    ens_platt_oo = platt.predict_proba(np.log(ens_oo / (1.0 - ens_oo)).reshape(-1, 1))[:, 1]

    eval_rows.append(eval_probs("Ensemble_5_Raw", yoo, ens_oo))
    eval_rows.append(eval_probs("Ensemble_5_BayesianShrink_0.72", yoo, ens_bayes_oo))
    eval_rows.append(eval_probs("Ensemble_5_PlattCalibrated", yoo, ens_platt_oo))

    # Attach OOS probs for strategy backtest vs baselines
    oos["p_ens_bayes"] = ens_bayes_oo
    oos["p_ens_raw"] = ens_oo

    # Baseline 1: Buy & Hold BTC over OOS period
    btc_oos = oos[oos["symbol"] == "BTCUSDT"].sort_values("time")
    btc_bh_ret = round(((btc_oos["close"].iloc[-1] / btc_oos["close"].iloc[0]) - 1.0 - RT_COST) * 100, 2) if len(btc_oos) > 1 else 0.0

    # Baseline 2: Equal-weight Buy & Hold across tested pairs
    eq_rets = []
    ema_rets, mom_rets, ml_rets = [], [], []
    for sym, grp in oos.groupby("symbol"):
        g = grp.sort_values("time")
        if len(g) < 10:
            continue
        eq_rets.append((g["close"].iloc[-1] / g["close"].iloc[0]) - 1.0 - RT_COST)
        ema_rets.extend(non_overlapping_strategy(g, (g["ema20"].values > g["ema50"].values), CLASS_HORIZON))
        mom_rets.extend(non_overlapping_strategy(g, (g["ret24_lag"].values > 0.015), CLASS_HORIZON))
        ml_rets.extend(non_overlapping_strategy(g, (g["p_ens_raw"].values > 0.56), CLASS_HORIZON))

    baselines = [
        {"strategy": "Buy & Hold BTC (net 0.30% RT)", "trades": 1, "win_rate_pct": 100.0 if btc_bh_ret > 0 else 0.0, "net_return_pct": btc_bh_ret, "profit_factor": 9.99 if btc_bh_ret > 0 else 0.0, "max_dd_pct": None, "expected_value_pct": btc_bh_ret},
        {"strategy": "Equal-Weight B&H 12 pairs (net)", "trades": len(eq_rets), "win_rate_pct": round(float(np.mean(np.array(eq_rets) > 0) * 100), 2), "net_return_pct": round(float(np.mean(eq_rets) * 100), 2), "profit_factor": None, "max_dd_pct": None, "expected_value_pct": round(float(np.mean(eq_rets) * 100), 2)},
        {"strategy": "Cash (USDT)", "trades": 0, "win_rate_pct": 0.0, "net_return_pct": 0.0, "profit_factor": 0.0, "max_dd_pct": 0.0, "expected_value_pct": 0.0},
        backtest_returns(ema_rets, "Simple EMA 20>50 (6h hold, net)"),
        backtest_returns(mom_rets, "Simple 24h Momentum >1.5% (6h, net)"),
        backtest_returns(ml_rets, "Ensemble_5 Raw prob>0.56 (6h, net)"),
    ]

    result = {
        "generated_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "pairs_fetched": list(frames.keys()),
        "total_rows": len(data),
        "train_rows": len(train),
        "cal_rows": len(cal),
        "oos_rows": len(oos),
        "oos_start_utc": time.strftime("%Y-%m-%d %H:%M", time.gmtime(int(oos["time"].min()))),
        "oos_end_utc": time.strftime("%Y-%m-%d %H:%M", time.gmtime(int(oos["time"].max()))),
        "purge_gap_hours": max(HORIZONS),
        "horizon_hours": CLASS_HORIZON,
        "round_trip_cost_pct": round(RT_COST * 100, 2),
        "runtime_sec": round(time.time() - t0, 1),
        "models": eval_rows,
        "baselines": baselines,
    }
    out_path = ROOT / "backend" / "scripts" / "phase2_validation_results.json"
    out_path.write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
