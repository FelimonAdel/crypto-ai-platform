"""Fixed Binance public 1m bars. Eight surviving pairs, 10,000 bars each."""

import asyncio
import json
import sys
from pathlib import Path
from backend.app.binance import BinanceClient

END = 1798243200000
SYMBOLS = "BTC ETH SOL BNB XRP ADA DOGE LTC".split()


async def load(dest):
    dest.mkdir(exist_ok=True, parents=True)
    c = BinanceClient(4)
    c.base_idx = 1

    async def get(symbol):
        pages = []
        for i in range(10):
            page = dest / f"{symbol}-{i}.json"
            if not page.is_file():
                bars = await c.get(
                    "/api/v3/klines",
                    dict(
                        symbol=symbol,
                        interval="1m",
                        limit=1000,
                        endTime=END - i * 60000000 - 1,
                    ),
                )
                if len(bars) != 1000:
                    raise ValueError(symbol)
                page.write_text(json.dumps(bars))
            pages.append(json.loads(page.read_bytes()))
        result = [r for p in reversed(pages) for r in p]
        (dest / (symbol + ".json")).write_text(
            json.dumps(result, separators=(",", ":"))
        )

    try:
        await asyncio.gather(*(get(s + "USDT") for s in SYMBOLS))
    finally:
        await c.close()


if __name__ == "__main__":
    asyncio.run(load(Path(sys.argv[1])))
