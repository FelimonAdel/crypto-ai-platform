"""Local-only Binance Spot Read-Only account client.

Security guarantees:
- Reads BINANCE_API_KEY and BINANCE_API_SECRET strictly from OS environment (or local .env file).
- Issues ONLY signed HTTP GET requests (NEVER POST/PUT/DELETE, NEVER trades/withdraws/transfers).
- Verifies /sapi/v1/account/apiRestrictions and refuses non-read-only keys by default
  (BINANCE_STRICT_READ_ONLY=1).
- Redacts API credentials from all error messages and never writes balances to disk/git.
"""
from __future__ import annotations

import hashlib
import hmac
import logging
import os
import time
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any
from urllib.parse import urlencode

import httpx

from .config import BASE_DIR
from .decimal_utils import round_dec

log = logging.getLogger("binance_account")

DANGEROUS_PERMS = (
    "enableSpotAndMarginTrading",
    "enableWithdrawals",
    "enableInternalTransfer",
    "enableMargin",
    "enableFutures",
    "permitsUniversalTransfer",
    "enableVanillaOptions",
    "enableFixApiTrade",
)

STABLE_QUOTE_ASSETS = {"USDT", "USDC", "FDUSD", "TUSD", "BUSD", "USDP", "DAI"}


def load_local_env(env_path: Path | None = None) -> None:
    """Safely load KEY=VALUE pairs from local .env without overwriting existing env vars."""
    target = env_path or (BASE_DIR / ".env")
    if not target.is_file():
        return
    try:
        for raw_line in target.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = val
    except OSError:
        log.warning("Could not read local .env file")


def _dec(val: Any) -> Decimal:
    try:
        return Decimal(str(val))
    except (InvalidOperation, ValueError, TypeError):
        return Decimal("0")


def compute_cost_basis_from_trades(
    trades: list[dict[str, Any]],
    current_qty: Decimal,
    base_asset: str,
) -> dict[str, Any]:
    """Reconstruct weighted-average Spot cost basis and realized P&L from Binance myTrades.

    Uses exact Decimal arithmetic. Never fabricates entry prices if buy history is absent.
    """
    ordered = sorted(trades, key=lambda t: (int(t.get("time", 0)), int(t.get("id", 0))))
    held_qty = Decimal("0")
    total_cost = Decimal("0")
    total_fees_usd = Decimal("0")
    realized_pnl_usd = Decimal("0")
    buy_count = 0
    base_upper = base_asset.upper()

    for tr in ordered:
        qty = _dec(tr.get("qty"))
        quote_qty = _dec(tr.get("quoteQty"))
        price = _dec(tr.get("price"))
        if quote_qty <= 0 and qty > 0 and price > 0:
            quote_qty = qty * price
        if qty <= 0 or quote_qty <= 0:
            continue

        comm = _dec(tr.get("commission"))
        comm_asset = str(tr.get("commissionAsset") or "").upper()
        fee_usd = comm if comm_asset in STABLE_QUOTE_ASSETS else Decimal("0")
        if comm_asset == base_upper and price > 0:
            fee_usd = comm * price
        total_fees_usd += fee_usd

        if bool(tr.get("isBuyer")):
            buy_count += 1
            net_qty = qty - comm if comm_asset == base_upper else qty
            if net_qty <= 0:
                continue
            held_qty += net_qty
            total_cost += quote_qty + (comm if comm_asset in STABLE_QUOTE_ASSETS else Decimal("0"))
        else:
            if held_qty > 0:
                sell_qty = min(qty, held_qty)
                avg_cost = total_cost / held_qty
                cost_removed = avg_cost * sell_qty
                proceeds_portion = quote_qty * (sell_qty / qty)
                realized_pnl_usd += proceeds_portion - cost_removed - fee_usd
                held_qty -= sell_qty
                total_cost = max(Decimal("0"), total_cost - cost_removed)
            else:
                # Sold units whose original buy wasn't in USDT trade history (e.g. deposited)
                continue

    if buy_count == 0 or held_qty <= Decimal("0") or total_cost <= Decimal("0"):
        return {
            "cost_basis_known": False,
            "cost_basis_partial": False,
            "avg_entry_price": None,
            "amount_usd": None,
            "fee_paid_usd": round_dec(total_fees_usd, 4),
            "realized_pnl_usd": round_dec(realized_pnl_usd, 2),
            "trades_count": len(ordered),
        }

    avg_entry = total_cost / held_qty
    diff_ratio = (
        abs(held_qty - current_qty) / current_qty
        if current_qty > Decimal("0")
        else Decimal("1")
    )
    partial = diff_ratio > Decimal("0.15")
    scaled_cost = avg_entry * current_qty

    return {
        "cost_basis_known": True,
        "cost_basis_partial": partial,
        "avg_entry_price": round_dec(avg_entry, 8),
        "amount_usd": round_dec(scaled_cost, 2),
        "fee_paid_usd": round_dec(total_fees_usd, 4),
        "realized_pnl_usd": round_dec(realized_pnl_usd, 2),
        "trades_count": len(ordered),
    }


def evaluate_api_restrictions(data: dict[str, Any]) -> dict[str, Any]:
    """Audit /sapi/v1/account/apiRestrictions payload for strict read-only compliance."""
    dangerous = [perm for perm in DANGEROUS_PERMS if bool(data.get(perm))]
    enable_reading = data.get("enableReading") is True
    ip_restrict = bool(data.get("ipRestrict", False))
    safe = enable_reading and len(dangerous) == 0

    warning = None
    if dangerous:
        warning = (
            "مفتاح Binance يمتلك صلاحيات خطيرة غير القراءة فقط: "
            + ", ".join(dangerous)
            + ". أوقفها فوراً من إعدادات Binance API Management."
        )
    elif not enable_reading:
        warning = "صلاحية Enable Reading غير مفعلة على هذا المفتاح."
    elif not ip_restrict:
        warning = "تنبيه أمان اختياري: يُفضل تقييد المفتاح بـ IP جهازك (Restrict access to trusted IPs) على Binance."

    return {
        "checked": True,
        "read_only_safe": safe,
        "enable_reading": enable_reading,
        "ip_restrict": ip_restrict,
        "enabled_dangerous_perms": dangerous,
        "warning": warning,
    }


class BinanceReadOnlyAccount:
    """Strictly read-only local Binance Spot account reader."""

    def __init__(self) -> None:
        load_local_env()
        self.base_url = os.getenv("BINANCE_REST_BASE", "https://api.binance.com").rstrip("/")
        self._time_offset_ms = 0
        self._time_synced_at = 0.0
        self._cache_portfolio: dict[str, Any] | None = None
        self._cache_portfolio_at = 0.0
        self._cache_restrictions: dict[str, Any] | None = None
        self._cache_restrictions_at = 0.0
        self.cache_ttl_sec = 20.0
        self.restrictions_ttl_sec = 300.0

    @property
    def api_key(self) -> str:
        load_local_env()
        return os.getenv("BINANCE_API_KEY", "").strip()

    @property
    def api_secret(self) -> str:
        load_local_env()
        return os.getenv("BINANCE_API_SECRET", "").strip()

    @property
    def strict_read_only(self) -> bool:
        return True

    def is_configured(self) -> bool:
        return bool(self.api_key and self.api_secret)

    def clear_cache(self) -> None:
        self._cache_portfolio = None
        self._cache_portfolio_at = 0.0
        self._cache_restrictions = None
        self._cache_restrictions_at = 0.0

    def _redact(self, text: str) -> str:
        out = str(text)
        for secret in (self.api_key, self.api_secret):
            if secret and len(secret) >= 6:
                out = out.replace(secret, "***REDACTED***")
        return out

    def _sign_query(self, params: dict[str, Any]) -> str:
        query = urlencode(params)
        sig = hmac.new(
            self.api_secret.encode("utf-8"),
            query.encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()
        return f"{query}&signature={sig}"

    async def _sync_time(self, client: httpx.AsyncClient) -> None:
        now = time.time()
        if now - self._time_synced_at < 600 and self._time_synced_at > 0:
            return
        r = await client.get(f"{self.base_url}/api/v3/time")
        r.raise_for_status()
        server_ms = int(r.json().get("serverTime", int(now * 1000)))
        self._time_offset_ms = server_ms - int(time.time() * 1000)
        self._time_synced_at = now

    async def _signed_get(self, client: httpx.AsyncClient, path: str, params: dict[str, Any] | None = None) -> Any:
        if not self.is_configured():
            raise RuntimeError("BINANCE_API_KEY و BINANCE_API_SECRET غير مضبوطين في ملف .env المحلي.")
        await self._sync_time(client)
        payload = dict(params or {})
        payload["recvWindow"] = 10000
        payload["timestamp"] = int(time.time() * 1000) + self._time_offset_ms
        qs = self._sign_query(payload)
        url = f"{self.base_url}{path}?{qs}"
        try:
            r = await client.get(url, headers={"X-MBX-APIKEY": self.api_key})
            if r.status_code in (418, 429):
                raise RuntimeError("تم تجاوز حد طلبات Binance مؤقتاً — انتظر قليلاً وحاول مرة أخرى.")
            if r.status_code >= 400:
                detail = ""
                try:
                    j = r.json()
                    detail = f"Binance {j.get('code')}: {j.get('msg')}"
                except ValueError:
                    detail = f"HTTP {r.status_code}"
                raise RuntimeError(self._redact(detail))
            return r.json()
        except httpx.HTTPError as e:
            raise RuntimeError(self._redact(f"تعذر الاتصال بـ Binance: {e}")) from e

    async def check_restrictions(self, client: httpx.AsyncClient, force: bool = False) -> dict[str, Any]:
        now = time.time()
        if not force and self._cache_restrictions and (now - self._cache_restrictions_at) < self.restrictions_ttl_sec:
            return self._cache_restrictions
        try:
            raw = await self._signed_get(client, "/sapi/v1/account/apiRestrictions")
            audit = evaluate_api_restrictions(raw if isinstance(raw, dict) else {})
        except RuntimeError as e:
            # Some testnets or geo-restricted keys cannot query /sapi; report honestly
            audit = {
                "checked": False,
                "read_only_safe": False,
                "enable_reading": True,
                "ip_restrict": False,
                "enabled_dangerous_perms": [],
                "warning": f"تعذر فحص صلاحيات المفتاح تلقائياً ({e}). تأكد يدوياً أن Enable Reading فقط هي المفعلة.",
            }
        self._cache_restrictions = audit
        self._cache_restrictions_at = now
        if not audit["read_only_safe"]:
            raise PermissionError(audit["warning"])
        return audit

    async def status(self) -> dict[str, Any]:
        configured = self.is_configured()
        perms = self._cache_restrictions
        if configured and perms is None:
            async with httpx.AsyncClient(timeout=httpx.Timeout(12.0)) as client:
                try:
                    perms = await self.check_restrictions(client, force=False)
                except PermissionError as e:
                    perms = self._cache_restrictions or {
                        "checked": True,
                        "read_only_safe": False,
                        "enabled_dangerous_perms": ["NON_READ_ONLY"],
                        "warning": str(e),
                    }
        return {
            "configured": configured,
            "strict_read_only": self.strict_read_only,
            "permissions": perms,
            "last_sync_ts": int(self._cache_portfolio_at) if self._cache_portfolio_at else None,
            "cached": self._cache_portfolio is not None,
        }

    async def fetch_portfolio(self, refresh: bool = False) -> dict[str, Any]:
        if not self.is_configured():
            raise RuntimeError("مفاتيح Binance Read-Only غير مضبوطة محلياً في ملف .env.")
        now = time.time()
        if not refresh and self._cache_portfolio and (now - self._cache_portfolio_at) < self.cache_ttl_sec:
            return self._cache_portfolio

        async with httpx.AsyncClient(timeout=httpx.Timeout(15.0)) as client:
            perms = await self.check_restrictions(client, force=refresh)
            if not perms.get("checked") or not perms.get("read_only_safe"):
                raise PermissionError("تعذر إثبات صلاحيات القراءة فقط")
            account = await self._signed_get(client, "/api/v3/account", {"omitZeroBalances": "true"})

            # Fetch live Spot prices (public endpoint, weight 4)
            px_res = await client.get(f"{self.base_url}/api/v3/ticker/price")
            px_res.raise_for_status()
            price_map: dict[str, Decimal] = {}
            for row in px_res.json():
                sym = str(row.get("symbol", "")).upper()
                price_map[sym] = _dec(row.get("price"))

            usdc_rate = price_map.get("USDCUSDT", Decimal("0"))
            if usdc_rate <= 0:
                raise RuntimeError("USDCUSDT unavailable")

            free_usdt = Decimal("0")
            locked_usdt = Decimal("0")
            usdc_qty = Decimal("0")
            raw_holdings: list[dict[str, Any]] = []
            dust_assets: list[dict[str, Any]] = []
            unpriced_assets: list[dict[str, Any]] = []

            for bal in account.get("balances", []):
                asset = str(bal.get("asset", "")).upper()
                free = _dec(bal.get("free"))
                locked = _dec(bal.get("locked"))
                total = free + locked
                if total <= 0:
                    continue
                if asset == "USDT":
                    free_usdt += free
                    locked_usdt += locked
                    continue
                if asset == "USDC":
                    usdc_qty += total
                    continue

                sym = f"{asset}USDT"
                px = price_map.get(sym, Decimal("0"))
                if px <= 0:
                    unpriced_assets.append({"asset": asset, "qty": round_dec(total, 8)})
                    continue
                live_val = total * px
                if live_val < Decimal("0.50"):
                    dust_assets.append({
                        "asset": asset,
                        "qty": round_dec(total, 8),
                        "value_usd": round_dec(live_val, 4),
                    })
                    continue
                raw_holdings.append({
                    "symbol": sym,
                    "base": asset,
                    "qty": total,
                    "free": free,
                    "locked": locked,
                    "live_price": px,
                    "live_val": live_val,
                })

            raw_holdings.sort(key=lambda h: h["live_val"], reverse=True)

            positions: list[dict[str, Any]] = []
            missing_cost_assets: list[str] = []
            recent_trades: list[dict[str, Any]] = []

            # Reconstruct cost basis via /api/v3/myTrades for up to top 20 Spot holdings
            for idx, h in enumerate(raw_holdings):
                cb: dict[str, Any]
                if idx < 20:
                    try:
                        trades = await self._signed_get(
                            client,
                            "/api/v3/myTrades",
                            {"symbol": h["symbol"], "limit": 1000},
                        )
                        if isinstance(trades, list):
                            cb = compute_cost_basis_from_trades(trades, h["qty"], h["base"])
                            for tr in trades[-5:]:
                                recent_trades.append({
                                    "id": str(tr.get("id", "")),
                                    "symbol": h["symbol"],
                                    "side": "BUY" if tr.get("isBuyer") else "SELL",
                                    "price": round_dec(_dec(tr.get("price")), 8),
                                    "qty": round_dec(_dec(tr.get("qty")), 8),
                                    "quote_qty": round_dec(_dec(tr.get("quoteQty")), 2),
                                    "fee": round_dec(_dec(tr.get("commission")), 6),
                                    "fee_asset": str(tr.get("commissionAsset", "")),
                                    "timestamp": int(tr.get("time", 0)) // 1000,
                                })
                        else:
                            cb = compute_cost_basis_from_trades([], h["qty"], h["base"])
                    except RuntimeError as e:
                        log.warning("myTrades skipped for %s: %s", h["symbol"], e)
                        cb = compute_cost_basis_from_trades([], h["qty"], h["base"])
                else:
                    cb = compute_cost_basis_from_trades([], h["qty"], h["base"])

                if not cb["cost_basis_known"]:
                    missing_cost_assets.append(h["base"])

                positions.append({
                    "symbol": h["symbol"],
                    "base": h["base"],
                    "qty": round_dec(h["qty"], 8),
                    "free_qty": round_dec(h["free"], 8),
                    "locked_qty": round_dec(h["locked"], 8),
                    "live_price": round_dec(h["live_price"], 8),
                    "live_value_usd": round_dec(h["live_val"], 2),
                    "entry_price": cb["avg_entry_price"],
                    "amount_usd": cb["amount_usd"],
                    "cost_basis_known": cb["cost_basis_known"],
                    "cost_basis_partial": cb["cost_basis_partial"],
                    "fee_paid_usd": cb["fee_paid_usd"],
                    "realized_pnl_usd": cb["realized_pnl_usd"],
                    "trades_count": cb["trades_count"],
                })

            recent_trades.sort(key=lambda t: t["timestamp"], reverse=True)
            total_usdt = free_usdt + locked_usdt
            usdc_usd = usdc_qty * usdc_rate
            total_cash_usd = total_usdt + usdc_usd

            payload = {
                "source": "BINANCE_READ_ONLY_LOCAL",
                "synced_at": int(time.time()),
                "server_time_ms": int(time.time() * 1000) + self._time_offset_ms,
                "account_type": account.get("accountType", "SPOT"),
                "can_trade_account": bool(account.get("canTrade", False)),
                "permissions": perms,
                "free_usdt": round_dec(free_usdt, 2),
                "locked_usdt": round_dec(locked_usdt, 2),
                "cash_usdt": round_dec(total_usdt, 2),
                "usdc_qty": round_dec(usdc_qty, 4),
                "usdc_usdt_rate": round_dec(usdc_rate, 6),
                "total_cash_usd": round_dec(total_cash_usd, 2),
                "positions": positions,
                "missing_cost_assets": missing_cost_assets,
                "dust_assets": dust_assets[:30],
                "unpriced_assets": unpriced_assets[:30],
                "recent_trades": recent_trades[:50],
            }
            self._cache_portfolio = payload
            self._cache_portfolio_at = time.time()
            return payload


binance_account = BinanceReadOnlyAccount()
