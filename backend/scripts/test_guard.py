"""Synthetic fixtures only. No external account or orders."""
import json
import secrets
import time
import unittest
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock
import httpx
from fastapi.testclient import TestClient
from backend.app import binance_account as b
from backend.app.private import private_app, ORIGIN


def safe():
    return dict.fromkeys(b.DANGEROUS_PERMS, False) | {"enableReading": True, "ipRestrict": True}


def acct():
    return b.BinanceReadOnlyAccount(secrets.token_hex(32), secrets.token_hex(32))


class Security(unittest.IsolatedAsyncioTestCase):
    def test_strict(self):
        for flag in b.DANGEROUS_PERMS | {"enableBorrow", "enableFixReadOnly", "newPermission"}:
            self.assertFalse(b.evaluate_api_restrictions(safe() | {flag: True})["read_only_safe"])
        for flag in safe():
            self.assertFalse(b.evaluate_api_restrictions({k:v for k,v in safe().items() if k != flag})["read_only_safe"])

    async def test_allowlist(self):
        a = acct()
        client = AsyncMock()
        for path in ["/api/v3/order", b.TRADES + "?foo", b.ACCOUNT, b.TRANSFER, "/sapi/v1/capital/withdraw/apply"]:
            with self.assertRaises(PermissionError):
                await a.read(client, path)
        client.get.assert_not_awaited()

    async def test_signed(self):
        a = acct()
        calls = []
        def handler(req):
            calls.append(req.url.path)
            self.assertEqual(req.method, "GET")
            self.assertEqual(req.url.host, "api.binance.com")
            self.assertNotIn(a.key, str(req.url))
            self.assertNotIn(a.secret, str(req.url))
            if req.url.path == "/api/v3/time":
                return httpx.Response(200, json={"serverTime": int(time.time()*1000)})
            self.assertEqual(req.headers["X-MBX-APIKEY"], a.key)
            if req.url.path == b.CHECK:
                return httpx.Response(200, json=safe() | {"enableMargin":True})
            return httpx.Response(429, json={"msg": a.secret})
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            with self.assertRaises(PermissionError):
                await a.verify(client)
            with self.assertRaises(PermissionError):
                await a.read(client,b.ORDERS)
            self.assertEqual(len(calls),2)
            a.verified=time.monotonic()
            with self.assertRaises(RuntimeError) as error:
                await a.read(client, b.ORDERS)
            self.assertNotIn(a.secret, str(error.exception))
            self.assertGreater(a.blocked,time.monotonic())

    def test_accounting(self):
        def row(i, buyer, qty, amount, fee, asset):
            return dict(id=i,time=i,isBuyer=buyer,qty=qty,quoteQty=amount,commission=fee,commissionAsset=asset)
        buy = row(1,True,"2","40","0.1","ETH")
        sell = row(2,False,"1","30","0.1","ETH")
        def calc(items, qty):
            return b.compute_cost_basis_from_trades(items, Decimal(qty), "ETH","USDC")
        cb = calc([buy,buy,sell],"0.8")
        self.assertEqual(cb["trades_count"],2)
        self.assertAlmostEqual(float(cb["cost"]),40 * 0.8/1.9)
        self.assertAlmostEqual(float(cb["realized"]),30-40*1.1/1.9)
        self.assertIsNone(calc([buy,sell],"0.81")["cost"])
        self.assertIsNone(calc([buy | {"commissionAsset":"BNB"}],"2")["cost"])
        with self.assertRaises(ValueError):
            calc([buy, buy | {"qty":"3"}],"2")

    def test_session(self):
        a = acct()
        a.portfolio = AsyncMock(return_value=dict(synced_at=123))
        token=secrets.token_urlsafe(24)
        app=private_app(a, token)
        with TestClient(app, base_url=ORIGIN,client=("127.0.0.1",55100)) as c:
            path="/api/binance/"
            h={"x-felo":"1","sec-fetch-site":"same-origin","origin":ORIGIN}
            self.assertEqual(c.get(path+"portfolio",headers=h).status_code,401)
            self.assertEqual(c.post(path+"session",headers=h|{"x-pair-code":"invalid"}).status_code,401)
            login=c.post(path+"session",headers=h|{"x-pair-code":token})
            self.assertEqual(login.status_code,204)
            self.assertIn("HttpOnly", login.headers["set-cookie"])
            self.assertIn("Secure", login.headers["set-cookie"])
            self.assertEqual(c.post(path+"session",headers=h|{"x-pair-code":token}).status_code,401)
            self.assertEqual(c.get(path+"portfolio",headers=h|{"origin":"https://example.org"}).status_code,403)
            res=c.get(path+"portfolio",headers=h)
            self.assertEqual(res.json(), {"synced_at":123})
            self.assertIn("no-store",res.headers["cache-control"])
            self.assertEqual(c.post(path+"disconnect",headers=h).status_code,204)
            self.assertFalse(a.key or a.secret or a.cache)
            self.assertEqual(c.get(path+"portfolio",headers=h).status_code,401)

