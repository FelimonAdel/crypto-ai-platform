"""Self-training AI: global LightGBM models trained across the most liquid coins.

- Classifier: probability the price is higher after CLASS_HORIZON candles.
- Regressors (median + 10%/90% quantiles) per horizon -> forecast path with uncertainty band.
- Champion / challenger: each retrain produces a challenger evaluated on the most recent unseen data;
  it replaces the champion only if it is at least as good (fresh data is preferred on ties).
- Recency-weighted training so the model adapts to the current market regime.
"""
import pickle
import time
from dataclasses import dataclass, field

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, roc_auc_score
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
    ensemble_clfs: dict = field(default_factory=dict)  # optional extra classifiers: hgb, lr

    def predict_prob(self, X: pd.DataFrame) -> np.ndarray:
        Xf = X[FEATURES]
        p_lgb = self.clf.predict_proba(Xf)[:, 1]
        extra = getattr(self, "ensemble_clfs", None) or {}
        if not extra:
            return p_lgb
        probs = [0.50 * p_lgb]
        wsum = 0.50
        if "hgb" in extra:
            try:
                probs.append(0.30 * extra["hgb"].predict_proba(Xf)[:, 1])
                wsum += 0.30
            except Exception:  # noqa: BLE001
                pass
        if "lr" in extra:
            try:
                probs.append(0.20 * extra["lr"].predict_proba(Xf.fillna(0.0))[:, 1])
                wsum += 0.20
            except Exception:  # noqa: BLE001
                pass
        return np.clip(sum(probs) / wsum, 0.01, 0.99)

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
    res = {"accuracy": float(accuracy_score(y, p > 0.5))}
    try:
        res["auc"] = float(roc_auc_score(y, p))
    except ValueError:
        res["auc"] = 0.5
    sel = p > 0.58
    res["precision_buy"] = float(y[sel].mean()) if sel.sum() > 20 else None
    sel_s = p < 0.42
    res["precision_sell"] = float(1 - y[sel_s].mean()) if sel_s.sum() > 20 else None
    return res


def train_model(data: pd.DataFrame, version: int, log=print) -> tuple[AIModel, pd.DataFrame]:
    """Train a 3-model Ensemble challenger (LightGBM + HistGB + LogisticRegression). Returns model and holdout."""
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

    log(f"تدريب نموذج Ensemble جديد v{version} (LightGBM + HGB + LogReg) على {len(train):,} صف ({data['symbol'].nunique()} عملة)")
    clf = _clf()
    clf.fit(Xtr, ytr, sample_weight=w)

    ensemble_clfs = {}
    try:
        hgb = HistGradientBoostingClassifier(max_iter=200, learning_rate=0.035, max_leaf_nodes=31,
                                             min_samples_leaf=150, l2_regularization=2.0, random_state=42)
        hgb.fit(Xtr, ytr, sample_weight=w)
        ensemble_clfs["hgb"] = hgb
    except Exception as e:  # noqa: BLE001
        log(f"تنبيه: تعذّر تدريب HGB ({e})")
    try:
        lr = make_pipeline(StandardScaler(), LogisticRegression(C=0.2, max_iter=300))
        lr.fit(Xtr.fillna(0.0), ytr, logisticregression__sample_weight=w)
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
    """Evaluate both on recent data neither was trained on."""
    fresh = hold[hold["time"] > champion.train_end + max(HORIZONS) * 3600]
    if len(fresh) < 500:
        fresh = hold
    y = (fresh[f"fut_{CLASS_HORIZON}"] > 0).astype(int).values
    a = evaluate_clf(champion, fresh, y)
    b = evaluate_clf(challenger, fresh, y)
    promote = b["auc"] >= a["auc"] - 0.003
    return promote, {"champion_auc": a["auc"], "challenger_auc": b["auc"], "rows": int(len(fresh))}
