"""Orchestrator: live data ingestion, periodic market-wide analysis, self-evaluation and self-training loops."""
import asyncio
import gc
import logging
import math
import time
from collections import deque

import numpy as np
import pandas as pd

from . import analysis as A
from .binance import BinanceClient, stream
from .config import (CLASS_HORIZON, HISTORY_CANDLES, LOW_MEMORY, MAX_CANDLES_IN_MEMORY, PRIMARY_INTERVAL,
                     RETRAIN_INTERVAL_SEC, SCAN_INTERVAL_SEC, TRAIN_HISTORY_CANDLES, TRAIN_TOP_N)
from .db import DB
from .experts import MarketIntel
from .indicators import add_indicators, build_features
from .model import AIModel, build_dataset, compare, train_model

log = logging.getLogger("engine")


def clean(o):
    """Make any structure JSON safe (NaN -> None, numpy -> python)."""
    if isinstance(o, dict):
        return {str(k): clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [clean(v) for v in o]
    if isinstance(o, (np.floating, float)):
        f = float(o)
        return None if (math.isnan(f) or math.isinf(f)) else f
    if isinstance(o, np.integer):
        return int(o)
    if isinstance(o, np.bool_):
        return bool(o)
    return o


def merge(a: pd.DataFrame, b: pd.DataFrame) -> pd.DataFrame:
    if a is None or a.empty:
        return b
    if b is None or b.empty:
        return a
    out = pd.concat([a, b])
    out = out[~out.index.duplicated(keep="last")].sort_index()
    return out.tail(MAX_CANDLES_IN_MEMORY)


class Engine:
    def __init__(self):
        self.db = DB()
        self.bn = BinanceClient()
        self.intel = MarketIntel()
        self.symbols: dict[str, str] = {}
        self.tickers: dict[str, dict] = {}
        self.changed: set[str] = set()
        self.klines: dict[str, pd.DataFrame] = {}
        self.analysis: dict[str, dict] = {}
        self.model: AIModel | None = None
        self.weights: dict = self.db.get_state("weights", {"ml": 0.5, "technical": 0.5})
        self.live_stats: dict = self.db.get_state("live_stats", {})
        self.status = "warming_up"
        self.logs: deque = deque(maxlen=300)
        self.clients: set = set()
        self.retrain_event = asyncio.Event()
        self.scan_event = asyncio.Event()
        self.next_training_at: int | None = None
        self.ws_connected = False
        self.last_signal: dict[str, tuple[str, int]] = {}
        self.first_scan_done = False
        self.btc_ind: pd.DataFrame | None = None
        self.cache: dict = {}
        self.tasks: list[asyncio.Task] = []
        self.loop: asyncio.AbstractEventLoop | None = None
        self.updated_at = 0

    # ------------------------------------------------------------ logging / broadcast
    def log(self, msg: str):
        log.info(msg)
        self.logs.append({"time": int(time.time()), "message": msg})
        if self.loop:
            self.loop.call_soon_threadsafe(
                lambda: asyncio.ensure_future(self.broadcast({"type": "ai", "data": {"status": self.status, "message": msg}})))

    async def broadcast(self, msg: dict):
        if not self.clients:
            return
        dead = []
        for ws in list(self.clients):
            try:
                await asyncio.wait_for(ws.send_json(msg), timeout=5)
            except Exception:  # noqa: BLE001
                dead.append(ws)
        for ws in dead:
            self.clients.discard(ws)

    # ------------------------------------------------------------ lifecycle
    async def start(self):
        self.loop = asyncio.get_running_loop()
        champ = self.db.get_state("champion_version")
        if champ:
            self.model = await asyncio.to_thread(AIModel.load, champ)
            if self.model:
                self.log(f"تم تحميل النموذج v{self.model.version} من التخزين")
        self.tasks = [asyncio.create_task(self._bootstrap()),
                      asyncio.create_task(self._ticker_stream()),
                      asyncio.create_task(self._broadcaster())]

    async def stop(self):
        for t in self.tasks:
            t.cancel()
        await self.bn.close()
        await self.intel.close()

    async def _bootstrap(self):
        while True:
            try:
                await self._load_universe()
                break
            except Exception as e:  # noqa: BLE001
                self.log(f"خطأ في الاتصال بـ Binance: {e} — إعادة المحاولة")
                await asyncio.sleep(10)
        ranked = self.ranked_symbols()
        top, rest = ranked[:TRAIN_TOP_N], ranked[TRAIN_TOP_N:]
        if "BTCUSDT" not in top:
            top.insert(0, "BTCUSDT")
        self.log(f"تحميل التاريخ العميق لأعلى {len(top)} عملة سيولة...")
        await asyncio.gather(*(self._fetch_history(s, TRAIN_HISTORY_CANDLES) for s in top))
        self.btc_ind = add_indicators(self.klines["BTCUSDT"].tail(800))
        await self._analyze_all()
        if self.model is not None:
            await asyncio.to_thread(self._seed_walkforward)
            await asyncio.to_thread(self._evaluate)
        self.tasks.append(asyncio.create_task(self._train_loop()))
        self.log(f"تحميل تاريخ باقي العملات ({len(rest)})...")
        batch_sz = 15 if LOW_MEMORY else 40
        for i in range(0, len(rest), batch_sz):
            await asyncio.gather(*(self._fetch_history(s, HISTORY_CANDLES) for s in rest[i:i + batch_sz]))
            if LOW_MEMORY:
                gc.collect()
        self.log(f"اكتمل تحميل البيانات: {len(self.klines)} عملة")
        await self._analyze_all()
        self.tasks.append(asyncio.create_task(self._scan_loop()))

    async def _load_universe(self):
        self.symbols = await self.bn.usdt_symbols()
        tick = await self.bn.tickers_24h()
        for t in tick:
            s = t["symbol"]
            if s in self.symbols:
                self.tickers[s] = {"symbol": s, "price": float(t["lastPrice"]), "exchangeMs": t.get("closeTime"),
                                   "change_24h": float(t["priceChangePercent"]),
                                   "quote_volume": float(t["quoteVolume"]),
                                   "high_24h": float(t["highPrice"]), "low_24h": float(t["lowPrice"])}
        self.log(f"تم العثور على {len(self.symbols)} عملة مقابل USDT على Binance")

    def ranked_symbols(self) -> list[str]:
        return sorted(self.symbols, key=lambda s: -self.tickers.get(s, {}).get("quote_volume", 0))

    async def _fetch_history(self, sym: str, want: int):
        try:
            df_db = await asyncio.to_thread(self.db.load_klines, sym, PRIMARY_INTERVAL, want)
            now = time.time()
            if len(df_db) >= want * 0.9 and now - int(df_db.index[-1]) < 3300:
                self.klines[sym] = df_db.tail(MAX_CANDLES_IN_MEMORY)
                return
            if len(df_db) >= want * 0.9 and now - int(df_db.index[-1]) < 900 * 3600:
                missing = int((now - int(df_db.index[-1])) // 3600) + 2
                new = await self.bn.klines(sym, PRIMARY_INTERVAL, min(missing, 1000))
                df = merge(df_db, new)
            else:
                new = await self.bn.klines_deep(sym, PRIMARY_INTERVAL, want)
                df = merge(df_db, new)
            self.klines[sym] = df.tail(MAX_CANDLES_IN_MEMORY)
            await asyncio.to_thread(self.db.save_klines, sym, PRIMARY_INTERVAL, new)
        except Exception as e:  # noqa: BLE001
            log.warning("history %s failed: %s", sym, e)

    # ------------------------------------------------------------ live tickers
    async def _ticker_stream(self):
        async for msg in stream("/ws/!miniTicker@arr"):
            self.ws_connected = True
            for t in msg:
                s = t.get("s")
                if s not in self.symbols:
                    continue
                c, o = float(t["c"]), float(t["o"])
                self.tickers[s] = {"symbol": s, "price": c, "exchangeMs": t.get("E"), "change_24h": (c / o - 1) * 100 if o else 0.0,
                                   "quote_volume": float(t["q"]), "high_24h": float(t["h"]), "low_24h": float(t["l"])}
                self.changed.add(s)

    async def _broadcaster(self):
        while True:
            await asyncio.sleep(1)
            if self.changed and self.clients:
                ch, self.changed = self.changed, set()
                await self.broadcast({"type": "tickers", "data": [self.tickers[s] for s in ch if s in self.tickers]})

    # ------------------------------------------------------------ scanning
    async def _scan_loop(self):
        last_universe = time.time()
        while True:
            try:
                await asyncio.wait_for(self.scan_event.wait(), timeout=SCAN_INTERVAL_SEC)
            except asyncio.TimeoutError:
                pass
            self.scan_event.clear()
            try:
                if time.time() - last_universe > 6 * 3600:
                    await self._load_universe()
                    last_universe = time.time()
                    new_syms = [s for s in self.symbols if s not in self.klines]
                    await asyncio.gather(*(self._fetch_history(s, HISTORY_CANDLES) for s in new_syms))
                await self._refresh_recent()
                await self._analyze_all()
                await asyncio.to_thread(self._evaluate)
                if self.model is not None:
                    from .advisor import compute_advisor, evaluate_advisor_history
                    await asyncio.to_thread(evaluate_advisor_history, self)
                    adv = await compute_advisor(self, force=True)
                    await self.broadcast({"type": "advisor", "data": clean(adv)})
            except Exception as e:  # noqa: BLE001
                log.exception("scan failed")
                self.log(f"خطأ أثناء المسح: {e}")

    async def _refresh_recent(self):
        async def one(sym):
            try:
                new = await self.bn.klines(sym, PRIMARY_INTERVAL, 3)
                self.klines[sym] = merge(self.klines.get(sym), new)
                return sym, new
            except Exception:  # noqa: BLE001
                return sym, None
        res = await asyncio.gather(*(one(s) for s in list(self.symbols)))

        def save():
            for sym, new in res:
                if new is not None:
                    self.db.save_klines(sym, PRIMARY_INTERVAL, new)
        await asyncio.to_thread(save)

    async def _analyze_all(self):
        if "BTCUSDT" in self.klines:
            self.btc_ind = add_indicators(self.klines["BTCUSDT"].tail(800))
        t0 = time.time()
        results = await asyncio.to_thread(self._analyze_sync)
        now = int(time.time())
        new_signals = []
        preds = []
        for sym, res in results.items():
            self.analysis[sym] = res
            if "closed" in res and self.model is not None:
                c = res["closed"]
                preds.append((sym, c["candle_time"], c["price"], c["prob_up"], c["exp_ret"], c["tech"], c["ml"],
                              c["combined"], self.model.version, c["candle_time"] + CLASS_HORIZON * 3600))
            sig = res["signal"]
            prev = self.last_signal.get(sym)
            if prev is None:
                if self.model is not None:
                    self.last_signal[sym] = (sig, now)
            elif A.side(prev[0]) != A.side(sig):
                if self.first_scan_done and A.side(sig) != 0 and (now - prev[1] > 1800):
                    price = self.tickers.get(sym, {}).get("price") or float(self.klines[sym]["close"].iloc[-1])
                    new_signals.append(self.db.add_signal(sym, sig, price, res["score"], res["confidence"]))
                self.last_signal[sym] = (sig, now)
        if preds:
            with self.db.lock:
                self.db.conn.executemany(
                    "INSERT OR IGNORE INTO predictions (symbol, candle_time, price, prob_up, exp_ret, tech_score, "
                    "ml_score, combined, model_version, target_time) VALUES (?,?,?,?,?,?,?,?,?,?)", preds)
                self.db.conn.commit()
        if self.model is not None:
            self.first_scan_done = True
        self.updated_at = now
        for s in new_signals[:30]:
            await self.broadcast({"type": "signal", "data": clean(s)})
        log.info("analysed %d coins in %.1fs (%d new signals)", len(results), time.time() - t0, len(new_signals))

    def _analyze_sync(self) -> dict:
        out = {}
        tail_n = 260 if LOW_MEMORY else 600
        for sym in list(self.klines):
            try:
                res = A.quick_analysis(self.klines[sym].tail(tail_n), self.btc_ind, self.model, self.weights)
                if res:
                    out[sym] = res
            except Exception as e:  # noqa: BLE001
                log.debug("analysis %s failed: %s", sym, e)
        return out

    # ------------------------------------------------------------ self evaluation & adaptive weights
    def _evaluate(self):
        now = int(time.time())
        rows = self.db.query("SELECT symbol, candle_time, price, target_time FROM predictions "
                             "WHERE evaluated=0 AND target_time <= ?", (now - 3600,))
        upd = []
        for r in rows:
            df = self.klines.get(r["symbol"])
            if df is None or r["target_time"] not in df.index:
                continue
            actual = float(df.at[r["target_time"], "close"]) / r["price"] - 1
            upd.append((actual, r["symbol"], r["candle_time"]))
        if upd:
            with self.db.lock:
                self.db.conn.executemany("UPDATE predictions SET actual_ret=?, evaluated=1 WHERE symbol=? AND candle_time=?", upd)
                self.db.conn.commit()

        # signals outcome (signal-adjusted performance after CLASS_HORIZON hours)
        sigs = self.db.query("SELECT id, symbol, signal, price, created_at FROM signals WHERE evaluated=0 AND created_at <= ?",
                             (now - CLASS_HORIZON * 3600 - 3600,))
        for s in sigs:
            df = self.klines.get(s["symbol"])
            if df is None:
                continue
            t = (s["created_at"] + CLASS_HORIZON * 3600) // 3600 * 3600
            if t not in df.index:
                continue
            chg = (float(df.at[t, "close"]) / s["price"] - 1) * 100
            outcome = chg if A.side(s["signal"]) > 0 else -chg
            self.db.execute("UPDATE signals SET outcome_pct=?, evaluated=1 WHERE id=?", (round(outcome, 3), s["id"]))

        ev = self.db.query("SELECT prob_up, tech_score, ml_score, combined, actual_ret FROM predictions "
                           "WHERE evaluated=1 ORDER BY target_time DESC LIMIT 5000")
        pending = self.db.query("SELECT COUNT(*) n FROM predictions WHERE evaluated=0")[0]["n"]
        stats = {"evaluated": len(ev), "pending": pending}
        if ev:
            d = pd.DataFrame(ev)
            act = np.sign(d["actual_ret"])

            def hit(mask, pred_sign):
                m = mask & (act != 0)
                return (float((pred_sign[m] == act[m]).mean()), int(m.sum())) if m.sum() else (None, 0)
            ml_hit, n_ml = hit((d["prob_up"] - 0.5).abs() > 0.02, np.sign(d["prob_up"] - 0.5))
            t_hit, n_t = hit(d["tech_score"].abs() >= 15, np.sign(d["tech_score"]))
            c_hit, n_c = hit(d["combined"].abs() >= 20, np.sign(d["combined"]))
            buys, sells = d[d["combined"] >= 20], d[d["combined"] <= -20]
            stats.update({"ml_hit_rate": ml_hit, "tech_hit_rate": t_hit, "combined_hit_rate": c_hit,
                          "n_ml": n_ml, "n_tech": n_t, "n_combined": n_c,
                          "avg_return_buy": float(buys["actual_ret"].mean() * 100) if len(buys) else None,
                          "avg_return_sell": float(sells["actual_ret"].mean() * 100) if len(sells) else None})
            # adaptive blending: give more weight to whichever brain is performing better live
            if n_ml >= 200 and n_t >= 200:
                e_ml, e_t = max(ml_hit - 0.5, 0.005), max(t_hit - 0.5, 0.005)
                target = float(np.clip(e_ml / (e_ml + e_t), 0.2, 0.8))
                w_ml = 0.8 * self.weights["ml"] + 0.2 * target
                if abs(w_ml - self.weights["ml"]) > 0.005:
                    self.weights = {"ml": round(w_ml, 4), "technical": round(1 - w_ml, 4)}
                    self.db.set_state("weights", self.weights)
                    self.log(f"تعديل أوزان القرار تلقائياً: AI={self.weights['ml']:.2f} / فني={self.weights['technical']:.2f} "
                             f"(دقة AI {ml_hit:.1%} مقابل الفني {t_hit:.1%})")
        self.live_stats = stats
        self.db.set_state("live_stats", stats)

    # ------------------------------------------------------------ self training
    async def _train_loop(self):
        first = True
        while True:
            skip = first and self.model is not None and (time.time() - self.model.trained_at < RETRAIN_INTERVAL_SEC * 0.8)
            first = False
            if skip:
                self.status = "idle"
            else:
                try:
                    await self.train()
                except Exception as e:  # noqa: BLE001
                    log.exception("training failed")
                    self.status = "idle"
                    self.log(f"فشل التدريب: {e}")
            now = time.time()
            self.next_training_at = int((now // RETRAIN_INTERVAL_SEC + 1) * RETRAIN_INTERVAL_SEC + 300)
            try:
                await asyncio.wait_for(self.retrain_event.wait(), timeout=self.next_training_at - now)
            except asyncio.TimeoutError:
                pass
            self.retrain_event.clear()

    async def train(self):
        self.status = "training"
        self.log("بدء دورة التعلم الذاتي: تجميع أحدث البيانات...")
        if LOW_MEMORY:
            top_syms = self.ranked_symbols()[:TRAIN_TOP_N]
            def _load_frames():
                f = {}
                for s in top_syms:
                    df = self.db.load_klines(s, PRIMARY_INTERVAL, TRAIN_HISTORY_CANDLES)
                    if df is not None and len(df) >= 500:
                        f[s] = df
                btc = f.get("BTCUSDT") or self.db.load_klines("BTCUSDT", PRIMARY_INTERVAL, TRAIN_HISTORY_CANDLES)
                return f, btc
            frames, btc_df = await asyncio.to_thread(_load_frames)
            data = await asyncio.to_thread(build_dataset, frames, btc_df)
            del frames, btc_df
            gc.collect()
        else:
            ranked = [s for s in self.ranked_symbols() if len(self.klines.get(s, [])) >= 500][:TRAIN_TOP_N]
            frames = {s: self.klines[s] for s in ranked}
            data = await asyncio.to_thread(build_dataset, frames, self.klines["BTCUSDT"])
        min_rows = 2000 if LOW_MEMORY else 5000
        if len(data) < min_rows:
            self.status = "idle"
            self.log("بيانات غير كافية للتدريب بعد")
            return
        version = int(self.db.get_state("model_counter", 0)) + 1
        self.db.set_state("model_counter", version)
        challenger, hold = await asyncio.to_thread(train_model, data, version, self.log)
        del data
        gc.collect()
        promoted, cmp = True, {}
        if self.model is not None:
            promoted, cmp = await asyncio.to_thread(compare, self.model, challenger, hold)
            challenger.metrics["comparison"] = cmp
        import json
        self.db.execute("INSERT OR REPLACE INTO models VALUES (?,?,?,?,?,?,?)",
                        (version, challenger.trained_at, challenger.metrics.get("auc"), challenger.metrics.get("accuracy"),
                         challenger.rows, int(promoted), json.dumps(clean(challenger.metrics))))
        if promoted:
            await asyncio.to_thread(challenger.save)
            self.model = challenger
            self.db.set_state("champion_version", version)
            extra = f" (AUC الجديد {cmp['challenger_auc']:.3f} مقابل القديم {cmp['champion_auc']:.3f})" if cmp else ""
            self.log(f"✅ تمت ترقية النموذج v{version} ليصبح النموذج الأساسي{extra}")
        else:
            self.log(f"❌ رفض النموذج v{version} — أداؤه أقل من النموذج الحالي v{self.model.version} "
                     f"({cmp['challenger_auc']:.3f} < {cmp['champion_auc']:.3f})")
        self.status = "idle"
        self.log("انتهت دورة التعلم — إعادة تحليل كل العملات")
        await self._analyze_all()
        await asyncio.to_thread(self._seed_walkforward)
        await asyncio.to_thread(self._evaluate)

    def _seed_walkforward(self):
        """Backfill strictly out-of-sample predictions & signal flips on unseen holdout candles (first run only)."""
        if self.model is None:
            return
        existing = self.db.query("SELECT COUNT(*) n FROM predictions WHERE evaluated=1")[0]["n"]
        if existing > 100 and self.db.query("SELECT COUNT(*) n FROM signals")[0]["n"] > 0:
            return
        min_time = self.model.train_end + 24 * 3600
        cap = 10 if LOW_MEMORY else 40
        syms = [s for s in self.ranked_symbols() if len(self.klines.get(s, [])) >= 240][:cap]
        preds = []
        sig_rows = []
        for sym in syms:
            df = self.klines[sym].iloc[:-1]  # closed candles only
            ind = add_indicators(df.tail(320))
            feats = build_features(ind, self.btc_ind)
            pred = self.model.predict(feats)
            n = len(ind)
            start = max(220, n - 36)
            last_side = 0
            for idx in range(start, n):
                ct = int(ind.index[idx])
                if ct <= min_time:
                    continue
                price = float(ind["close"].iloc[idx])
                atr_val = float(ind["atr"].iloc[idx])
                atr_pct = atr_val / price if not math.isnan(atr_val) and price else 0.01
                ml_s, prob, exp = A.ml_component(pred, idx, atr_pct)
                tech_s, _ = A.technical_analysis(ind.iloc[:idx + 1])
                comb, conf = A.blend(tech_s, ml_s, self.weights, prob)
                preds.append((sym, ct, price, prob, exp[str(CLASS_HORIZON)], tech_s, ml_s,
                              comb, self.model.version, ct + CLASS_HORIZON * 3600))
                sig = A.score_to_signal(comb)
                sd = A.side(sig)
                if sd != 0 and sd != last_side and abs(comb) >= 26:
                    sig_rows.append((sym, sig, price, round(comb, 2), round(conf, 3), ct))
                last_side = sd
        if preds:
            with self.db.lock:
                self.db.conn.executemany(
                    "INSERT OR IGNORE INTO predictions (symbol, candle_time, price, prob_up, exp_ret, tech_score, "
                    "ml_score, combined, model_version, target_time) VALUES (?,?,?,?,?,?,?,?,?,?)", preds)
                self.db.conn.commit()
        if sig_rows and self.db.query("SELECT COUNT(*) n FROM signals")[0]["n"] == 0:
            sig_rows.sort(key=lambda r: r[5])
            with self.db.lock:
                self.db.conn.executemany(
                    "INSERT INTO signals (symbol, signal, price, score, confidence, created_at) VALUES (?,?,?,?,?,?)",
                    sig_rows[-80:])
                self.db.conn.commit()

    # ------------------------------------------------------------ on-demand data
    async def get_df(self, sym: str, interval: str, limit: int = 1000) -> pd.DataFrame:
        key = (sym, interval)
        hit = self.cache.get(key)
        if hit and time.time() - hit[0] < 15:
            return hit[1]
        df = await self.bn.klines(sym, interval, 1000)
        if interval == PRIMARY_INTERVAL and sym in self.symbols:
            self.klines[sym] = merge(self.klines.get(sym), df)
        self.cache[key] = (time.time(), df)
        if len(self.cache) > 200:
            self.cache.pop(next(iter(self.cache)))
        return df

    async def full(self, sym: str, interval: str) -> dict:
        df = await self.get_df(sym, interval)
        if interval != PRIMARY_INTERVAL:
            await self.get_df(sym, PRIMARY_INTERVAL)
        df1h = self.klines.get(sym)
        res = await asyncio.to_thread(A.full_analysis, sym, interval, df, df1h, self.btc_ind, self.model, self.weights)
        return clean(res)

    # ------------------------------------------------------------ views
    def overview(self) -> dict:
        coins = []
        for s in self.ranked_symbols():
            t = self.tickers.get(s)
            if not t:
                continue
            a = self.analysis.get(s, {})
            coins.append({**t, "base": self.symbols[s], "signal": a.get("signal"), "score": a.get("score"),
                          "confidence": a.get("confidence"), "prob_up": a.get("prob_up"),
                          "ml_score": a.get("ml_score"), "technical_score": a.get("technical_score"),
                          "referencePrice": a.get("referencePrice"), "expected_returns": a.get("expected_returns"), "atr_pct": a.get("atr_pct"),
                          "forecast_24h": a.get("forecast_24h"), "rsi": a.get("rsi"), "trend": a.get("trend"),
                          "analyzed_at": a.get("analyzed_at")})
        sigs = [c["signal"] for c in coins]
        return clean({"updated_at": self.updated_at, "stats": {
            "total": len(coins), "analyzed": sum(1 for x in sigs if x),
            "gainers": sum(1 for c in coins if c["change_24h"] > 0), "losers": sum(1 for c in coins if c["change_24h"] < 0),
            "buy_signals": sum(1 for x in sigs if A.side(x) > 0), "sell_signals": sum(1 for x in sigs if A.side(x) < 0),
            "ws_connected": self.ws_connected, "model_version": self.model.version if self.model else None,
            "ai_status": self.status}, "coins": coins})

    def ai_status(self) -> dict:
        import json
        hist = self.db.query("SELECT * FROM models ORDER BY version DESC LIMIT 50")
        history = [{"version": h["version"], "trained_at": h["trained_at"], "auc": h["auc"], "accuracy": h["accuracy"],
                    "rows": h["rows"], "promoted": bool(h["promoted"]),
                    "metrics": json.loads(h["metrics"]) if h["metrics"] else {}} for h in hist]
        m = self.model
        return clean({
            "status": self.status, "model_version": m.version if m else None, "trained_at": m.trained_at if m else None,
            "next_training_at": self.next_training_at, "training_rows": m.rows if m else 0,
            "symbols_used": m.symbols_used if m else 0, "metrics": m.metrics if m else {},
            "live": self.live_stats, "weights": self.weights,
            "feature_importance": m.feature_importance[:20] if m else [],
            "history": history, "log": list(self.logs)[::-1][:100],
            "horizon_hours": CLASS_HORIZON,
        })
