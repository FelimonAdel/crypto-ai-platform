"""Public-only research worker. The browser alone knows positions and chooses actions."""

import argparse
import asyncio
import json
import re
import sqlite3
import time
from datetime import datetime
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.parse import urlparse

import httpx
import pandas as pd
from defusedxml import ElementTree
from threadpoolctl import threadpool_limits

from .binance import BinanceClient
from .config import DATA_DIR
from .context_spot import public_context
from .intelligence import intelligence
from .research import (
    CADENCE,
    X,
    fit,
    forecast,
    metrics,
    prepare,
    qualifies,
    targets,
    benchmark,
    correlations,
)


def encode(o):
    return json.dumps(o, allow_nan=False, ensure_ascii=False, separators=(",", ":"))


def journal(path):
    path.parent.mkdir(exist_ok=True, parents=True)
    db = sqlite3.connect(path)
    db.execute("PRAGMA trusted_schema=OFF")
    db.execute("PRAGMA recursive_triggers=ON")
    db.executescript("""
    CREATE TABLE IF NOT EXISTS calls (id TEXT PRIMARY KEY, symbol TEXT, cadence TEXT, due INTEGER, issued INTEGER, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS outcomes (id TEXT PRIMARY KEY REFERENCES calls(id), observed INTEGER, actual REAL NOT NULL, floor REAL, ceiling REAL);
    CREATE TABLE IF NOT EXISTS training (id INTEGER PRIMARY KEY, horizon INTEGER, stamp INTEGER, model TEXT, selected INTEGER, audit TEXT);
    CREATE INDEX IF NOT EXISTS calls_due ON calls(symbol,cadence,due);
    """)
    for t in ("calls", "outcomes", "training"):
        for op in ("UPDATE", "DELETE"):
            db.execute(f"""CREATE TRIGGER IF NOT EXISTS protect_{op}_{t} BEFORE {op} ON {t}
             BEGIN SELECT RAISE(ABORT,'append only'); END""")
    return db


def active(db, h):
    return db.execute(
        "SELECT id,model FROM training WHERE horizon=? AND selected=1 ORDER BY id DESC LIMIT 1",
        (h,),
    ).fetchone()


def rollback(db, version):
    h, m = db.execute(
        "SELECT horizon,model FROM training WHERE id=? AND selected=1", (version,)
    ).fetchone()
    db.execute(
        "INSERT INTO training VALUES(NULL,?,?,?,?,?)",
        (h, int(time.time()), m, 1, encode(dict(rollback=version))),
    )
    db.commit()


def resolve(db, frames, interval, now):
    step = CADENCE[interval][0]
    for sym, f in frames.items():
        pending = db.execute(
            """SELECT id,due,payload FROM calls LEFT JOIN outcomes USING(id)
            WHERE symbol=? AND cadence=? AND due<=? AND observed IS NULL""",
            (sym, interval, now),
        ).fetchall()
        for key, due, payload in pending:
            row = json.loads(payload)
            if due - step not in f.index:
                continue
            # Intrabar extremes before issuance cannot count as hits.
            window = f[(f.index >= row["issued"]) & (f.index < due)]
            floor = float(window.low.min()) if len(window) else None
            ceiling = float(window.high.max()) if len(window) else None
            db.execute(
                "INSERT OR IGNORE INTO outcomes VALUES(?,?,?,?,?)",
                (key, now, float(f.loc[due - step, "close"]), floor, ceiling),
            )


def weak_symbols(settled, now):
    """Newest first. One non-overlapping label per horizon, same model version."""
    scores, cutoff = {}, {}
    for payload, actual in settled:
        row = json.loads(payload)
        symbol = row["symbol"]
        if row["due"] > cutoff.get(symbol, now):
            continue
        cutoff[symbol] = row["anchor"]
        scores.setdefault(symbol, []).append((row["p"] - int(actual > row["price"])) ** 2)
    return {symbol for symbol, errors in scores.items()
            if len(errors) >= 30 and sum(errors) / len(errors) > 0.27}


def train(db, frame, interval, h, now):
    step = CADENCE[interval][0]
    horizon = step * h // 60
    d = targets(frame, h)
    # Do not let a second listing of the same coin multiply training observations.
    all_quotes = d
    d = d[d.symbol.str.endswith("USDT")]
    closed = d.dropna(subset=["r"])
    stamps = closed.t.unique()
    boundary = int(stamps[int(len(stamps) * 0.78)])
    test = closed[closed.t >= boundary]
    last = active(db, horizon)
    choice = json.loads(last[1]) if last else None
    if choice and choice["trainEnd"] >= boundary:
        raise ValueError("no unseen validation")
    candidate = fit(d, boundary)
    score = metrics(forecast(test, candidate))
    old = metrics(forecast(test, choice)) if choice else None
    improved = old is None or (
        qualifies(score)
        and score["brier"] + 0.001 < old["brier"]
        and score["ece"] <= old["ece"] + 0.005
    )
    # Never promote on the same labels repeatedly. Re-evaluation may veto the champion.
    previous = db.execute(
        "SELECT audit FROM training WHERE horizon=? AND selected=1 ORDER BY id DESC LIMIT 1",
        (horizon,),
    ).fetchone()
    overlap = bool(
        previous and json.loads(previous[0]).get("validationEnd", 0) >= boundary
    )
    if overlap:
        improved = False
    audit = {
        "validationStart": boundary,
        "validationEnd": int(test.end.max()),
        "candidate": score,
        "old": old,
        "weight": candidate["weight"],
        "rows": candidate["rows"],
        "components": candidate["scores"],
        "reason": "initial research"
        if not old
        else "improved"
        if improved
        else "overlapping holdout"
        if overlap
        else "retained",
    }
    rec = db.execute(
        "INSERT INTO training VALUES(NULL,?,?,?,?,?)",
        (
            horizon,
            now,
            encode(candidate) if improved else None,
            int(improved),
            encode(audit),
        ),
    )
    if improved:
        choice = candidate
        version = rec.lastrowid
    else:
        version = last[0]
    checked = forecast(test, choice)
    stat = metrics(checked)
    bench = benchmark(checked) if horizon == 1440 else {}
    # Settled forward outcomes can only veto an otherwise eligible model.
    settled = db.execute(
        """SELECT payload,actual FROM calls JOIN outcomes USING(id)
        WHERE cadence=? AND json_extract(payload,'$.horizon')=? AND json_extract(payload,'$.version')=?
        ORDER BY due DESC LIMIT 1000""",
        (interval, horizon, version),
    ).fetchall()
    # Fixed UTC boundaries avoid overweighting many overlapping hourly labels.
    spaced = db.execute(
        """SELECT payload,actual FROM calls JOIN outcomes USING(id)
        WHERE cadence=? AND due<=? AND due % ?=0
        AND json_extract(payload,'$.horizon')=? AND json_extract(payload,'$.version')=?
        ORDER BY due DESC LIMIT 5000""",
        (interval, now, horizon * 60, horizon, version),
    ).fetchall()
    weak = weak_symbols(spaced, now)
    online = None
    if len(settled) >= 100:
        live = pd.DataFrame([dict(json.loads(p), actual=a) for p, a in settled])
        live["r"] = live.actual / live.price - 1
        online = metrics(live)
    drift = bool(online and (online["brier"] > 0.26 or online["ece"] > 0.10))
    signal_ok = qualifies(stat) and not drift
    if horizon == 1440:
        signal_ok = bool(
            signal_ok
            and bench
            and bench["model"]["trades"] >= 5
            and bench["doubleCost"]["net"] > 0
        )
    quote_validation = {}
    for quote in ("USDC", "EUR"):
        holdout = all_quotes[(all_quotes.t >= boundary) & all_quotes.symbol.str.endswith(quote)].dropna(subset=["r"])
        if not holdout.empty:
            quote_validation[quote] = metrics(forecast(holdout, choice))
    latest = all_quotes[all_quotes.t == frame.t.max()]
    if latest.empty:
        raise ValueError("missing recent data")
    preds = forecast(latest, choice)
    issued = max(now, int(time.time()))
    for _, r in preds.iterrows():
        anchor = int(r.t)
        due = anchor + step * h
        key = f"{r.symbol}-{horizon}-{anchor}"
        if issued >= due or issued < anchor or issued - anchor >= step:
            continue
        regional_ok = r.symbol.endswith("USDT") or any(
            r.symbol.endswith(quote) and qualifies(score) for quote, score in quote_validation.items()
        )
        row = dict(
            id=key,
            symbol=r.symbol,
            anchor=anchor,
            issued=issued,
            due=due,
            horizon=horizon,
            price=float(r.price),
            version=version,
            p=float(r.p),
            estimate=float(r.estimate),
            lo=float(r.lo),
            hi=float(r.hi),
            regime=r.regime,
            drift=int(r.drift or r.symbol in weak),
            qualified=bool(regional_ok and signal_ok and not r.drift and r.symbol not in weak),
            features={k: float(r[k]) for k in X},
        )
        # Same candle may be scanned twice. Never replace the first prediction.
        db.execute(
            "INSERT OR IGNORE INTO calls VALUES(?,?,?,?,?,?)",
            (key, r.symbol, interval, due, issued, encode(row)),
        )
    return dict(
        horizon=horizon,
        version=version,
        accepted=improved,
        qualified=signal_ok,
        quoteValidation=quote_validation,
        online=online,
        drift=drift,
        weight=choice["weight"],
        validation=stat,
        benchmark=bench,
        **{"comparison": audit},
    )


def report(db, now):
    df = pd.read_sql_query(
        """SELECT payload,actual,observed FROM calls LEFT JOIN outcomes USING(id)
                          WHERE actual IS NOT NULL ORDER BY due DESC""",
        db,
    )
    count = db.execute("SELECT count(*) FROM calls").fetchone()[0]
    late = db.execute(
        "SELECT count(*) FROM calls LEFT JOIN outcomes USING(id) WHERE observed IS NULL AND due<=?",
        (now,),
    ).fetchone()[0]
    out = dict(
        total=count,
        pending=count - len(df),
        overdue=late,
        stats={"n": 0},
        windows={},
        recent=[],
        groups={},
    )
    if len(df):
        df = pd.DataFrame(
            [
                dict(json.loads(r.payload), actual=r.actual, observed=r.observed)
                for r in df.itertuples()
            ]
        )
        df["r"] = df.actual / df.price - 1
        out["stats"] = metrics(df)
        out["windows"] = {
            str(n): metrics(df[df.due >= now - n * 86400]) for n in (1, 7, 30)
        }
        out["groups"] = {
            k: {str(i): metrics(g) for i, g in df.groupby(k)}
            for k in ("horizon", "regime", "symbol", "version")
        }
        for r in df.iloc[:60].itertuples():
            out["recent"].append(
                dict(
                    symbol=r.symbol,
                    due=r.due,
                    horizon=r.horizon,
                    price=r.price,
                    predicted=r.price * (1 + r.estimate),
                    actual=r.actual,
                    up=r.p >= 0.5,
                    correct=bool((r.p >= 0.5) == (r.r > 0)),
                    diagnosis="outside_band"
                    if r.r < r.lo or r.r > r.hi
                    else "drift"
                    if r.drift
                    else "unknown",
                )
            )
    out["training"] = [
        dict(id=v, horizon=h, stamp=t, selected=bool(s), **json.loads(a))
        for v, h, t, s, a in db.execute(
            "SELECT id,horizon,stamp,selected,audit FROM training ORDER BY id DESC LIMIT 60"
        )
    ]
    return out


async def context(now):
    sources = {}
    items = []
    seen = set()
    async with httpx.AsyncClient(timeout=22) as client:

        async def collect(key, url, kind):
            try:
                res = await client.get(url)
                res.raise_for_status()
                if kind == "mood":
                    data = res.json()["data"][0]
                    ts = int(data["timestamp"])
                    v = int(data["value"])
                    if not (0 <= v <= 100 and 0 <= now - ts < 129600):
                        raise ValueError("expired")
                elif kind == "supply":
                    data = res.json()
                    ts = int(data[-1]["date"])
                    if not 0 <= now - ts < 172800:
                        raise ValueError("expired")
                    v = round(
                        (
                            data[-1]["totalCirculatingUSD"]["peggedUSD"]
                            / data[-8]["totalCirculatingUSD"]["peggedUSD"]
                            - 1
                        )
                        * 100,
                        4,
                    )
                else:
                    stamps = []
                    for e in ElementTree.fromstring(res.content).findall(".//item")[
                        :24
                    ]:
                        title = (e.findtext("title") or "").strip()
                        link = (e.findtext("link") or "").strip()
                        date = e.findtext("pubDate") or e.findtext(
                            "{http://purl.org/dc/elements/1.1/}date"
                        )
                        if (
                            not date
                            or not title
                            or urlparse(link).scheme != "https"
                            or urlparse(link).hostname != urlparse(url).hostname
                        ):
                            continue
                        try:
                            ts = int(parsedate_to_datetime(date).timestamp())
                        except ValueError:
                            ts = int(datetime.fromisoformat(date).timestamp())
                        if ts > now:
                            continue
                        stamps.append(ts)
                        fingerprint = re.sub(r"\W", "", title.lower())
                        if fingerprint in seen or now - ts > 7 * 86400:
                            continue
                        seen.add(fingerprint)
                        risk = bool(
                            re.search(
                                r"\b(hack|exploit|delist|breach|halts?|emergency|FOMC statement|bankruptcy)\b",
                                title,
                                re.I,
                            )
                        )
                        # Only primary Fed titles, links and tags for other publishers.
                        items.append(
                            dict(
                                title=title if kind == "official" else None,
                                link=link,
                                source=key,
                                time=ts,
                                risk=risk,
                            )
                        )
                    ts = max(stamps)
                    v = len(stamps)
                sources[key] = dict(time=ts, value=v, kind=kind)
            except Exception as e:
                sources[key] = dict(error=type(e).__name__, kind=kind)

        await asyncio.gather(
            collect(
                "Alternative.me", "https://api.alternative.me/fng/?limit=1", "mood"
            ),
            collect(
                "DefiLlama",
                "https://stablecoins.llama.fi/stablecoincharts/all",
                "supply",
            ),
            collect(
                "Federal Reserve",
                "https://www.federalreserve.gov/feeds/press_monetary.xml",
                "official",
            ),
            collect("Cointelegraph", "https://cointelegraph.com/rss", "unverified"),
        )
    return sources, sorted(items, key=lambda i: -i["time"])[:24]


async def cycle(db, limit=None):
    now = int(time.time())
    c = BinanceClient(4)
    c.base_idx = 1
    checks = []
    errors = []
    extra = asyncio.create_task(context(now))
    additional = asyncio.create_task(public_context(db, now))
    signals = asyncio.create_task(intelligence(db, now))
    universe = []
    dependencies = {}
    btc_price = None
    btc_change_24h = None
    try:
        symbols, tickers = await asyncio.gather(c.spot_symbols({"USDT","USDC","EUR"}), c.tickers_24h())
        for r in tickers:
            if r.get("symbol") == "BTCUSDT":
                try:
                    btc_price = float(r.get("lastPrice") or 0) or None
                    btc_change_24h = float(r.get("priceChangePercent"))
                except (TypeError, ValueError):
                    pass
                break
        liquid = sorted(
            (
                r
                for r in tickers
                if r["symbol"] in symbols
                and float(r["quoteVolume"]) >= (5e6 if r["symbol"].endswith("USDT") else 1e6)
                and abs(now - int(r["closeTime"]) / 1000) < 100
            ),
            key=lambda r: -float(r["quoteVolume"]),
        )
        universe = list(dict.fromkeys(["BTCUSDT"] + [r["symbol"] for r in liquid]))[
            :limit
        ]
        if len(universe) < 3:
            raise ValueError("insufficient liquid data")
        for interval, (step, hs) in CADENCE.items():
            anchor = now // step * step
            # Include instruments that have dropped out of the volume ranking for settlement.
            extra_syms = [
                r[0]
                for r in db.execute(
                    "SELECT DISTINCT symbol FROM calls LEFT JOIN outcomes USING(id) WHERE observed IS NULL AND cadence=? AND due<=?",
                    (interval, now),
                )
            ]
            wanted = list(dict.fromkeys(universe + extra_syms))
            rows = await asyncio.gather(
                *(c.klines(s, interval, 1000, anchor * 1000 - 1) for s in wanted),
                return_exceptions=True,
            )
            frames = {}
            for s, f in zip(wanted, rows):
                if (
                    isinstance(f, Exception)
                    or f.empty
                    or f.index[-1] != anchor - step
                    or not f.index.is_unique
                    or not (f.close > 0).all()
                ):
                    errors.append(f"{s} {interval} unavailable")
                else:
                    frames[s] = f
            resolve(db, frames, interval, now)
            if "BTCUSDT" not in frames:
                continue
            sample = {s: f for s, f in frames.items() if s in universe}
            if interval == "1h":
                dependencies = {
                    "anchor": anchor,
                    "hourly": correlations(sample, anchor),
                }
            frame = prepare(sample, step)
            if frame.symbol.nunique() < 3:
                errors.append(f"{interval}: not enough usable histories")
                continue
            for h in hs:
                try:
                    with db, threadpool_limits(limits=1):
                        checks.append(train(db, frame, interval, h, now))
                except (ValueError, IndexError) as e:
                    errors.append(f"{interval} × {h}: {e}")
    except (RuntimeError, ValueError, KeyError) as e:
        errors.append(str(e)[:160])
    finally:
        await c.close()
    sources, items = await extra
    ancillary, transfers = await additional
    sources.update(ancillary)
    states, insights = await signals
    sources.update(states)
    now = int(time.time())
    db.commit()
    rows = [
        json.loads(r[0])
        for r in db.execute(
            "SELECT payload FROM calls WHERE due>? ORDER BY issued DESC", (now,)
        )
    ]
    latest = {}
    for r in rows:
        current = next((m for m in checks if m["horizon"] == r["horizon"]), None)
        r["qualified"] = bool(
            r["qualified"]
            and current
            and current["qualified"]
            and current["version"] == r["version"]
        )
        if not r["symbol"].endswith("USDT"):
            r["qualified"] = bool(r["qualified"] and current and any(
                r["symbol"].endswith(q) and qualifies(stat) for q, stat in current["quoteValidation"].items()
            ))
        latest.setdefault((r["symbol"], r["horizon"]), r)
    return dict(
        schema=1,
        insights=insights,
        correlations=dependencies,
        generated=now,
        universe=universe,
        issues=errors,
        sources=sources,
        news=items,
        transfers=transfers,
        models=checks,
        forecasts=list(latest.values()),
        memory=report(db, now),
        btc={"price": btc_price, "change_24h": btc_change_24h},
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument(
        "--out", type=Path, default=Path("frontend/public/data/intelligence.json")
    )
    p.add_argument("--db", type=Path, default=DATA_DIR / "journal.sqlite")
    p.add_argument("--rollback", type=int)
    p.add_argument("--notify", action="store_true")
    p.add_argument(
        "--telegram-state", type=Path, default=DATA_DIR / "telegram_state.json"
    )
    args = p.parse_args()
    db = journal(args.db)
    if args.rollback:
        rollback(db, args.rollback)
    else:
        snapshot = asyncio.run(cycle(db))
        if args.notify:
            from .notifier import dispatch_station_telegram

            btc_info = snapshot.get("btc") or {}
            snapshot["telegram"] = asyncio.run(
                dispatch_station_telegram(
                    snapshot,
                    state_path=args.telegram_state,
                    btc_price=btc_info.get("price"),
                    btc_change_24h=btc_info.get("change_24h"),
                )
            )
        args.out.parent.mkdir(exist_ok=True, parents=True)
        tmp = args.out.with_suffix(".tmp")
        tmp.write_text(encode(snapshot), encoding="utf-8")
        tmp.replace(args.out)
        print(
            len(snapshot["forecasts"]),
            "active research observations",
            snapshot["issues"],
            "telegram=",
            snapshot.get("telegram"),
        )
    db.close()
