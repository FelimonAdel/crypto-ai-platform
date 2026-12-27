"""In-memory read-only Binance client. No .env loading, persistence or custom hosts."""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import re
import time
from decimal import Decimal
from urllib.parse import urlencode

import httpx
import websockets

HOST = "https://api.binance.com"
CHECK = "/sapi/v1/account/apiRestrictions"
ACCOUNT = "/api/v3/account"
TRADES = "/api/v3/myTrades"
ORDERS = "/api/v3/openOrders"
DEPOSITS = "/sapi/v1/capital/deposit/hisrec"
WITHDRAWALS = "/sapi/v1/capital/withdraw/history"
WALLETS = "/sapi/v1/asset/wallet/balance"
TRANSFER = "/sapi/v1/asset/transfer"
# No caller may choose a method, host or arbitrary query parameter.
READS = {CHECK: set(), ACCOUNT: {"omitZeroBalances"}, TRADES: {"symbol", "limit"},
         ORDERS: set(), DEPOSITS: {"limit"}, WITHDRAWALS: {"limit"},
         WALLETS: set(), TRANSFER: {"type", "size"}}
DANGEROUS_PERMS = {
    "enableSpotAndMarginTrading", "enableWithdrawals", "enableInternalTransfer",
    "enableMargin", "enableFutures", "permitsUniversalTransfer", "enableVanillaOptions",
    "enableFixApiTrade", "enablePortfolioMarginTrading",
}
META = {"ipRestrict", "createTime", "tradingAuthorityExpirationTime"}
ASSET = re.compile(r"[A-Z0-9]{1,34}")


def evaluate_api_restrictions(data):
    """Fail closed on unknown permissions, malformed flags or an incomplete schema."""
    data = data if isinstance(data, dict) else {}
    active = sorted(k for k in DANGEROUS_PERMS if data.get(k) is not False)
    extras = set(data) - META - DANGEROUS_PERMS - {"enableReading", "enableFixReadOnly"}
    safe = (not active and not extras and data.get("enableReading") is True
            and type(data.get("ipRestrict")) is bool and data.get("enableFixReadOnly", False) is False)
    warning = None
    if not safe:
        warning = "فحص الصلاحيات فشل. فعّل Enable Reading فقط. أي صلاحية مجهولة أو ناقصة بتوقف الربط."
    elif not data["ipRestrict"]:
        warning = "لو عندك IP ثابت قيّد المفتاح عليه."
    return dict(checked=True, read_only_safe=safe, enable_reading=data.get("enableReading") is True,
                ip_restrict=data.get("ipRestrict") is True, enabled_dangerous_perms=active, warning=warning)


def dec(v):
    x = Decimal(str(v))
    if not x.is_finite() or x < 0 or x > Decimal("1e30"):
        raise ValueError("invalid amount")
    return x


def unique(trades):
    seen = {}
    for t in trades:
        key = (t.get("symbol"), int(t["id"]))
        if key in seen and seen[key] != t:
            raise ValueError("conflicting fill")
        seen[key] = t
    return sorted(seen.values(), key=lambda t: (int(t["time"]), int(t["id"])))


def compute_cost_basis_from_trades(trades, current_qty, base_asset, quote="USDT"):
    """Average cost in the exact quote. Unknown third-currency fee or mismatch invalidates P&L."""
    held = cost = realized = fee_total = Decimal(0)
    ordered = unique(trades)
    valid = bool(ordered) and len(trades) < 1000
    fees = {}
    for trade in ordered:
        qty, amount, fee = map(dec, (trade["qty"], trade["quoteQty"], trade["commission"]))
        currency = trade["commissionAsset"]
        if not qty or not amount or type(trade["isBuyer"]) is not bool:
            raise ValueError("invalid fill")
        if trade.get("symbol", base_asset + quote) != base_asset + quote:
            raise ValueError("mixed markets")
        fees[currency] = fees.get(currency, Decimal(0)) + fee
        base_fee = fee if currency == base_asset else Decimal(0)
        quote_fee = fee if currency == quote else Decimal(0)
        if fee and currency not in {quote, base_asset}:
            valid = False
        fee_total += quote_fee + base_fee * amount / qty
        if trade["isBuyer"]:
            if qty <= base_fee:
                raise ValueError("net quantity")
            held += qty - base_fee
            cost += amount + quote_fee
        else:
            debit = qty + base_fee
            if debit > held:
                valid = False
                break
            removed = cost * debit / held
            held -= debit
            cost -= removed
            realized += amount - quote_fee - removed
    valid = valid and held == current_qty
    known = valid and held > 0 and cost > 0
    return dict(cost_basis_known=known, cost_basis_partial=bool(trades) and not valid,
                avg_entry_price=str(cost / held) if known else None,
                cost=str(cost) if known else None, fees={k: str(v) for k, v in fees.items()},
                fee_equivalent=str(fee_total) if valid else None,
                realized=str(realized) if valid else None, trades_count=len(ordered))


def fields(row, names):
    return {k: row[k] for k in names.split() if k in row}


class BinanceReadOnlyAccount:
    def __init__(self, key, secret):
        if not all(re.fullmatch(r"[a-zA-Z0-9]{32,128}", x) for x in (key, secret)):
            raise ValueError("Expected Binance HMAC credentials")
        self.key, self.secret = key, secret
        self.offset = 0
        self.blocked = 0
        self.verified = 0
        self.stream = False
        self.events = 0
        self.last_event = None
        self.socket = None
        self.extra = None
        self.cache = None
        self.lock = asyncio.Lock()

    def disconnect(self):
        self.key = self.secret = ""
        self.cache = self.extra = self.last_event = None
        self.verified = self.events = 0
        self.stream = False
        if self.socket:
            self.socket.cancel()
            self.socket = None

    def sign(self, params):
        if not self.secret:
            raise PermissionError("disconnected")
        return hmac.new(self.secret.encode(), urlencode(params).encode(), hashlib.sha256).hexdigest()

    def timestamp(self):
        return round(time.time() * 1000 + self.offset)

    async def read(self, client, path, **params):
        if path not in READS or set(params) != READS[path] or not self.key:
            raise PermissionError("blocked")
        if path != CHECK and (not self.verified or time.monotonic() - self.verified >= 60):
            raise PermissionError("permissions expired")
        if time.monotonic() < self.blocked:
            raise RuntimeError("rate limit")
        if path == TRADES and not ASSET.fullmatch(params["symbol"]):
            raise ValueError("pair")
        params.update(recvWindow=5000, timestamp=self.timestamp())
        params["signature"] = self.sign(params)
        try:
            r = await client.get(HOST + path, params=params, headers={"X-MBX-APIKEY": self.key},
                                 follow_redirects=False)
            if r.status_code in (418, 429):
                delay = int(r.headers.get("Retry-After", "120"))
                self.blocked = time.monotonic() + max(delay, 60)
            if r.status_code != 200:
                raise RuntimeError("Binance read unavailable")
            return r.json()
        except (httpx.HTTPError, ValueError):
            raise RuntimeError("Binance response unavailable") from None

    async def verify(self, client):
        self.verified = 0
        started = time.time()
        res = await client.get(HOST + "/api/v3/time")
        self.offset = int(res.json()["serverTime"]) - (started + time.time()) * 500
        if time.time() - started > 4 or abs(self.offset) > 60000:
            raise RuntimeError("clock")
        audit = evaluate_api_restrictions(await self.read(client, CHECK))
        if not self.key or not audit["read_only_safe"]:
            raise PermissionError("read only required")
        self.verified = time.monotonic()
        return audit

    async def subscribe(self):
        delay = 2
        while self.key:
            try:
                if not self.verified or time.monotonic() - self.verified >= 60:
                    await asyncio.sleep(5)
                    continue
                async with websockets.connect("wss://ws-api.binance.com:443/ws-api/v3",
                                              proxy=None, ping_interval=20, ping_timeout=12,
                                              open_timeout=10, max_size=262144) as ws:
                    params = dict(apiKey=self.key, timestamp=self.timestamp())
                    params["signature"] = self.sign(params)
                    await ws.send(json.dumps(dict(id=1, method="userDataStream.subscribe.signature", params=params)))
                    ack = json.loads(await asyncio.wait_for(ws.recv(), 12))
                    if ack.get("status") != 200 or "subscriptionId" not in ack["result"]:
                        raise RuntimeError("stream")
                    self.stream = True
                    delay = 2
                    self.events += 1
                    async for msg in ws:
                        event = json.loads(msg).get("event", {})
                        if event.get("e") in ("eventStreamTerminated", "serverShutdown"):
                            break
                        key = tuple(event.get(k) for k in ("e", "E", "s", "i", "I", "u"))
                        if key != self.last_event and key[0] in ("executionReport", "outboundAccountPosition", "balanceUpdate", "externalLockUpdate"):
                            self.events += 1
                            self.last_event = key
            except Exception:
                pass  # REST reconciles on every reconnect. Never log upstream frames.
            finally:
                self.stream = False
            await asyncio.sleep(delay)
            delay = min(90, delay * 2)

    async def supplement(self, client):
        if self.extra and time.time() - self.extra["checked"] < 600:
            return self.extra
        out = {"checked": int(time.time())}
        for name, path, params, keys in [
            ("wallets", WALLETS, {}, "walletName balance"),
            ("deposits", DEPOSITS, {"limit": 50}, "coin amount status insertTime"),
            ("withdrawals", WITHDRAWALS, {"limit": 50}, "coin amount transactionFee status applyTime"),
            ("MAIN_FUNDING", TRANSFER, {"type": "MAIN_FUNDING", "size": 20}, "asset amount timestamp status"),
            ("FUNDING_MAIN", TRANSFER, {"type": "FUNDING_MAIN", "size": 20}, "asset amount timestamp status"),
        ]:
            try:
                rows = await self.read(client, path, **params)
                if path == TRANSFER:
                    rows = rows["rows"]
                out[name] = [fields(row, keys) for row in rows] if isinstance(rows, list) else None
            except (KeyError, RuntimeError, TypeError):
                out[name] = None
        if not self.key:
            raise PermissionError("disconnected")
        self.extra = out
        return out

    async def portfolio(self):
        async with self.lock:
            if self.cache and self.cache["revision"] == self.events and time.time() - self.cache["synced_at"] < 30:
                return dict(self.cache, streaming=self.stream)
            revision = self.events
            async with httpx.AsyncClient(timeout=10, trust_env=False, follow_redirects=False) as client:
                permissions = await self.verify(client)
                if not self.socket:
                    self.socket = asyncio.create_task(self.subscribe())
                account = await self.read(client, ACCOUNT, omitZeroBalances="true")
                if account.get("accountType") != "SPOT":
                    raise PermissionError("Spot only")
                stamp = int(time.time())
                balances = []
                for item in account["balances"]:
                    asset = item["asset"]
                    free, locked = dec(item["free"]), dec(item["locked"])
                    if free + locked > 0:
                        balances.append(dict(asset=asset, free=str(free), locked=str(locked)))
                orders = await self.read(client, ORDERS)
                if not isinstance(orders, list):
                    raise RuntimeError("orders")
                extras = await self.supplement(client)
                trades = []
                for item in balances[:20]:
                    base = item["asset"]
                    if base == "USDC" or not ASSET.fullmatch(base):
                        continue
                    try:
                        rows = await self.read(client, TRADES, symbol=base + "USDC", limit=1000)
                        basis = compute_cost_basis_from_trades(rows, dec(item["free"]) + dec(item["locked"]), base, "USDC")
                        item["basis"] = basis
                        trades.extend(fields(t, "id symbol time price qty quoteQty isBuyer commission commissionAsset")
                                      for t in unique(rows))
                    except (ValueError, KeyError, TypeError, RuntimeError):
                        item["historyMissing"] = True
                if not self.key or time.time() - stamp > 45 or revision != self.events:
                    raise RuntimeError("reconciling")
                self.cache = dict(synced_at=stamp, revision=revision, permissions=permissions,
                                  streaming=self.stream, canTrade=account.get("canTrade") is True,
                                  balances=balances, extra=extras, trades=sorted(trades, key=lambda x: -int(x["time"])),
                                  orders=[fields(o, "symbol side type price origQty executedQty status time") for o in orders])
                return self.cache

