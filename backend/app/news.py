"""Live crypto news & sentiment fetcher (CoinTelegraph public RSS, zero API key needed)."""
from __future__ import annotations

import logging
import re
import time
import xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime

import httpx

log = logging.getLogger("news")

RSS_URLS = [
    ("Cointelegraph", "https://cointelegraph.com/rss", "news"),
    ("Cointelegraph BTC", "https://cointelegraph.com/rss/tag/bitcoin", "news"),
    ("Cointelegraph ETH", "https://cointelegraph.com/rss/tag/ethereum", "news"),
    ("Cointelegraph Alt", "https://cointelegraph.com/rss/tag/altcoin", "news"),
    ("Decrypt", "https://decrypt.co/feed", "news"),
    ("CryptoSlate", "https://cryptoslate.com/feed/", "news"),
    ("BeInCrypto", "https://beincrypto.com/feed/", "analyst"),
    ("NewsBTC", "https://newsbtc.com/feed/", "analyst"),
    ("Bitcoinist", "https://bitcoinist.com/feed/", "analyst"),
    ("AMBCrypto", "https://ambcrypto.com/feed/", "analyst"),
]

URGENT_KW = {"breaking", "urgent", "just in", "sec ", "etf", "fed ", "fomc", "cpi", "inflation", "hack", "exploit"}

BULLISH_KW = {
    "surge", "surges", "rally", "rallies", "bull", "bullish", "breakout", "soar", "soars",
    "gain", "gains", "pump", "adoption", "approve", "approved", "approval", "etf inflow",
    "inflow", "inflows", "record high", "ath", "all-time high", "upgrade", "partnership",
    "accumulate", "accumulation", "buy", "buying", "recovery", "rebound", "rebounds",
    "jump", "jumps", "institutional", "launch", "milestone", "growth", "win", "wins",
}
BEARISH_KW = {
    "crash", "crashes", "plunge", "plunges", "bear", "bearish", "dump", "dumps", "hack",
    "hacked", "exploit", "scam", "fraud", "lawsuit", "sec sues", "ban", "banned", "outflow",
    "outflows", "selloff", "sell-off", "liquidation", "liquidations", "drop", "drops",
    "fall", "falls", "fear", "panic", "collapse", "bankrupt", "bankruptcy", "delist",
    "warning", "risk", "recession", "tariff", "inflation", "delay", "reject", "rejected",
}

COIN_ALIASES = {
    "BTC": ["bitcoin", "btc"],
    "ETH": ["ethereum", "ether", "eth"],
    "SOL": ["solana", "sol"],
    "BNB": ["binance", "bnb"],
    "XRP": ["ripple", "xrp"],
    "ADA": ["cardano", "ada"],
    "DOGE": ["dogecoin", "doge"],
    "AVAX": ["avalanche", "avax"],
    "LINK": ["chainlink", "link"],
    "DOT": ["polkadot", "dot"],
    "MATIC": ["polygon", "matic", "pol"],
    "TRX": ["tron", "trx"],
    "TON": ["toncoin", "ton"],
    "SUI": ["sui"],
    "NEAR": ["near protocol", "near"],
    "ARB": ["arbitrum", "arb"],
    "OP": ["optimism"],
    "PEPE": ["pepe"],
    "SHIB": ["shiba", "shib"],
    "LTC": ["litecoin", "ltc"],
    "BCH": ["bitcoin cash", "bch"],
}


def _score_text(text: str) -> tuple[float, str]:
    low = text.lower()
    pos = sum(1 for kw in BULLISH_KW if kw in low)
    neg = sum(1 for kw in BEARISH_KW if kw in low)
    raw = (pos - neg) * 28.0
    score = max(-100.0, min(100.0, raw))
    if score > 10:
        sent = "bullish"
    elif score < -10:
        sent = "bearish"
    else:
        sent = "neutral"
    return score, sent


def _strip_html(s: str) -> str:
    return re.sub(r"<[^>]+>", " ", s or "").strip()


class NewsIntel:
    def __init__(self):
        self._cache: tuple[float, list[dict]] | None = None

    async def fetch_headlines(self, limit: int = 24) -> list[dict]:
        now = time.time()
        if self._cache and now - self._cache[0] < 600:
            return self._cache[1][:limit]

        items: list[dict] = []
        seen: set[str] = set()
        headers = {"User-Agent": "Mozilla/5.0 (compatible; CryptoAI/2.0)"}
        async with httpx.AsyncClient(timeout=10, follow_redirects=True, headers=headers) as client:
            for source_name, url, kind in RSS_URLS:
                try:
                    r = await client.get(url)
                    if r.status_code != 200:
                        continue
                    root = ET.fromstring(r.content)
                    for el in root.findall(".//item")[:14]:
                        title = _strip_html(el.findtext("title") or "")
                        if not title or title in seen:
                            continue
                        seen.add(title)
                        link = (el.findtext("link") or "").strip()
                        desc = _strip_html(el.findtext("description") or "")[:240]
                        pub_raw = el.findtext("pubDate") or ""
                        pub_ts = int(now)
                        if pub_raw:
                            try:
                                pub_ts = int(parsedate_to_datetime(pub_raw).timestamp())
                            except Exception:  # noqa: BLE001
                                pass
                        sc, sent = _score_text(f"{title} {desc}")
                        age_hrs = max(0.0, (now - pub_ts) / 3600.0)
                        decay = float(pow(2.718281828, -age_hrs / 18.0))
                        low = f"{title} {desc}".lower()
                        urgent = any(k in low for k in URGENT_KW)
                        eff_weight = decay * (1.35 if urgent else 1.0)
                        coins = []
                        for sym, aliases in COIN_ALIASES.items():
                            if any(re.search(rf"\b{re.escape(a)}\b", low) for a in aliases):
                                coins.append(sym)
                        items.append(
                            {
                                "title": title,
                                "link": link,
                                "published_at": pub_ts,
                                "sentiment": sent,
                                "score": round(sc, 1),
                                "time_weight": round(eff_weight, 3),
                                "urgent": urgent,
                                "coins": coins,
                                "source": source_name,
                                "kind": kind,
                            }
                        )
                except Exception as e:  # noqa: BLE001
                    log.debug("RSS fetch failed for %s: %s", url, e)

        items.sort(key=lambda x: x["published_at"], reverse=True)
        if items:
            self._cache = (now, items)
        return (self._cache[1] if self._cache else [])[:limit]

    async def sentiment_for(self, symbol: str | None = None, fear_greed_val: int | None = None) -> dict:
        headlines = await self.fetch_headlines(30)
        base = symbol.upper().replace("USDT", "") if symbol else None
        coin_news = [h for h in headlines if base and base in h.get("coins", [])]
        used = coin_news if coin_news else headlines[:12]

        if used:
            wsum = sum(h.get("time_weight", 1.0) for h in used) or 1.0
            news_sc = sum(h["score"] * h.get("time_weight", 1.0) for h in used) / wsum
        else:
            news_sc = 0.0

        # Blend Fear & Greed (contrarian light weight for extremes, trend-aligned in mid-range)
        if fear_greed_val is not None:
            if fear_greed_val <= 20:
                fng_sc = -22.0  # strong fear pressure in market mood
            elif fear_greed_val <= 35:
                fng_sc = -10.0
            elif fear_greed_val >= 80:
                fng_sc = -12.0  # extreme greed overheat warning
            elif fear_greed_val >= 60:
                fng_sc = 15.0
            else:
                fng_sc = 0.0
            combined = 0.65 * news_sc + 0.35 * fng_sc
        else:
            combined = news_sc

        combined = max(-100.0, min(100.0, round(combined, 1)))
        verdict = "BUY" if combined >= 15 else ("SELL" if combined <= -15 else "WAIT")
        opinion = "رأيي: شراء" if verdict == "BUY" else ("رأيي: بيع" if verdict == "SELL" else "رأيي: انتظار")
        pos_n = sum(1 for h in used if h["sentiment"] == "bullish")
        neg_n = sum(1 for h in used if h["sentiment"] == "bearish")
        neu_n = len(used) - pos_n - neg_n

        scope = f"أخبار {base}" if coin_news else "أخبار السوق العام"
        summary = (
            f"تحليل {len(used)} خبر حي ({scope}): {pos_n} إيجابي، {neg_n} سلبي، {neu_n} محايد"
            + (f" + مؤشر الخوف والطمع {fear_greed_val}/100." if fear_greed_val is not None else ".")
        )
        analyst_all = [h for h in headlines if h.get("kind") == "analyst"]
        analyst_coin = [h for h in analyst_all if base and base in h.get("coins", [])]
        a_used = analyst_coin if analyst_coin else analyst_all[:10]
        if a_used:
            a_wsum = sum(h.get("time_weight", 1.0) for h in a_used) or 1.0
            a_score = sum(h["score"] * h.get("time_weight", 1.0) for h in a_used) / a_wsum
        else:
            a_score = 0.0
        a_score = max(-100.0, min(100.0, round(a_score, 1)))
        a_verdict = "BUY" if a_score >= 15 else ("SELL" if a_score <= -15 else "WAIT")
        a_opinion = "رأيي: شراء" if a_verdict == "BUY" else ("رأيي: بيع" if a_verdict == "SELL" else "رأيي: انتظار")
        a_pos = sum(1 for h in a_used if h["sentiment"] == "bullish")
        a_neg = sum(1 for h in a_used if h["sentiment"] == "bearish")
        a_neu = len(a_used) - a_pos - a_neg
        analysts_obj = {
            "score": a_score,
            "verdict": a_verdict,
            "opinion": a_opinion,
            "summary": f"ملخص {len(a_used)} تقرير وتحليل عالمي (BeInCrypto/NewsBTC/Bitcoinist/AMBCrypto): {a_pos} إيجابي، {a_neg} سلبي، {a_neu} محايد.",
            "positive": a_pos,
            "negative": a_neg,
            "neutral": a_neu,
            "scope": "coin" if analyst_coin else "market",
            "headlines": (analyst_coin[:3] + [h for h in analyst_all if h not in analyst_coin])[:5],
        }

        return {
            "score": combined,
            "verdict": verdict,
            "opinion": opinion,
            "summary": summary,
            "positive": pos_n,
            "negative": neg_n,
            "neutral": neu_n,
            "scope": "coin" if coin_news else "market",
            "headlines": (coin_news[:3] + [h for h in headlines if h not in coin_news])[:5],
            "analysts": analysts_obj,
        }
