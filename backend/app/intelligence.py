"""Low-frequency public metadata and curated research. No HTML or arbitrary URLs reach the app."""
import asyncio
from pathlib import Path
import json
import re
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from urllib.parse import urlparse
from zoneinfo import ZoneInfo
from defusedxml import ElementTree
import httpx
from .context_spot import day

# Only tagged bibliographic links and short original summaries are published.
SOURCES = {
    "Glassnode Research": ("https://research.glassnode.com/rss/", "research", 14400),
    "Ethereum Foundation": ("https://blog.ethereum.org/en/feed.xml", "project", 14400),
    "ECB press": ("https://www.ecb.europa.eu/rss/press.html", "macro", 3600),
    "BLS calendar": ("https://www.bls.gov/schedule/news_release/bls.ics", "calendar", 14400),
    "BLS CPI": ("https://www.bls.gov/schedule/news_release/cpi.htm", "calendar", 21600),
    "BLS jobs": ("https://www.bls.gov/schedule/news_release/empsit.htm", "calendar", 21600),
    "FOMC calendar": ("https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm", "calendar", 21600),
    "Frankfurter": ("https://api.frankfurter.dev/v2/rate/EUR/EGP", "EGP / EUR", 21600),
    "DefiLlama chains": ("https://api.llama.fi/v2/chains", "TVL", 14400),
}
COUNCIL = [
    dict(author="Glassnode", firm="Glassnode", topic="BTC", published="2026-12-22",
         period="Holiday period 2026", stance="range", end="2027-01-02",
         link="https://research.glassnode.com/the-week-onchain-week-51-2026/",
         ar="بيتكوين بيتحرك في نطاق ٤١ لـ٥١ ألف دولار. ضعف التداول في الإجازات ممكن يخلّيه يستمر، والاختراق محتاج تأكيد.",
         en="Holiday volume may keep BTC inside $41k–51k. A breakout needs confirmation."),
    dict(author="James Butterfill", firm="CoinShares", topic="BTC", published="2026-12-18",
         period="No fixed horizon", stance="positive", end="2027-01-01",
         link="https://coinshares.com/uk/insights/research-data/market-update-18-12-2026/",
         ar="شايف مبررات أقوى للتجميع التدريجي، مع استمرار ضغط السيولة وخروج أموال من الصناديق. مفيش موعد لسعر مستهدف.",
         en="Makes a case for gradual accumulation amid liquidity pressure and fund outflows. No target date."),
    dict(author="Matt Hougan", firm="Bitwise", topic="Market", published="2026-12-22",
         period="2027", stance="conditional", end="2028-01-01",
         link="https://experts.bitwiseinvestments.com/cio-memos/the-outlook-for-2027",
         ar="شايف فرصة للتعافي في ٢٠٢٧ مرتبطة بنمو استخدام الأصول المرمّزة والمدفوعات وتطوير الشبكات. ده رأي سنوي.",
         en="His 2027 case for recovery depends on adoption of tokenized assets, payments and network upgrades."),
]
# 'end' is the editorial display cutoff, never a forecast settlement date.
NY = ZoneInfo("America/New_York")


def releases(body, now):
    for block in body.replace("\r", "").split("BEGIN:VEVENT")[1:]:
        stamp = re.search(r"^DTSTART;TZID=(?:US-Eastern|America/New_York):(\d{8}T\d{6})$", block, re.M)
        title = re.search(r"^SUMMARY:(.+)$", block, re.M)
        if not (stamp and title) or "STATUS:CANCELLED" in block:
            continue
        name = title[1].strip()
        if not re.match(r"^(Consumer Price Index|Employment Situation|Producer Price Index|Job Openings and Labor Turnover)", name):
            continue
        ts = int(datetime.strptime(stamp[1], "%Y%m%dT%H%M%S").replace(tzinfo=NY).timestamp())
        if -3600 <= ts - now <= 90 * 86400:
            yield dict(name=name[:100], start=ts, end=ts+3600, dateOnly=False)


def schedule(body, now, name):
    for date, clock in re.findall(r"<td>([A-Za-z.]+ \d+, \d{4})</td>\s*<td>(\d+:\d+ [AP]M)</td>", body):
        try:
            when = datetime.strptime(date[:3] + date[date.index(" "):] + " " + clock, "%b %d, %Y %I:%M %p")
        except ValueError:
            continue
        ts = int(when.replace(tzinfo=NY).timestamp())
        if -3600 <= ts-now <= 100*86400:
            yield dict(name=name, start=ts, end=ts+3600, dateOnly=False)


def meetings(body, now):
    chunks = re.split(r"(\d{4}) FOMC Meetings", body)
    for year, panel in zip(chunks[1::2], chunks[2::2]):
        for month, dates in re.findall(
            r'fomc-meeting__month[^>]*><strong>([A-Za-z/]+)</strong>.*?fomc-meeting__date[^>]*>([\d-]+)',
            panel.split('class="panel-heading"')[0], re.S):
            parts = month.split("/")
            def local(m, d):
                return datetime.strptime(year+" "+m+" "+d, "%Y %B %d").replace(tzinfo=NY)
            try:
                first = local(parts[0], dates.split("-")[0])
                after = local(parts[-1], dates.split("-")[-1]) + timedelta(days=1)
            except ValueError:
                continue
            if after > first and after.timestamp() > now and first.timestamp() < now + 180 * 86400:
                yield dict(name="FOMC", start=int(first.timestamp()), end=int(after.timestamp()), dateOnly=True)


def parse(key, response, now):
    url, kind, _ = SOURCES[key]
    if key in {"BLS jobs","BLS CPI"}:
        return list(schedule(response.text, now, "Employment Situation" if key == "BLS jobs" else "Consumer Price Index"))
    if kind == "calendar":
        return list((meetings if key == "FOMC calendar" else releases)(response.text, now))
    if kind == "EGP / EUR":
        d = response.json()
        ts = day(d["date"])
        if (d["base"], d["quote"]) != ("EUR", "EGP") or not 0 < float(d["rate"]) < 1e5 or not 0 <= now-ts < 5*86400:
            raise ValueError("FX")
        return {"value":float(d["rate"]), "time":ts}
    if kind == "TVL":
        # Explicit chain mapping avoids ticker collisions.
        names = {"Ethereum":"ETH","Solana":"SOL","Bitcoin":"BTC","BSC":"BNB","Avalanche":"AVAX","Sui":"SUI","Tron":"TRX"}
        return {names[x["name"]]:round(x["tvl"]) for x in response.json()
                if x.get("name") in names and 0 < x.get("tvl", 0) < 1e15}
    rows = []
    for item in ElementTree.fromstring(response.content).findall(".//item")[:16]:
        title = (item.findtext("title") or "").strip()
        link = (item.findtext("link") or "").strip().split("?")[0]
        u = urlparse(link)
        if not title or u.scheme != "https" or u.netloc != urlparse(url).netloc or len(link) > 400:
            continue
        try:
            ts = int(parsedate_to_datetime(item.findtext("pubDate")).timestamp())
        except (ValueError,TypeError):
            continue
        if not 0 <= now-ts < 60 * 86400:
            continue
        topic = "ETH" if kind == "project" else "BTC" if re.search(r"\b(btc|bitcoin)\b",title,re.I) else "Market"
        flag = "risk" if re.search(r"\b(breach|outage|halt|exploit|delisting)\b",title,re.I) else (
            "update" if re.search(r"\b(upgrade|release|launch|mainnet)\b",title,re.I) else "context")
        rows.append(dict(source=key, link=link, time=ts, topic=topic, flag=flag, kind=kind,
                         fingerprint=re.sub(r"\W", "", title.lower())[:150]))
    return rows


def backup_events(db, key, now):
    """For display and vetoes only. Never change failed fetch status or freshness."""
    if key not in {"BLS CPI", "BLS jobs"}:
        return []
    try:
        stamp, rows = json.loads(Path(__file__).with_name("bls_reference.json").read_text())[key]
        cached = db.execute("SELECT stamp,payload FROM macro_cache WHERE name=?", (key,)).fetchone()
        if cached and stamp < cached[0] <= now:
            stamp, rows = cached[0], json.loads(cached[1])
        if not 0 <= now - stamp < 100 * 86400:
            return []
        return [dict(row, referenceAt=stamp) for row in rows if row["end"] > now]
    except (OSError, ValueError, TypeError, KeyError):
        return []


async def intelligence(db, now):
    db.execute("CREATE TABLE IF NOT EXISTS macro_cache(name TEXT PRIMARY KEY, stamp INTEGER, payload TEXT)")
    states, records = {}, {}
    async with httpx.AsyncClient(timeout=15, follow_redirects=False) as client:
        async def collect(key, url, kind, interval):
            cached = db.execute("SELECT stamp,payload FROM macro_cache WHERE name=?", (key,)).fetchone()
            checked, value = now, None
            try:
                if cached and 0 <= now-cached[0] < interval:
                    checked, value = cached[0], json.loads(cached[1])
                else:
                    res = await client.get(url)
                    res.raise_for_status()
                    if len(res.content) > 5_000_000:
                        raise ValueError("body")
                    value = parse(key, res, now)
                    if not value:
                        states[key]=dict(kind=kind,checked=now,url=url,cadence=interval,error="no-current-data")
                        return
                    db.execute("INSERT OR REPLACE INTO macro_cache VALUES(?,?,?)",
                               (key, now, json.dumps(value, allow_nan=False)))
                meta = dict(kind=kind, checked=checked, url=url, cadence=interval)
                if key == "Frankfurter":
                    meta.update(value)
                else:
                    meta.update(value=len(value), time=max((x["time"] for x in value), default=checked)
                                if kind in {"macro","project","research"} else checked)
                states[key] = meta
                records[key] = value
            except Exception as e:
                states[key] = dict(kind=kind, checked=now, url=url, cadence=interval, error=type(e).__name__)
        await asyncio.gather(*(collect(k,*v) for k,v in SOURCES.items()))
    stories, calendar, seen = [], [], set()
    for key, (url, kind, _) in SOURCES.items():
        if kind == "calendar":
            rows = records.get(key) or backup_events(db, key, now)
            calendar.extend(dict(x, link=url, source=key) for x in rows if x["end"] > now)
        if kind in ("research","project","macro"):
            for row in records.get(key,[]):
                fp = row.pop("fingerprint")
                if fp and fp not in seen and row["link"] not in seen:
                    seen.update([fp, row["link"]])
                    stories.append(row)
    return states, dict(
        calendar=sorted({(x["start"], x["name"]):x for x in calendar}.values(), key=lambda x:x["start"]),
        reports=sorted(stories, key=lambda x:-x["time"])[:20],
        chains=records.get("DefiLlama chains", {}),
        council=[dict(c, archived=day(c["end"]) <= now) for c in COUNCIL if day(c["published"]) <= now],
    )

