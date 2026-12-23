"""Technical indicators, ML feature engineering, candlestick patterns and support/resistance detection."""
import numpy as np
import pandas as pd

from .config import HORIZONS


# ---------------------------------------------------------------- indicators
def ema(s: pd.Series, n: int) -> pd.Series:
    return s.ewm(span=n, adjust=False, min_periods=n).mean()


def rsi(c: pd.Series, n: int = 14) -> pd.Series:
    d = c.diff()
    gain = d.clip(lower=0).ewm(alpha=1 / n, adjust=False, min_periods=n).mean()
    loss = (-d.clip(upper=0)).ewm(alpha=1 / n, adjust=False, min_periods=n).mean()
    rs = gain / loss.replace(0, np.nan)
    out = 100 - 100 / (1 + rs)
    return out.fillna(100.0).where(loss.notna())


def true_range(df: pd.DataFrame) -> pd.Series:
    pc = df["close"].shift(1)
    return pd.concat([df["high"] - df["low"], (df["high"] - pc).abs(), (df["low"] - pc).abs()], axis=1).max(axis=1)


def add_indicators(df: pd.DataFrame) -> pd.DataFrame:
    """Return a copy of OHLCV df with all indicator columns."""
    df = df.copy()
    c, h, l, v = df["close"], df["high"], df["low"], df["volume"]
    df["ema20"], df["ema50"], df["ema200"] = ema(c, 20), ema(c, 50), ema(c, 200)
    df["rsi"] = rsi(c, 14)
    df["rsi7"] = rsi(c, 7)
    e12, e26 = ema(c, 12), ema(c, 26)
    df["macd"] = e12 - e26
    df["macd_signal"] = df["macd"].ewm(span=9, adjust=False).mean()
    df["macd_hist"] = df["macd"] - df["macd_signal"]
    mid = c.rolling(20).mean()
    sd = c.rolling(20).std()
    df["bb_mid"], df["bb_upper"], df["bb_lower"] = mid, mid + 2 * sd, mid - 2 * sd
    tr = true_range(df)
    df["atr"] = tr.ewm(alpha=1 / 14, adjust=False, min_periods=14).mean()
    # ADX / DI
    up, dn = h.diff(), -l.diff()
    plus_dm = np.where((up > dn) & (up > 0), up, 0.0)
    minus_dm = np.where((dn > up) & (dn > 0), dn, 0.0)
    atr_s = tr.ewm(alpha=1 / 14, adjust=False).mean()
    pdi = 100 * pd.Series(plus_dm, index=df.index).ewm(alpha=1 / 14, adjust=False).mean() / atr_s
    mdi = 100 * pd.Series(minus_dm, index=df.index).ewm(alpha=1 / 14, adjust=False).mean() / atr_s
    dx = 100 * (pdi - mdi).abs() / (pdi + mdi).replace(0, np.nan)
    df["plus_di"], df["minus_di"] = pdi, mdi
    df["adx"] = dx.ewm(alpha=1 / 14, adjust=False, min_periods=14).mean()
    # Stochastic
    ll, hh = l.rolling(14).min(), h.rolling(14).max()
    df["stoch_k"] = (100 * (c - ll) / (hh - ll).replace(0, np.nan)).rolling(3).mean()
    df["stoch_d"] = df["stoch_k"].rolling(3).mean()
    # Volume / OBV
    df["vol_ma20"] = v.rolling(20).mean()
    df["obv"] = (np.sign(c.diff()).fillna(0) * v).cumsum()
    return df


# ---------------------------------------------------------------- features
FEATURES = [
    "ret_1", "ret_3", "ret_6", "ret_12", "ret_24", "ret_72",
    "rsi", "rsi7", "rsi_slope", "macd_n", "macd_hist_n", "macd_hist_slope",
    "dist_ema20", "dist_ema50", "dist_ema200", "ema20_50", "ema50_200",
    "bb_pos", "bb_width", "atr_pct", "adx", "di_diff", "stoch_k", "stoch_d",
    "vol_ratio", "vol_ratio_5", "obv_slope", "volatility_24", "volatility_ratio",
    "range_pos_48", "dist_high_168", "dist_low_168", "body", "upper_wick", "lower_wick",
    "hour_sin", "hour_cos", "dow",
    "btc_ret_1", "btc_ret_6", "btc_ret_24", "btc_rsi", "rel_strength_24",
]


def build_features(ind: pd.DataFrame, btc_ind: pd.DataFrame | None = None) -> pd.DataFrame:
    """Scale-free features usable by one global model across all coins. `ind` must come from add_indicators."""
    c, o, h, l, v = ind["close"], ind["open"], ind["high"], ind["low"], ind["volume"]
    f = pd.DataFrame(index=ind.index)
    lc = np.log(c)
    for n in (1, 3, 6, 12, 24, 72):
        f[f"ret_{n}"] = lc.diff(n)
    f["rsi"] = ind["rsi"]
    f["rsi7"] = ind["rsi7"]
    f["rsi_slope"] = ind["rsi"].diff(3)
    f["macd_n"] = ind["macd"] / c
    f["macd_hist_n"] = ind["macd_hist"] / c
    f["macd_hist_slope"] = ind["macd_hist"].diff(3) / c
    f["dist_ema20"] = c / ind["ema20"] - 1
    f["dist_ema50"] = c / ind["ema50"] - 1
    f["dist_ema200"] = c / ind["ema200"] - 1
    f["ema20_50"] = ind["ema20"] / ind["ema50"] - 1
    f["ema50_200"] = ind["ema50"] / ind["ema200"] - 1
    width = (ind["bb_upper"] - ind["bb_lower"]).replace(0, np.nan)
    f["bb_pos"] = (c - ind["bb_lower"]) / width
    f["bb_width"] = width / ind["bb_mid"]
    f["atr_pct"] = ind["atr"] / c
    f["adx"] = ind["adx"]
    f["di_diff"] = ind["plus_di"] - ind["minus_di"]
    f["stoch_k"] = ind["stoch_k"]
    f["stoch_d"] = ind["stoch_d"]
    f["vol_ratio"] = v / ind["vol_ma20"].replace(0, np.nan)
    f["vol_ratio_5"] = v.rolling(5).mean() / ind["vol_ma20"].replace(0, np.nan)
    f["obv_slope"] = ind["obv"].diff(10) / v.rolling(10).sum().replace(0, np.nan)
    r1 = lc.diff()
    f["volatility_24"] = r1.rolling(24).std()
    f["volatility_ratio"] = f["volatility_24"] / r1.rolling(168, min_periods=48).std()
    lo48, hi48 = l.rolling(48).min(), h.rolling(48).max()
    f["range_pos_48"] = (c - lo48) / (hi48 - lo48).replace(0, np.nan)
    f["dist_high_168"] = c / h.rolling(168, min_periods=24).max() - 1
    f["dist_low_168"] = c / l.rolling(168, min_periods=24).min() - 1
    f["body"] = (c - o) / o
    f["upper_wick"] = (h - np.maximum(o, c)) / c
    f["lower_wick"] = (np.minimum(o, c) - l) / c
    ts = pd.to_datetime(ind.index, unit="s", utc=True)
    f["hour_sin"] = np.sin(2 * np.pi * ts.hour / 24)
    f["hour_cos"] = np.cos(2 * np.pi * ts.hour / 24)
    f["dow"] = ts.dayofweek
    if btc_ind is not None and not btc_ind.empty:
        bl = np.log(btc_ind["close"])
        b = pd.DataFrame({"btc_ret_1": bl.diff(1), "btc_ret_6": bl.diff(6), "btc_ret_24": bl.diff(24),
                          "btc_rsi": btc_ind["rsi"]}).reindex(ind.index)
        for col in b.columns:
            f[col] = b[col].values
        f["rel_strength_24"] = f["ret_24"] - f["btc_ret_24"]
    else:
        for col in ("btc_ret_1", "btc_ret_6", "btc_ret_24", "btc_rsi", "rel_strength_24"):
            f[col] = np.nan
    return f.replace([np.inf, -np.inf], np.nan)[FEATURES]


def build_targets(ind: pd.DataFrame) -> pd.DataFrame:
    lc = np.log(ind["close"])
    return pd.DataFrame({f"fut_{h}": lc.shift(-h) - lc for h in HORIZONS}, index=ind.index)


# ---------------------------------------------------------------- patterns
def detect_patterns(ind: pd.DataFrame, lookback: int = 120) -> list[dict]:
    d = ind.tail(lookback + 3)
    o, h, l, c = d["open"].values, d["high"].values, d["low"].values, d["close"].values
    ema20 = d["ema20"].values
    t = d.index.values
    out = []
    for i in range(3, len(d)):
        body = abs(c[i] - o[i])
        rng = h[i] - l[i]
        if rng <= 0:
            continue
        upper = h[i] - max(o[i], c[i])
        lower = min(o[i], c[i]) - l[i]
        prev_body = abs(c[i - 1] - o[i - 1])
        downtrend = c[i - 1] < ema20[i - 1] if not np.isnan(ema20[i - 1]) else False
        uptrend = c[i - 1] > ema20[i - 1] if not np.isnan(ema20[i - 1]) else False
        name = None
        direction = None
        if c[i - 1] < o[i - 1] and c[i] > o[i] and c[i] >= o[i - 1] and o[i] <= c[i - 1] and body > prev_body:
            name, direction = "ابتلاع شرائي", "bullish"
        elif c[i - 1] > o[i - 1] and c[i] < o[i] and c[i] <= o[i - 1] and o[i] >= c[i - 1] and body > prev_body:
            name, direction = "ابتلاع بيعي", "bearish"
        elif downtrend and lower > 2 * body and upper < body * 0.6 and body / rng > 0.1:
            name, direction = "مطرقة", "bullish"
        elif uptrend and upper > 2 * body and lower < body * 0.6 and body / rng > 0.1:
            name, direction = "شهاب", "bearish"
        elif all(c[i - k] > o[i - k] for k in range(3)) and c[i] > c[i - 1] > c[i - 2] and \
                all(abs(c[i - k] - o[i - k]) / (h[i - k] - l[i - k] + 1e-12) > 0.6 for k in range(3)):
            name, direction = "ثلاث جنود بيض", "bullish"
        elif all(c[i - k] < o[i - k] for k in range(3)) and c[i] < c[i - 1] < c[i - 2] and \
                all(abs(c[i - k] - o[i - k]) / (h[i - k] - l[i - k] + 1e-12) > 0.6 for k in range(3)):
            name, direction = "ثلاث غربان سود", "bearish"
        if name:
            out.append({"time": int(t[i]), "name": name, "direction": direction})
    # EMA crosses
    e50, e200 = ind["ema50"], ind["ema200"]
    cross = np.sign(e50 - e200)
    changes = cross.diff().fillna(0)
    for ts_, ch in changes.tail(lookback * 3)[changes.tail(lookback * 3) != 0].items():
        if np.isnan(ch):
            continue
        if ch > 0:
            out.append({"time": int(ts_), "name": "تقاطع ذهبي (50/200)", "direction": "bullish"})
        elif ch < 0:
            out.append({"time": int(ts_), "name": "تقاطع الموت (50/200)", "direction": "bearish"})
    out.sort(key=lambda x: x["time"])
    return out[-25:]


# ---------------------------------------------------------------- support / resistance
def find_levels(ind: pd.DataFrame, lookback: int = 400, window: int = 5, max_levels: int = 3) -> dict:
    d = ind.tail(lookback)
    if len(d) < window * 3:
        return {"support": [], "resistance": []}
    h_arr = d["high"].values
    l_arr = d["low"].values
    piv_h_list: list[float] = []
    piv_l_list: list[float] = []
    # Strictly causal: confirm pivots only once `window` subsequent bars have closed
    for i in range(window, len(d) - window):
        if h_arr[i] >= h_arr[i - window : i + window + 1].max():
            piv_h_list.append(float(h_arr[i]))
        if l_arr[i] <= l_arr[i - window : i + window + 1].min():
            piv_l_list.append(float(l_arr[i]))
    piv_h = np.array(piv_h_list, dtype=float)
    piv_l = np.array(piv_l_list, dtype=float)
    price = float(d["close"].iloc[-1])
    atr = float(d["atr"].iloc[-1]) if not np.isnan(d["atr"].iloc[-1]) else price * 0.01
    tol = max(atr * 0.6, price * 0.002)
    pts = np.sort(np.concatenate([piv_h, piv_l]))
    clusters: list[list[float]] = []
    for p in pts:
        if clusters and abs(p - np.mean(clusters[-1])) <= tol:
            clusters[-1].append(p)
        else:
            clusters.append([p])
    levels = [(float(np.mean(cl)), len(cl)) for cl in clusters]
    sup = sorted([lv for lv in levels if lv[0] < price - tol * 0.25], key=lambda x: -x[0])
    res = sorted([lv for lv in levels if lv[0] > price + tol * 0.25], key=lambda x: x[0])
    # prefer nearer, stronger levels
    sup = [p for p, _ in sorted(sup[:6], key=lambda x: (-x[1], -x[0]))[:max_levels]]
    res = [p for p, _ in sorted(res[:6], key=lambda x: (-x[1], x[0]))[:max_levels]]
    return {"support": sorted(sup, reverse=True), "resistance": sorted(res)}
