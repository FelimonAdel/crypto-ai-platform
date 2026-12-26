"""Fixed horizon, fixed universe, walk-forward validation. Optional LightGBM challenger."""

import asyncio, argparse, json, hashlib, time
from pathlib import Path
import pandas as pd
import numpy as np
from threadpoolctl import threadpool_limits
from backend.app.binance import BinanceClient, klines_to_df
from backend.app.research import (
    prepare,
    targets,
    split,
    fit,
    forecast,
    metrics,
    benchmark,
    X,
)
from backend.scripts.replay import SYMBOLS

# 2026-12-25 00:00 UTC. 19,200 closed hourly bars per symbol.
END = 1798156800
HOURS = 19200


async def load(cache):
    if END > time.time():
        raise ValueError("future")
    cache.mkdir(parents=True, exist_ok=True)
    client = BinanceClient(3)
    client.base_idx = 1

    async def collect(s):
        pages = []
        for offset in range(0, HOURS, 1000):
            end = END - offset * 3600
            n = min(HOURS - offset, 1000)
            file = cache / f"{s}-{end}-{n}.json"
            if not file.exists():
                raw = await client.get(
                    "/api/v3/klines",
                    dict(symbol=s, interval="1h", limit=n, endTime=end * 1000 - 1),
                )
                if len(raw) != n:
                    raise ValueError(f"{s} incomplete")
                file.write_text(json.dumps([r[:7] for r in raw], separators=(",", ":")))
            pages.append(json.loads(file.read_text()))
        bars = [r for page in reversed(pages) for r in page]
        if len(bars) != HOURS or any(
            r[0] != (END + (i - HOURS) * 3600) * 1000 or r[6] != r[0] + 3599999
            for i, r in enumerate(bars)
        ):
            raise ValueError(f"{s} gap")
        return klines_to_df(bars), hashlib.sha256(
            json.dumps(bars, separators=(",", ":")).encode()
        ).hexdigest()

    try:
        rows = await asyncio.gather(*(collect(s) for s in SYMBOLS))
        return {s: row[0] for s, row in zip(SYMBOLS, rows)}, {
            s: row[1] for s, row in zip(SYMBOLS, rows)
        }
    finally:
        await client.close()


def evaluate(frames, digests):
    from lightgbm import LGBMClassifier
    from sklearn.linear_model import LogisticRegression

    d = targets(prepare(frames, 3600), 24)
    results = []
    history = []
    # Each fold has a disjoint 30-day block of origins. Every label closes before the cutoff.
    for month in range(12):
        start = END - (361 - 30 * month) * 86400
        end = start + 30 * 86400
        train, cal = split(d, start)
        model = fit(d, start)
        test = d[(d.t >= start) & (d.t < end) & (d.end <= END)]
        assert train.end.max() < cal.t.min() and cal.end.max() < test.t.min()
        assert len(test) == 30 * 24 * len(SYMBOLS)
        pred = forecast(test, model)
        challenger = LGBMClassifier(
            n_estimators=55,
            num_leaves=9,
            min_child_samples=160,
            learning_rate=0.04,
            max_depth=4,
            random_state=1,
            deterministic=True,
            force_col_wise=True,
            n_jobs=1,
            verbosity=-1,
        )
        challenger.fit(train[X], train.r > 0)

        def raw(g):
            return challenger.predict_proba(g[X])[:, 1].reshape(-1, 1) * 10 - 5

        recal = LogisticRegression(C=0.1).fit(raw(cal), cal.r > 0)
        pred["challenger"] = recal.predict_proba(raw(test))[:, 1]
        # Challenger is a direction model. Both use the same Ridge return estimate.
        history.append(
            dict(
                start=start,
                end=end,
                trainedThrough=model["trainEnd"],
                basis=metrics(pred),
                lightgbm=metrics(pred.assign(p=pred.challenger)),
            )
        )
        results.append(pred)
    oos = pd.concat(results, ignore_index=True)

    def describe(g):
        daily = g[(g.t % 86400) == 0]
        slices = dict(
            crash=g.r <= -0.05,
            highVolatility=g.volatility_24 > 0.01,
            lowVolume=g.vol_ratio < 0.4,
            bull=g.regime == "bull",
            bear=g.regime == "bear",
            range=g.regime == "range",
        )
        return dict(
            all=metrics(g),
            daily=metrics(daily),
            segments={k: metrics(g[v]) for k, v in slices.items()},
            policies=benchmark(g),
        )

    return dict(
        end=END,
        start=END - HOURS * 3600,
        bars=HOURS,
        sha256=digests,
        folds=history,
        basis=describe(oos),
        lightgbm=describe(oos.assign(p=oos.challenger)),
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--cache", required=True, type=Path)
    args = p.parse_args()
    with threadpool_limits(limits=1):
        print(
            json.dumps(
                evaluate(*asyncio.run(load(args.cache))), indent=2, allow_nan=False
            )
        )
