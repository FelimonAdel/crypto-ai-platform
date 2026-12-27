"""Synthetic fixtures only. No external account or orders."""
import json
import secrets
import time
import unittest
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
import asyncio
import tempfile
from pathlib import Path
from datetime import datetime, timezone
import httpx
from fastapi.testclient import TestClient
from backend.app import binance_account as b
from backend.app.private import private_app, ORIGIN, enrich
from backend.app.intelligence import parse, releases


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


    async def test_portfolio_resync(self):
        a = acct()
        a.verify = AsyncMock(return_value=b.evaluate_api_restrictions(safe()))
        a.subscribe = AsyncMock()
        async def sample(client,path,**params):
            if path==b.ACCOUNT:
                return dict(accountType="SPOT",canTrade=True,balances=[
                    dict(asset="USDC",free="25",locked="1"),
                    dict(asset="BTC",free="1",locked="0")])
            if path==b.TRADES:
                return [dict(id=1,symbol="BTCUSDC",time=5,isBuyer=True,price="20",qty="1",
                             quoteQty="20",commission="0.5",commissionAsset="USDC")]
            if path==b.TRANSFER:
                return dict(rows=[])
            return []
        a.read=AsyncMock(side_effect=sample)
        snap=await a.portfolio()
        assert snap["balances"][1]["basis"]["cost"]=="20.5"
        self.assertEqual(len(snap["trades"]),1)
        self.assertNotIn(a.key, json.dumps(snap))
        self.assertEqual((await a.portfolio())["revision"],snap["revision"])
        self.assertEqual(a.verify.await_count,1)
        a.events+=1
        self.assertNotEqual((await a.portfolio())["revision"],snap["revision"])
        self.assertEqual(a.verify.await_count,2)
        a.disconnect()
        self.assertIsNone(a.extra)

    async def test_user_stream_replay(self):
        a=acct()
        a.verified=time.monotonic()
        frames=[dict(e="balanceUpdate",E=13),dict(e="balanceUpdate",E=13),dict(e="executionReport",E=14,I=4)]
        class Socket:
            async def __aenter__(self):return self
            async def __aexit__(self,*args):return None
            async def send(self,s):
                assert json.loads(s)["method"]=="userDataStream.subscribe.signature"
            async def recv(self):
                return json.dumps(dict(status=200,result=dict(subscriptionId=0)))
            async def __aiter__(self):
                for event in frames:
                    yield json.dumps(dict(event=event))
                await asyncio.sleep(10)
        with patch.object(b.websockets,"connect",return_value=Socket()):
            a.socket=asyncio.create_task(a.subscribe())
            for _ in range(20):
                if a.events==3:break
                await asyncio.sleep(.01)
            self.assertTrue(a.stream)
            self.assertEqual(a.events,3)
            a.disconnect()
            await asyncio.sleep(0)
            self.assertFalse(a.stream)

    def test_calendar_dst_feed_and_tone(self):
        for month,utc in [(1,13),(7,12)]:
            now=int(datetime(2026,month,8,tzinfo=timezone.utc).timestamp())
            raw=f"BEGIN:VEVENT\nSUMMARY:Employment Situation\nDTSTART;TZID=America/New_York:2026{month:02}08T083000\nEND:VEVENT"
            event=next(releases(raw,now))
            self.assertEqual(event["start"],now+utc*3600+1800)
            self.assertFalse(list(releases(raw+"\nSTATUS:CANCELLED",now)))
        xml=b"<rss><channel><item><title>Bitcoin</title><link>https://untrusted.invalid/</link><pubDate>Sat, 26 Dec 2026 00:00:00 GMT</pubDate></item></channel></rss>"
        self.assertEqual(parse("Glassnode Research",httpx.Response(200,content=xml),1798376399),[])
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"labels.json"
            p.write_text(json.dumps(dict(generated=10,revision="8f269abebfdd9009d7d9b5e96af7e5c6bfe50b20",
                         tones={"link":dict(label="negative",time=7)})))
            def result(t,stamp):
                return enrich(dict(insights=dict(reports=[dict(link="link",time=stamp)])),p,t)["insights"]["reports"][0]
            self.assertEqual(result(20,7)["tone"],"negative")
            self.assertNotIn("tone",result(20,8))
            self.assertNotIn("tone",result(86411,7))

    def test_calendar_backup_is_dated_and_expires(self):
        import sqlite3
        from backend.app.intelligence import backup_events
        db = sqlite3.connect(":memory:")
        db.execute("CREATE TABLE macro_cache(name TEXT PRIMARY KEY,stamp INTEGER,payload TEXT)")
        now = 1798390000
        rows = backup_events(db,"BLS CPI",now)
        self.assertTrue(rows and all(x["referenceAt"] < now < x["start"] for x in rows))
        self.assertFalse(backup_events(db,"BLS CPI",now+101*86400))
        self.assertFalse(backup_events(db,"BLS jobs",now-86400))
        db.execute("INSERT INTO macro_cache VALUES(?,?,?)",("BLS CPI",now,json.dumps(rows[:1])))
        self.assertEqual(backup_events(db,"BLS CPI",now+60),[dict(rows[0],referenceAt=now)])
        db.close()
