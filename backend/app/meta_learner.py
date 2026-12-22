"""Self-learning Meta-Learner for weighting Specialist Schools, AI, News & Global Analysts.

Instead of relying on fixed static priors forever, this module:
  1) Records each source's verdict & score (quant_ai, smc, whales, trend, momentum, news, analysts)
     alongside the entry price at decision time in SQLite table `school_votes`.
  2) Evaluates mature votes (>= 4h old) against real live Binance prices.
  3) Computes Bayesian-smoothed empirical hit rate per source:
        hit_rate = (wins + PRIOR_WINS) / (total + PRIOR_N)
     so small samples safely stay near 50% while consistent accuracy earns higher real weight.
  4) Exports learned weights & accuracy stats to `ai-snapshot.json` -> OR v2 optimizer (backend + edge).
"""
from __future__ import annotations

import logging
import time

log = logging.getLogger("meta_learner")

SOURCES = ("quant_ai", "smc", "whales", "trend", "momentum", "news", "analysts")
PRIOR_WEIGHTS = {
    "quant_ai": 0.25,
    "smc": 0.16,
    "whales": 0.16,
    "trend": 0.14,
    "momentum": 0.09,
    "news": 0.09,
    "analysts": 0.11,
}
EVAL_HORIZON_SEC = 4 * 3600  # 4 hours
MIN_MOVE_PCT = 0.25  # ignore flat noise when scoring directional votes

CREATE_SQL = """
CREATE TABLE IF NOT EXISTS school_votes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at INTEGER NOT NULL,
    symbol TEXT NOT NULL,
    entry_price REAL NOT NULL,
    source_id TEXT NOT NULL,
    verdict TEXT NOT NULL,
    score REAL,
    evaluated INTEGER DEFAULT 0,
    actual_ret_pct REAL,
    correct INTEGER
);
CREATE INDEX IF NOT EXISTS idx_school_votes_eval ON school_votes(evaluated, created_at);
"""


def ensure_schema(db) -> None:
    with db.lock:
        db.conn.executescript(CREATE_SQL)
        db.conn.commit()


def record_votes(db, symbol: str, entry_price: float, or_sources: list[dict]) -> int:
    """Persist one cycle's individual source votes for future self-learning evaluation."""
    if not entry_price or entry_price <= 0 or not or_sources:
        return 0
    ensure_schema(db)
    now = int(time.time())
    # Deduplicate: skip if we already logged votes for this symbol within last 25 min
    recent = db.query(
        "SELECT id FROM school_votes WHERE symbol=? AND created_at>=? LIMIT 1",
        (symbol, now - 1500),
    )
    if recent:
        return 0
    rows = []
    for s in or_sources:
        sid = s.get("id")
        verdict = (s.get("verdict") or "WAIT").upper()
        if sid in SOURCES and verdict in ("BUY", "SELL"):
            rows.append((now, symbol, float(entry_price), sid, verdict, float(s.get("score") or 0.0)))
    if not rows:
        return 0
    with db.lock:
        db.conn.executemany(
            "INSERT INTO school_votes (created_at, symbol, entry_price, source_id, verdict, score) VALUES (?,?,?,?,?,?)",
            rows,
        )
        db.conn.commit()
    return len(rows)


def evaluate_votes(db, price_map: dict[str, float]) -> int:
    """Evaluate all mature (>= 4h) unevaluated votes against current live prices."""
    ensure_schema(db)
    cutoff = int(time.time()) - EVAL_HORIZON_SEC
    pending = db.query(
        "SELECT id, symbol, entry_price, verdict FROM school_votes WHERE evaluated=0 AND created_at<=? LIMIT 500",
        (cutoff,),
    )
    if not pending:
        return 0
    updates = []
    for r in pending:
        sym = r["symbol"]
        ep = r["entry_price"]
        cur = price_map.get(sym)
        if not cur or not ep or ep <= 0:
            continue
        ret_pct = (cur - ep) / ep * 100.0
        if abs(ret_pct) < MIN_MOVE_PCT:
            # Neutral flat market: mark evaluated without penalizing
            updates.append((round(ret_pct, 3), None, r["id"]))
            continue
        correct = 1 if ((r["verdict"] == "BUY" and ret_pct > 0) or (r["verdict"] == "SELL" and ret_pct < 0)) else 0
        updates.append((round(ret_pct, 3), correct, r["id"]))
    if updates:
        with db.lock:
            db.conn.executemany(
                "UPDATE school_votes SET evaluated=1, actual_ret_pct=?, correct=? WHERE id=?",
                updates,
            )
            db.conn.commit()
    return len(updates)


def compute_meta_learner(db) -> dict:
    """Return Bayesian-smoothed hit rates & dynamically learned OR weights per source."""
    ensure_schema(db)
    rows = db.query(
        "SELECT source_id, COUNT(*) as n, SUM(CASE WHEN correct=1 THEN 1 ELSE 0 END) as wins "
        "FROM school_votes WHERE evaluated=1 AND correct IS NOT NULL GROUP BY source_id"
    )
    raw_stats = {r["source_id"]: (int(r["wins"] or 0), int(r["n"] or 0)) for r in rows}

    # Bayesian smoothing (beta prior equivalent to 4 wins / 8 trials = 50% baseline)
    prior_n = 8.0
    prior_wins = 4.0
    hit_rates: dict[str, float] = {}
    multipliers: dict[str, float] = {}
    total_eval = 0

    for sid in SOURCES:
        wins, n = raw_stats.get(sid, (0, 0))
        total_eval += n
        smoothed = (wins + prior_wins) / (n + prior_n)
        hit_rates[sid] = round(smoothed * 100.0, 1)
        # Scale multiplier smoothly from 0.55x (bad) to 1.55x (strong proven accuracy)
        mult = max(0.55, min(1.55, 1.0 + (smoothed - 0.50) * 3.0))
        multipliers[sid] = round(mult, 3)

    unnorm = {sid: PRIOR_WEIGHTS[sid] * multipliers[sid] for sid in SOURCES}
    s_sum = sum(unnorm.values()) or 1.0
    learned_weights = {sid: round(unnorm[sid] / s_sum, 4) for sid in SOURCES}

    return {
        "evaluated_votes": total_eval,
        "learned_weights": learned_weights,
        "hit_rates_pct": hit_rates,
        "sources": {
            sid: {
                "wins": raw_stats.get(sid, (0, 0))[0],
                "total": raw_stats.get(sid, (0, 0))[1],
                "hit_rate_pct": hit_rates[sid],
                "weight_pct": round(learned_weights[sid] * 100.0, 1),
            }
            for sid in SOURCES
        },
    }
