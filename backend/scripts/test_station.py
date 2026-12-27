import sqlite3
import tempfile
import unittest
from pathlib import Path
import numpy as np
import pandas as pd
from backend.app import station as s
from backend.scripts.test_guard import Security  # Includes private guard tests in the existing deployment gate.
from backend.app.research import (
    targets,
    split,
    folds,
    prepare,
    metrics,
    qualifies,
    forecast,
    fit,
)


class ResearchTests(unittest.TestCase):
    def test_symbol_veto(self):
        import json
        def row(i, name="A", actual=90):
            return json.dumps(dict(symbol=name, anchor=i, due=i+10, price=100, p=.9)), actual
        recent = [row(i) for i in reversed(range(300))]
        self.assertEqual(s.weak_symbols(recent, 300), {"A"})
        self.assertEqual(s.weak_symbols(recent, 290), set())
        self.assertEqual(s.weak_symbols([row(i, "B", 110) for i in reversed(range(300))], 300), set())

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.db = s.journal(Path(self.temp.name) / "test.sqlite")

    def tearDown(self):
        self.db.close()
        self.temp.cleanup()

    def test_journal(self):
        self.db.execute(
            "INSERT INTO calls VALUES('x','ABC','5m',900,308,?)",
            (
                s.encode(
                    dict(
                        issued=308,
                        due=900,
                        symbol="ABC",
                        estimate=0.2,
                        p=0.7,
                        price=10,
                        lo=-0.1,
                        hi=0.2,
                        horizon=10,
                        version=1,
                        regime="range",
                        drift=0,
                    )
                ),
            ),
        )
        for q in ["DELETE FROM calls", "UPDATE calls SET issued=0"]:
            with self.assertRaises(sqlite3.IntegrityError):
                self.db.execute(q)
        f = pd.DataFrame(
            dict(close=[9, 8], high=[11, 10], low=[7, 6]), index=[300, 600]
        )
        s.resolve(self.db, {"ABC": f}, "5m", 899)
        self.assertEqual(s.report(self.db, 899)["pending"], 1)
        s.resolve(self.db, {"ABC": f}, "5m", 950)
        f.loc[600, "close"] = 20
        s.resolve(self.db, {"ABC": f}, "5m", 960)
        report = s.report(self.db, 960)
        self.assertEqual(report["recent"][0]["actual"], 8)
        self.assertEqual(report["stats"]["correct"], 0)
        self.assertEqual(report["windows"]["7"]["n"], 1)
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("UPDATE outcomes SET actual=9")

    def test_rollback(self):
        for v in (1, 2):
            self.db.execute(
                "INSERT INTO training VALUES(NULL,60,10,?,1,'{}')", (str(v),)
            )
        s.rollback(self.db, 1)
        self.assertEqual(s.active(self.db, 60), (3, "1"))

    def test_purge(self):
        x = np.arange(1000)
        p = 100 + x / 400 + np.sin(x / 6) + np.sin(x / 35)
        f = pd.DataFrame(
            dict(open=p, close=p, high=p + 1, low=p - 1, volume=100 + x % 10),
            index=x * 3600,
        )
        frame = prepare({"BTCUSDT": f}, 3600)
        d = targets(frame, 24)
        tr, cal = split(d, 810 * 3600)
        self.assertLess(tr.end.max(), cal.t.min())
        self.assertLess(cal.end.max(), 810 * 3600)
        run = folds(d)
        self.assertTrue((run.trainedThrough < run.t).all())
        self.assertEqual(run.trainedThrough.nunique(), 3)
        with self.assertRaises(ValueError):
            forecast(tr, fit(d, 810 * 3600))
        changed = f.copy()
        changed.iloc[-40:] *= 2
        f2 = prepare({"BTCUSDT": changed}, 3600)
        pd.testing.assert_frame_equal(frame.iloc[:-40], f2.iloc[:-40])

    def test_reject(self):
        fail = pd.DataFrame(dict(p=[0.99] * 400, r=[-0.3] * 400, estimate=[0.2] * 400))
        self.assertFalse(qualifies(metrics(fail)))
        self.assertFalse(qualifies({"n": 249}))

    def test_synchronized_correlations(self):
        dates = np.arange(169) * 3600
        prices = np.exp(np.sin(np.arange(169) * 0.1))
        a = pd.DataFrame(dict(close=prices), index=dates)
        b = pd.DataFrame(dict(close=1 / prices), index=dates)
        sample = {"AAA": a, "BBB": b, "GAP": a.drop(3600)}
        x = s.correlations(sample, 169 * 3600)
        self.assertAlmostEqual(x["AAA"]["BBB"], -1)
        self.assertNotIn("GAP", x)
        self.assertEqual(x["AAA"]["BBB"], x["BBB"]["AAA"])
        self.assertFalse(s.correlations(sample, 170 * 3600))

    def test_checkpoint_roundtrip(self):
        from backend.scripts.checkpoint import pack, unpack

        base = Path(self.temp.name)
        backup = base / "backup"
        backup.mkdir()
        original = base / "test.sqlite"
        (backup / "journal.sqlite").write_bytes(original.read_bytes())
        unpack(backup, base / "old.sqlite")
        pack(backup, original, 1024)
        unpack(backup, base / "new.sqlite")
        self.assertEqual(original.read_bytes(), (base / "new.sqlite").read_bytes())
        (backup / "journal.part-000001").write_bytes(b"wrong")
        with self.assertRaises(ValueError):
            unpack(backup, base / "bad.sqlite")
        self.assertFalse((base / "bad.sqlite").exists())

    def test_station_telegram_dispatch(self):
        import asyncio
        from backend.app.notifier import (
            dispatch_station_telegram,
            format_station_message,
        )

        state_file = Path(self.temp.name) / "tg_state.json"
        sent = []

        async def fake_send(text: str):
            sent.append(text)
            return True, "ok"

        base_snap = {
            "generated": 1798300000,
            "sources": {
                "Alternative.me": {"time": 1798290000, "value": 25, "kind": "mood"},
                "DefiLlama": {"time": 1798290000, "value": 0.4, "kind": "supply"},
            },
            "news": [],
            "models": [
                {
                    "horizon": 1440,
                    "version": 6,
                    "qualified": False,
                    "drift": False,
                    "validation": {"brier": 0.30, "ece": 0.21, "n": 3600},
                }
            ],
            "forecasts": [],
            "memory": {
                "total": 228,
                "stats": {"n": 18, "correct": 13, "accuracy": 13 / 18},
            },
        }

        # 1. Cold state -> sends initial heartbeat
        r1 = asyncio.run(
            dispatch_station_telegram(
                base_snap,
                state_path=state_file,
                btc_price=48850.0,
                btc_change_24h=-2.5,
                send_fn=fake_send,
            )
        )
        self.assertTrue(r1["sent"])
        self.assertEqual(r1["kind"], "heartbeat")
        self.assertEqual(len(sent), 1)
        self.assertIn("تقرير نبض المراقبة", sent[-1])

        # 2. 30 minutes later -> skipped (zero spam)
        snap_30m = {**base_snap, "generated": 1798300000 + 1800}
        r2 = asyncio.run(
            dispatch_station_telegram(
                snap_30m,
                state_path=state_file,
                btc_price=48900.0,
                btc_change_24h=-2.1,
                send_fn=fake_send,
            )
        )
        self.assertFalse(r2["sent"])
        self.assertEqual(r2["kind"], "skipped")

        # 3. Validated 24h opportunity -> immediate opportunity alert, deduped on repeat
        opp_snap = {
            **snap_30m,
            "forecasts": [
                {
                    "id": "SOLUSDT-1440-1798300000",
                    "symbol": "SOLUSDT",
                    "horizon": 1440,
                    "version": 7,
                    "price": 60.0,
                    "p": 0.64,
                    "estimate": 0.025,
                    "lo": -0.02,
                    "hi": 0.06,
                    "qualified": True,
                    "drift": 0,
                    "features": {"trend": 0.01, "atr_pct": 0.018, "rsi": 58.0},
                }
            ],
        }
        r3 = asyncio.run(
            dispatch_station_telegram(
                opp_snap,
                state_path=state_file,
                btc_price=49000.0,
                btc_change_24h=1.2,
                send_fn=fake_send,
            )
        )
        self.assertTrue(r3["sent"])
        self.assertEqual(r3["kind"], "opportunity")
        self.assertIn("SOLUSDT", sent[-1])

        r3_dup = asyncio.run(
            dispatch_station_telegram(
                opp_snap,
                state_path=state_file,
                btc_price=49000.0,
                btc_change_24h=1.2,
                send_fn=fake_send,
            )
        )
        self.assertFalse(r3_dup["sent"])
        self.assertEqual(r3_dup["kind"], "skipped")

        # 4. BTC crash risk alert overrides and escapes HTML
        r4 = asyncio.run(
            dispatch_station_telegram(
                opp_snap,
                state_path=state_file,
                btc_price=44000.0,
                btc_change_24h=-7.5,
                send_fn=fake_send,
            )
        )
        self.assertTrue(r4["sent"])
        self.assertEqual(r4["kind"], "risk")
        self.assertIn("تنبيه مخاطر السوق", sent[-1])

        escaped = format_station_message(
            base_snap, kind="risk", risk_reasons=["<script>alert(1)</script>"]
        )
        self.assertNotIn("<script>", escaped)
        self.assertIn("&lt;script&gt;", escaped)

    def test_onchain_confirmed_net_only(self):
        from backend.app.context_spot import DISCLOSED, movement

        tx = dict(
            txid="b" * 64,
            status=dict(confirmed=True, block_height=1, block_time=500),
            vin=[
                dict(prevout=dict(scriptpubkey_address=DISCLOSED[0], value=220 * 10**8))
            ],
            vout=[dict(scriptpubkey_address=DISCLOSED[1], value=120 * 10**8)],
        )
        self.assertEqual(movement(tx, 520)["btc"], -100)
        self.assertIsNone(movement(tx, 400))
        tx["vout"][0]["value"] = 220 * 10**8
        self.assertIsNone(movement(tx, 520))
        tx["status"]["confirmed"] = False
        self.assertIsNone(movement(tx, 520))

    def test_macro_observation_date(self):
        from backend.app.context_spot import day, macro
        from httpx import Response

        x = Response(200, text="observation_date,DFF\n2026-11-02,4.0\n2026-11-03,.\n")
        self.assertEqual(macro("FRED DFF", x, day("2026-11-03"))["value"], 4)
        with self.assertRaises(ValueError):
            macro("FRED DFF", x, day("2026-12-01"))
        with self.assertRaises(ValueError):
            macro("FRED DFF", x, day("2026-11-01"))
