"""Reproduce the fixed, non-random research window from public Spot candles."""

import argparse, json, pathlib, hashlib, time
import httpx
from backend.app.binance import klines_to_df
from backend.app.research import (
    CADENCE,
    prepare,
    targets,
    folds,
    metrics,
    benchmark,
    COST,
)

SYMBOLS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "ADAUSDT"]


def run(folder, cut):
    out = {"asOf": cut, "symbols": SYMBOLS, "assumedRoundTrip": COST, "windows": {}}
    for interval, (step, hs) in CADENCE.items():
        frames = {}
        digest = hashlib.sha256()
        for symbol in SYMBOLS:
            path = f"klines?symbol={symbol}&interval={interval}&limit=1000"
            if folder:
                raw = json.loads((pathlib.Path(folder) / path).read_bytes())
            else:
                resp = httpx.get(
                    "https://data-api.binance.vision/api/v3/"
                    + path
                    + f"&endTime={cut * 1000}",
                    timeout=40,
                )
                resp.raise_for_status()
                raw = resp.json()
            rows = [r[:7] for r in raw if r[6] < cut * 1000][-995:]
            digest.update(json.dumps(rows, separators=(",", ":")).encode())
            frames[symbol] = klines_to_df(rows)
        f = prepare(frames, step)
        for h in hs:
            test = folds(targets(f, h))
            key = str(h * step // 60)
            out["windows"][key] = dict(
                metrics(test),
                digest=digest.hexdigest(),
                folds=[
                    dict(
                        metrics(g),
                        trainThrough=int(t),
                        start=int(g.t.min()),
                        end=int(g.end.max()),
                    )
                    for t, g in test.groupby("trainedThrough")
                ],
            )
            if key == "1440":
                out["benchmark"] = benchmark(test)
                out["segments"] = {k: metrics(g) for k, g in test.groupby("regime")}
                out["segments"].update(
                    crash=metrics(test[test.r < -0.05]),
                    highVolatility=metrics(test[test.volatility_24 > 0.01]),
                    lowRelativeVolume=metrics(test[test.vol_ratio < 0.4]),
                )
    return out


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--folder")
    p.add_argument("--as-of", type=int, default=1798276800)
    args = p.parse_args()
    if args.as_of > time.time():
        raise ValueError("future cutoff")
    print(json.dumps(run(args.folder, args.as_of), allow_nan=False, indent=2))
