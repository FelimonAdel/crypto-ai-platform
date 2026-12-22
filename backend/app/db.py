"""SQLite persistence: candles history, signals, AI predictions, model registry, key/value state."""
import json
import sqlite3
import threading
import time
from typing import Any

import pandas as pd

from .config import DATA_DIR, DB_PATH

SCHEMA = """
CREATE TABLE IF NOT EXISTS klines (
    symbol TEXT NOT NULL, interval TEXT NOT NULL, time INTEGER NOT NULL,
    open REAL, high REAL, low REAL, close REAL, volume REAL,
    PRIMARY KEY (symbol, interval, time)
);
CREATE TABLE IF NOT EXISTS signals (
    id INTEGER PRIMARY KEY AUTOINCREMENT, symbol TEXT, signal TEXT, price REAL, score REAL,
    confidence REAL, created_at INTEGER, outcome_pct REAL, evaluated INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_signals_created ON signals(created_at);
CREATE TABLE IF NOT EXISTS predictions (
    symbol TEXT, candle_time INTEGER, price REAL, prob_up REAL, exp_ret REAL,
    tech_score REAL, ml_score REAL, combined REAL, model_version INTEGER,
    target_time INTEGER, actual_ret REAL, evaluated INTEGER DEFAULT 0,
    PRIMARY KEY (symbol, candle_time)
);
CREATE INDEX IF NOT EXISTS idx_pred_eval ON predictions(evaluated, target_time);
CREATE TABLE IF NOT EXISTS models (
    version INTEGER PRIMARY KEY, trained_at INTEGER, auc REAL, accuracy REAL, rows INTEGER,
    promoted INTEGER, metrics TEXT
);
CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT);
"""


class DB:
    def __init__(self, path=DB_PATH):
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(str(path), check_same_thread=False)
        self.conn.execute("PRAGMA journal_mode=WAL")
        self.conn.execute("PRAGMA synchronous=NORMAL")
        self.conn.executescript(SCHEMA)
        self.lock = threading.Lock()

    # ---------- generic ----------
    def execute(self, sql: str, params: tuple | list = ()) -> sqlite3.Cursor:
        with self.lock:
            cur = self.conn.execute(sql, params)
            self.conn.commit()
            return cur

    def query(self, sql: str, params: tuple | list = ()) -> list[sqlite3.Row]:
        with self.lock:
            cur = self.conn.execute(sql, params)
            cols = [c[0] for c in cur.description]
            return [dict(zip(cols, r)) for r in cur.fetchall()]

    # ---------- klines ----------
    def save_klines(self, symbol: str, interval: str, df: pd.DataFrame):
        if df is None or df.empty:
            return
        rows = [(symbol, interval, int(t), float(r.open), float(r.high), float(r.low), float(r.close), float(r.volume))
                for t, r in df.iterrows()]
        with self.lock:
            self.conn.executemany(
                "INSERT OR REPLACE INTO klines VALUES (?,?,?,?,?,?,?,?)", rows)
            self.conn.commit()

    def load_klines(self, symbol: str, interval: str, limit: int) -> pd.DataFrame:
        rows = self.query(
            "SELECT time, open, high, low, close, volume FROM klines WHERE symbol=? AND interval=? "
            "ORDER BY time DESC LIMIT ?", (symbol, interval, limit))
        if not rows:
            return pd.DataFrame(columns=["open", "high", "low", "close", "volume"])
        df = pd.DataFrame(rows).sort_values("time").set_index("time")
        return df

    def kline_symbols(self, interval: str) -> list[str]:
        return [r["symbol"] for r in self.query("SELECT DISTINCT symbol FROM klines WHERE interval=?", (interval,))]

    # ---------- state ----------
    def get_state(self, key: str, default: Any = None) -> Any:
        rows = self.query("SELECT value FROM state WHERE key=?", (key,))
        return json.loads(rows[0]["value"]) if rows else default

    def set_state(self, key: str, value: Any):
        self.execute("INSERT OR REPLACE INTO state VALUES (?,?)", (key, json.dumps(value)))

    # ---------- signals ----------
    def add_signal(self, symbol, signal, price, score, confidence) -> dict:
        now = int(time.time())
        cur = self.execute(
            "INSERT INTO signals (symbol, signal, price, score, confidence, created_at) VALUES (?,?,?,?,?,?)",
            (symbol, signal, price, score, confidence, now))
        return {"id": cur.lastrowid, "symbol": symbol, "signal": signal, "price": price, "score": score,
                "confidence": confidence, "created_at": now, "outcome_pct": None, "evaluated": False}

    def list_signals(self, limit: int = 100) -> list[dict]:
        rows = self.query("SELECT * FROM signals ORDER BY id DESC LIMIT ?", (limit,))
        for r in rows:
            r["evaluated"] = bool(r["evaluated"])
        return rows
