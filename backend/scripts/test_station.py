import sqlite3
import tempfile
import unittest
from pathlib import Path
import numpy as np
import pandas as pd
from backend.app import station as s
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
