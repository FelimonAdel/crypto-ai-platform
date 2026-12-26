"""Self-training AI: global LightGBM models trained across the most liquid coins.

- Classifier: probability the price is higher after CLASS_HORIZON candles.
- Regressors (median + 10%/90% quantiles) per horizon -> forecast path with uncertainty band.
- Champion / challenger: each retrain produces a challenger evaluated on the most recent unseen data;
  it replaces the champion only if it is at least as good (fresh data is preferred on ties).
- Recency-weighted training so the model adapts to the current market regime.
"""
from __future__ import annotations
import pickle
import time
from dataclasses import dataclass, field

from importlib.util import find_spec
if find_spec("lightgbm"):
    import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.ensemble import ExtraTreesClassifier, HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, brier_score_loss, log_loss, roc_auc_score
from sklearn.neural_network import MLPClassifier
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from .config import CLASS_HORIZON, HORIZONS, LOW_MEMORY, MODEL_DIR
from .indicators import FEATURES, add_indicators, build_features, build_targets

N_JOBS = 1 if LOW_MEMORY else 3


@dataclass
class AIModel:
    version: int
    trained_at: int
    train_end: int                       # last candle time used for training
    clf: lgb.LGBMClassifier
    regs: dict = field(default_factory=dict)    # h -> (median, q10, q90)
    metrics: dict = field(default_factory=dict)
    feature_importance: list = field(default_factory=list)
    rows: int = 0
    symbols_used: int = 0
    ensemble_clfs: dict = field(default_factory=dict)  # optional extra classifiers: hgb, et, mlp, lr

    def predict_prob(self, X: pd.DataFrame) -> np.ndarray:
        Xf = X[FEATURES]
        p_lgb = self.clf.predict_proba(Xf)[:, 1]
        extra = getattr(self, "ensemble_clfs", None) or {}
        if not extra:
            return p_lgb
        probs = [0.35 * p_lgb]
        wsum = 0.35
        weights_map = [
            ("hgb", 0.22, False),
            ("et", 0.18, True),
            ("mlp", 0.15, True),
            ("lr", 0.10, True),
        ]
        Xf_filled = None
        for key, wt, needs_fill in weights_map:
            if key not in extra:
                continue
            try:
                inp = (Xf_filled if Xf_filled is not None else Xf.fillna(0.0)) if needs_fill else Xf
                if needs_fill and Xf_filled is None:
                    Xf_filled = inp
                probs.append(wt * extra[key].predict_proba(inp)[:, 1])
                wsum += wt
            except Exception:  # noqa: BLE001
                pass
        raw = np.clip(sum(probs) / wsum, 0.01, 0.99)
        # Bayesian temperature shrinkage toward 0.5 to prevent overconfident uncalibrated probabilities
        return np.clip(0.5 + (raw - 0.5) * 0.72, 0.05, 0.95)

    def predict(self, X: pd.DataFrame) -> dict:
        X = X[FEATURES]
        out = {"prob_up": self.predict_prob(X)}
        for h, (m, lo, hi) in self.regs.items():
            out[f"ret_{h}"] = m.predict(X)
            out[f"lo_{h}"] = lo.predict(X)
            out[f"hi_{h}"] = hi.predict(X)
        return out

    def save(self):
        MODEL_DIR.mkdir(parents=True, exist_ok=True)
        with open(MODEL_DIR / f"model_v{self.version}.pkl", "wb") as fh:
            pickle.dump(self, fh)

    @staticmethod
    def load(version: int) -> "AIModel | None":
        p = MODEL_DIR / f"model_v{version}.pkl"
        if not p.exists():
            return None
        with open(p, "rb") as fh:
            return pickle.load(fh)


def build_dataset(frames: dict[str, pd.DataFrame], btc: pd.DataFrame) -> pd.DataFrame:
    btc_ind = add_indicators(btc)
    parts = []
    for sym, df in frames.items():
        if len(df) < 300:
            continue
        df = df.iloc[:-1]  # drop the still-open candle
        ind = add_indicators(df)
        f = build_features(ind, btc_ind)
        t = build_targets(ind)
        d = pd.concat([f, t], axis=1).iloc[200:]
        d = d.dropna(subset=[f"fut_{h}" for h in HORIZONS])
        d["symbol"] = sym
        d["time"] = d.index
        parts.append(d)
    if not parts:
        return pd.DataFrame()
    return pd.concat(parts, ignore_index=True).sort_values("time").reset_index(drop=True)


def _clf():
    return lgb.LGBMClassifier(n_estimators=350, learning_rate=0.03, num_leaves=31, min_child_samples=200,
                              subsample=0.8, subsample_freq=1, colsample_bytree=0.7, reg_lambda=2.0,
                              n_jobs=N_JOBS, verbose=-1)


def _reg(objective="regression", alpha=None):
    kw = dict(n_estimators=250, learning_rate=0.04, num_leaves=31, min_child_samples=200, subsample=0.8,
              subsample_freq=1, colsample_bytree=0.7, reg_lambda=2.0, n_jobs=N_JOBS, verbose=-1)
    if objective == "quantile":
        return lgb.LGBMRegressor(objective="quantile", alpha=alpha, **kw)
    return lgb.LGBMRegressor(objective="huber", alpha=0.9 if alpha is None else alpha, **kw)


def evaluate_clf(model: AIModel, X: pd.DataFrame, y: np.ndarray) -> dict:
    p = model.predict_prob(X) if hasattr(model, "predict_prob") else model.clf.predict_proba(X[FEATURES])[:, 1]
    p_clip = np.clip(p, 1e-6, 1.0 - 1e-6)
    brier = float(brier_score_loss(y, p_clip))
    ll = float(log_loss(y, p_clip, labels=[0, 1]))
    res = {
        "accuracy": float(accuracy_score(y, p > 0.5)),
        "brier_score": round(brier, 4),
        "log_loss": round(ll, 4),
    }
    try:
        res["auc"] = float(roc_auc_score(y, p))
    except ValueError:
        res["auc"] = 0.5
    sel = p > 0.56
    res["precision_buy"] = float(y[sel].mean()) if sel.sum() > 20 else None
    sel_s = p < 0.44
    res["precision_sell"] = float(1 - y[sel_s].mean()) if sel_s.sum() > 20 else None
    res["drift_alert"] = bool(res["auc"] < 0.505 or brier > 0.258)
    return res


def train_model(data: pd.DataFrame, version: int, log=print) -> tuple[AIModel, pd.DataFrame]:
    """Train a 5-model Ensemble challenger (LightGBM + HistGB + ExtraTrees + MLP + LogReg). Returns model and holdout."""
    t0 = time.time()
    times = data["time"].values
    cutoff = np.quantile(times, 0.85)
    gap = max(HORIZONS) * 3600
    train = data[data["time"] <= cutoff - gap]
    hold = data[data["time"] > cutoff]
    y_col = f"fut_{CLASS_HORIZON}"
    Xtr, Xho = train[FEATURES], hold[FEATURES]
    ytr = (train[y_col] > 0).astype(int).values
    yho = (hold[y_col] > 0).astype(int).values

    # recency weighting: newest samples ~3x the weight of the oldest
    age = (train["time"].max() - train["time"]).values.astype(float)
    w = np.exp(-age / max(age.max(), 1) * np.log(3))

    log(f"تدريب نموذج Ensemble خماسي جديد v{version} (LGBM + HGB + ExtraTrees + MLP + LogReg) على {len(train):,} صف ({data['symbol'].nunique()} عملة)")
    clf = _clf()
    clf.fit(Xtr, ytr, sample_weight=w)

    Xtr_filled = Xtr.fillna(0.0)
    ensemble_clfs = {}
    try:
        hgb = HistGradientBoostingClassifier(max_iter=200, learning_rate=0.035, max_leaf_nodes=31,
                                             min_samples_leaf=150, l2_regularization=2.0, random_state=42)
        hgb.fit(Xtr, ytr, sample_weight=w)
        ensemble_clfs["hgb"] = hgb
    except Exception as e:  # noqa: BLE001
        log(f"تنبيه: تعذّر تدريب HGB ({e})")
    try:
        et = ExtraTreesClassifier(
            n_estimators=80 if LOW_MEMORY else 120,
            max_depth=12,
            min_samples_leaf=40,
            n_jobs=1 if LOW_MEMORY else 2,
            random_state=42,
        )
        et.fit(Xtr_filled, ytr, sample_weight=w)
        ensemble_clfs["et"] = et
    except Exception as e:  # noqa: BLE001
        log(f"تنبيه: تعذّر تدريب ExtraTrees ({e})")
    try:
        mlp = make_pipeline(
            StandardScaler(),
            MLPClassifier(
                hidden_layer_sizes=(32, 16),
                max_iter=150,
                learning_rate_init=0.002,
                early_stopping=True,
                n_iter_no_change=8,
                alpha=0.05,
                random_state=42,
            ),
        )
        mlp.fit(Xtr_filled, ytr)
        ensemble_clfs["mlp"] = mlp
    except Exception as e:  # noqa: BLE001
        log(f"تنبيه: تعذّر تدريب MLP Neural ({e})")
    try:
        lr = make_pipeline(StandardScaler(), LogisticRegression(C=0.2, max_iter=300))
        lr.fit(Xtr_filled, ytr, logisticregression__sample_weight=w)
        ensemble_clfs["lr"] = lr
    except Exception as e:  # noqa: BLE001
        log(f"تنبيه: تعذّر تدريب LogReg ({e})")

    model = AIModel(version=version, trained_at=int(time.time()), train_end=int(train["time"].max()),
                    clf=clf, rows=len(train), symbols_used=int(data["symbol"].nunique()),
                    ensemble_clfs=ensemble_clfs)

    for h in HORIZONS:
        y = train[f"fut_{h}"].values
        m = _reg("regression", alpha=float(np.quantile(np.abs(y), 0.9)))
        lo, hi = _reg("quantile", 0.1), _reg("quantile", 0.9)
        m.fit(Xtr, y, sample_weight=w)
        lo.fit(Xtr, y, sample_weight=w)
        hi.fit(Xtr, y, sample_weight=w)
        model.regs[h] = (m, lo, hi)

    metrics = evaluate_clf(model, Xho, yho)
    preds = model.regs[CLASS_HORIZON][0].predict(Xho)
    metrics["directional_accuracy"] = float(np.mean(np.sign(preds) == np.sign(hold[y_col].values)))
    inside = (hold[y_col].values >= model.regs[CLASS_HORIZON][1].predict(Xho)) & \
             (hold[y_col].values <= model.regs[CLASS_HORIZON][2].predict(Xho))
    metrics["band_coverage"] = float(inside.mean())
    metrics["holdout_rows"] = int(len(hold))
    metrics["train_seconds"] = round(time.time() - t0, 1)
    model.metrics = metrics
    imp = clf.booster_.feature_importance(importance_type="gain")
    tot = imp.sum() or 1
    model.feature_importance = sorted(
        [{"feature": f, "importance": float(v / tot)} for f, v in zip(FEATURES, imp)],
        key=lambda x: -x["importance"])
    log(f"v{version}: AUC={metrics['auc']:.3f} دقة={metrics['accuracy']:.3f} "
        f"دقة الاتجاه={metrics['directional_accuracy']:.3f} ({metrics['train_seconds']} ث)")
    return model, hold


def compare(champion: AIModel, challenger: AIModel, hold: pd.DataFrame) -> tuple[bool, dict]:
    """Evaluate both on recent data neither was trained on. Strict promotion prevents negative drift."""
    fresh = hold[hold["time"] > champion.train_end + max(HORIZONS) * 3600]
    if len(fresh) < 500:
        return False, {"reason": "Insufficient unseen data", "rows": len(fresh)}
    y = (fresh[f"fut_{CLASS_HORIZON}"] > 0).astype(int).values
    a = evaluate_clf(champion, fresh, y)
    b = evaluate_clf(challenger, fresh, y)
    auc_gain = b["auc"] - a["auc"]
    brier_delta = b.get("brier_score", 1.0) - a.get("brier_score", 1.0)
    # Require real AUC improvement without degrading probability calibration
    promote = bool(auc_gain > 0.001 and brier_delta <= 0.002)
    return promote, {
        "champion_auc": round(a["auc"], 4),
        "challenger_auc": round(b["auc"], 4),
        "champion_brier": a.get("brier_score"),
        "challenger_brier": b.get("brier_score"),
        "challenger_log_loss": b.get("log_loss"),
        "drift_alert": b.get("drift_alert", False),
        "rows": int(len(fresh)),
    }
