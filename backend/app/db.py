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
CREATE TABLE IF NOT EXISTS advisor_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at INTEGER NOT NULL,
    action TEXT NOT NULL,
    symbol TEXT NOT NULL,
    base TEXT,
    entry REAL,
    stop_loss REAL,
    tp1 REAL,
    tp2 REAL,
    headline TEXT,
    status TEXT DEFAULT 'OPEN',
    closed_at INTEGER,
    exit_price REAL,
    pnl_pct REAL
);
CREATE INDEX IF NOT EXISTS idx_adv_hist_status ON advisor_history(status, created_at);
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

    # ---------- advisor track record ----------
    def record_advisor_call(self, decision: dict) -> dict | None:
        action = decision.get("action")
        symbol = decision.get("symbol")
        if action not in ("BUY", "SELL") or not symbol:
            return None
        # Avoid duplicate consecutive open call for the exact same action & symbol
        last = self.query(
            "SELECT id, action, symbol, status FROM advisor_history ORDER BY id DESC LIMIT 1"
        )
        if last and last[0]["action"] == action and last[0]["symbol"] == symbol and last[0]["status"] == "OPEN":
            return None
        now = int(time.time())
        plan = decision.get("plan") or {}
        entry = plan.get("entry") if action == "BUY" else plan.get("exit")
        entry = entry or decision.get("price")
        sl = plan.get("stop_loss") if action == "BUY" else None
        tp1 = plan.get("take_profit_1") if action == "BUY" else plan.get("next_support")
        tp2 = plan.get("take_profit_2") if action == "BUY" else None
        cur = self.execute(
            "INSERT INTO advisor_history (created_at, action, symbol, base, entry, stop_loss, tp1, tp2, headline, status) "
            "VALUES (?,?,?,?,?,?,?,?,?, 'OPEN')",
            (now, action, symbol, decision.get("base"), entry, sl, tp1, tp2, decision.get("headline")),
        )
        return {"id": cur.lastrowid, "created_at": now, "action": action, "symbol": symbol, "entry": entry}

    def list_advisor_history(self, limit: int = 50) -> dict:
        rows = self.query("SELECT * FROM advisor_history ORDER BY id DESC LIMIT ?", (limit,))
        all_rows = self.query("SELECT status, pnl_pct FROM advisor_history")
        closed = [r for r in all_rows if r["status"] != "OPEN" and r["pnl_pct"] is not None]
        wins = sum(1 for r in closed if r["pnl_pct"] > 0)
        losses = sum(1 for r in closed if r["pnl_pct"] <= 0)
        open_n = sum(1 for r in all_rows if r["status"] == "OPEN")
        avg_pnl = round(sum(r["pnl_pct"] for r in closed) / len(closed), 2) if closed else None
        win_rate = round((wins / len(closed)) * 100, 1) if closed else None
        return {
            "items": rows,
            "summary": {
                "total": len(all_rows),
                "open": open_n,
                "closed": len(closed),
                "wins": wins,
                "losses": losses,
                "win_rate_pct": win_rate,
                "avg_pnl_pct": avg_pnl,
            },
        }
