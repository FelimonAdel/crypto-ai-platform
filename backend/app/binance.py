"""Binance public market-data client (REST + WebSocket). Read-only: no API keys, no trading."""
import asyncio
import json
import logging
from typing import AsyncIterator

import httpx
import pandas as pd
import websockets

from .config import EXCLUDED_BASES, EXCLUDED_SUFFIXES, QUOTE, REST_BASES, WS_BASES

log = logging.getLogger("binance")


class BinanceClient:
    def __init__(self, concurrency: int = 8):
        self.http = httpx.AsyncClient(timeout=httpx.Timeout(20.0), headers={"User-Agent": "crypto-ai/1.0"})
        self.base_idx = 0
        self.sem = asyncio.Semaphore(concurrency)
        self.used_weight = 0

    async def close(self):
        await self.http.aclose()

    async def get(self, path: str, params: dict | None = None):
        last_err = None
        for attempt in range(5):
            base = REST_BASES[self.base_idx % len(REST_BASES)]
            try:
                async with self.sem:
                    if self.used_weight > 5000:
                        await asyncio.sleep(10)
                    r = await self.http.get(base + path, params=params)
                self.used_weight = int(r.headers.get("x-mbx-used-weight-1m", self.used_weight) or 0)
                if r.status_code in (418, 429):
                    wait = int(r.headers.get("Retry-After", "5"))
                    log.warning("rate limited, sleeping %ss", wait)
                    await asyncio.sleep(wait)
                    continue
                if r.status_code in (403, 451):
                    self.base_idx += 1
                    continue
                r.raise_for_status()
                return r.json()
            except (httpx.HTTPError, ValueError) as e:
                last_err = e
                self.base_idx += 1
                await asyncio.sleep(1 + attempt)
        raise RuntimeError(f"Binance request failed {path}: {last_err}")

    async def usdt_symbols(self) -> dict[str, str]:
        return await self.spot_symbols({QUOTE})

    async def spot_symbols(self, quotes: set[str]) -> dict[str, str]:
        info = await self.get("/api/v3/exchangeInfo", {"permissions": "SPOT"})
        out = {}
        for s in info["symbols"]:
            if s.get("status") != "TRADING" or s.get("quoteAsset") not in quotes:
                continue
            if not s.get("isSpotTradingAllowed", False):
                continue
            base = s["baseAsset"]
            if not (base.isascii() and base.isalnum()):
                continue
            if "USD" in base or base in EXCLUDED_BASES or base in {"XAUT", "EURITE", "U"}:
                continue
            if base.endswith(EXCLUDED_SUFFIXES) and len(base) > 4:
                continue
            out[s["symbol"]] = base
        return out

    async def tickers_24h(self) -> list[dict]:
        return await self.get("/api/v3/ticker/24hr")

    async def klines(self, symbol: str, interval: str, limit: int = 1000,
                     end_time: int | None = None) -> pd.DataFrame:
        params = {"symbol": symbol, "interval": interval, "limit": min(limit, 1000)}
        if end_time:
            params["endTime"] = end_time
        data = await self.get("/api/v3/klines", params)
        return klines_to_df(data)

    async def klines_deep(self, symbol: str, interval: str, total: int) -> pd.DataFrame:
        """Fetch more than 1000 candles by paging backwards."""
        frames = []
        end_time = None
        remaining = total
        while remaining > 0:
            df = await self.klines(symbol, interval, min(1000, remaining), end_time)
            if df.empty:
                break
            frames.append(df)
            remaining -= len(df)
            if len(df) < 1000:
                break
            end_time = int(df.index[0]) * 1000 - 1
        if not frames:
            return klines_to_df([])
        out = pd.concat(frames).sort_index()
        return out[~out.index.duplicated(keep="last")]


def klines_to_df(data: list) -> pd.DataFrame:
    if not data:
        return pd.DataFrame(columns=["open", "high", "low", "close", "volume"])
    df = pd.DataFrame([[int(k[0]) // 1000, float(k[1]), float(k[2]), float(k[3]), float(k[4]), float(k[5])]
                       for k in data], columns=["time", "open", "high", "low", "close", "volume"])
    return df.set_index("time")


async def stream(path: str) -> AsyncIterator[dict]:
    """Yield decoded messages from a Binance websocket path, reconnecting forever."""
    idx = 0
    backoff = 1
    while True:
        url = WS_BASES[idx % len(WS_BASES)] + path
        try:
            async with websockets.connect(url, ping_interval=20, ping_timeout=20, max_size=2 ** 23) as ws:
                backoff = 1
                async for raw in ws:
                    yield json.loads(raw)
        except asyncio.CancelledError:
            raise
        except Exception as e:  # noqa: BLE001
            log.warning("ws %s error: %s", url, e)
            idx += 1
            await asyncio.sleep(backoff)
            backoff = min(backoff * 2, 30)
