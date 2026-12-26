"""Low-frequency context feeds. Neither macro releases nor large transfers imply trades."""

import asyncio
import csv
import io
import re
from datetime import datetime, timezone
from defusedxml import ElementTree
import httpx

# Historical disclosure only. No assertion about current custody or other addresses.
DISCLOSED = (
    "34xp4vRoCGJym3xR7yCVPFHoCNxv4Twseo",
    "3LYJfcfHPXYJreMsASk2jkn69LWEYKzexb",
    "3M219KR5vEneNb47ewrPfWyb5jQ2DjxRP6",
    "bc1qm34lsc65zpw79lxes69zkqmk6ee3ewf0j77s3h",
)
MACRO = {
    "BLS CPI-U": (
        "https://api.bls.gov/publicAPI/v2/timeseries/data/CUUR0000SA0",
        "YoY %",
    ),
    "ECB": (
        "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml",
        "USD / EUR",
    ),
    "FRED DFF": (
        "https://fred.stlouisfed.org/graph/fredgraph.csv?id=DFF",
        "Fed funds %",
    ),
}


def day(s):
    return int(
        datetime.strptime(s, "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp()
    )


def macro(key, response, now):
    if key == "BLS CPI-U":
        series = response.json()["Results"]["series"][0]
        if series["seriesID"] != "CUUR0000SA0":
            raise ValueError("series")
        x = {
            (int(r["year"]), r["period"][1:]): float(r["value"])
            for r in series["data"]
            if re.fullmatch(r"M(0[1-9]|1[012])", r["period"]) and r["value"] != "-"
        }
        yr, month = max(x)
        ts = day(f"{yr}-{month}-01")
        value = round((x[yr, month] / x[yr - 1, month] - 1) * 100, 3)
        if not -100 < value < 200:
            raise ValueError("CPI")
    elif key == "ECB":
        items = list(ElementTree.fromstring(response.content).iter())
        ts = day(next(x.attrib["time"] for x in items if "time" in x.attrib))
        value = float(
            next(x.attrib["rate"] for x in items if x.attrib.get("currency") == "USD")
        )
        if not 0 < value < 10:
            raise ValueError("FX")
    else:
        rows = csv.DictReader(io.StringIO(response.text))
        row = max(
            (r for r in rows if r["DFF"] not in (".", "")),
            key=lambda r: r["observation_date"],
        )
        ts = day(row["observation_date"])
        value = float(row["DFF"])
        if not -20 < value < 100:
            raise ValueError("rate")
    if not 0 <= now - ts < 86400 * (90 if key == "BLS CPI-U" else 10):
        raise ValueError("expired")
    return dict(time=ts, checked=now, value=value, kind=MACRO[key][1])


def movement(tx, now):
    status = tx["status"]
    if not status["confirmed"] or not re.fullmatch("[0-9a-f]{64}", tx["txid"]):
        return None
    if not 0 <= now - status["block_time"] < 31 * 86400:
        return None

    def total(outputs):
        amount = 0
        for o in outputs:
            if not isinstance(o["value"], int) or o["value"] < 0:
                raise ValueError("amount")
            if o.get("scriptpubkey_address") in DISCLOSED:
                amount += o["value"]
        return amount

    debit = total(i["prevout"] for i in tx["vin"] if not i.get("is_coinbase"))
    credit = total(tx["vout"])
    change = credit - debit
    # Net change on the disclosed address set, including change outputs and fees.
    if not 100 * 10**8 <= abs(change) <= 21_000_000 * 10**8:
        return None
    return dict(
        id=tx["txid"],
        time=status["block_time"],
        btc=change / 10**8,
        height=int(status["block_height"]),
    )


async def public_context(db, now):
    db.execute(
        "CREATE TABLE IF NOT EXISTS macro_cache(name TEXT PRIMARY KEY, stamp INTEGER, payload TEXT)"
    )
    import json

    sources = {}
    events = {}
    async with httpx.AsyncClient(timeout=12) as client:

        async def series(k):
            row = db.execute(
                "SELECT stamp,payload FROM macro_cache WHERE name=?", (k,)
            ).fetchone()
            if row and 0 <= now - row[0] < 21600:
                sources[k] = json.loads(row[1])
                return
            try:
                req = await client.get(MACRO[k][0])
                req.raise_for_status()
                result = macro(k, req, now)
            except Exception as exc:
                result = dict(kind=MACRO[k][1], error=type(exc).__name__, checked=now)
            sources[k] = result
            db.execute(
                "INSERT OR REPLACE INTO macro_cache VALUES(?,?,?)",
                (k, now, json.dumps(result)),
            )

        async def chain():
            complete = 0
            for a in DISCLOSED:
                try:
                    r = await client.get(
                        "https://blockstream.info/api/address/" + a + "/txs/chain"
                    )
                    if r.status_code == 429:
                        break
                    r.raise_for_status()
                    txs = r.json()
                    if not isinstance(txs, list) or len(txs) > 25:
                        raise ValueError("response")
                    for tx in txs:
                        item = movement(tx, now)
                        if item:
                            events[item["id"]] = item
                    complete += 1
                except Exception:
                    continue
            sources["Blockstream"] = dict(
                kind="BTC addresses / 4", time=now, value=complete
            )
            if complete < 4:
                sources["Blockstream"]["error"] = (
                    "partial" if complete else "unavailable"
                )

        await asyncio.gather(chain(), *(series(k) for k in MACRO))
    return sources, sorted(events.values(), key=lambda x: -x["time"])[:20]
