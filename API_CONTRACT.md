> Historical reference only. For the 27 December 2026 release use [the active system](SYSTEM_DOCS.md), [security](SECURITY.md) and [private setup](API_SETUP.md). Do not use any earlier credential instructions.

# Crypto AI Platform – API contract (backend FastAPI on http://localhost:8000)

All times are UNIX seconds (UTC). Percentages are plain numbers (2.5 = 2.5%).
Signal enum: "STRONG_BUY" | "BUY" | "HOLD" | "SELL" | "STRONG_SELL" (may be null if not analyzed yet).

## GET /api/overview
```json
{
  "updated_at": 1766400000,
  "stats": {"total": 410, "analyzed": 380, "gainers": 200, "losers": 210,
            "buy_signals": 40, "sell_signals": 35, "ws_connected": true},
  "coins": [CoinRow]
}
```
CoinRow:
```json
{"symbol":"BTCUSDT","base":"BTC","price":97000.1,"change_24h":2.31,"high_24h":98000,"low_24h":95000,
 "quote_volume":1.2e9,"signal":"BUY","score":42.5,"confidence":0.71,"prob_up":0.63,
 "forecast_24h":1.8,"rsi":58.2,"trend":"UP","analyzed_at":1766400000}
```
(score: -100..100, confidence/prob_up: 0..1, forecast_24h: expected % move over next 24 candles of 1h, trend: "UP"|"DOWN"|"SIDEWAYS"; analysis fields may be null)

## GET /api/klines/{symbol}?interval=1h&limit=500
interval ∈ 15m,1h,4h,1d. Returns `[{"time":..,"open":..,"high":..,"low":..,"close":..,"volume":..}]` ascending.

## GET /api/analysis/{symbol}?interval=1h
```json
{
 "symbol":"BTCUSDT","interval":"1h","price":97000,"signal":"BUY","score":42.5,"confidence":0.71,
 "prob_up":0.63,"technical_score":30.0,"ml_score":55.0,"weights":{"ml":0.55,"technical":0.45},
 "expected_returns":{"1":0.1,"3":0.3,"6":0.6,"12":1.0,"24":1.8},
 "forecast":[{"time":..,"value":..,"lower":..,"upper":..}],
 "indicators":{
   "series":{"ema20":[{"time":..,"value":..}],"ema50":[],"ema200":[],"bb_upper":[],"bb_mid":[],"bb_lower":[],
             "rsi":[],"macd":[],"macd_signal":[],"macd_hist":[]},
   "latest":{"rsi":58,"macd":12.1,"macd_signal":10.0,"adx":25,"atr":800,"atr_pct":0.8,"stoch_k":60,"stoch_d":55,
             "ema20":..,"ema50":..,"ema200":..,"volume_ratio":1.3,"bb_position":0.7}
 },
 "levels":{"support":[95000,93000],"resistance":[98000,100000]},
 "patterns":[{"time":..,"name":"ابتلاع شرائي","direction":"bullish"}],
 "trade_plan":{"action":"BUY","entry":97000,"stop_loss":95400,"take_profit_1":99400,"take_profit_2":101000,"risk_reward":1.5},
 "reasons":[{"text":"السعر فوق المتوسط 200","impact":"bullish"}],
 "history_markers":[{"time":..,"type":"BUY","price":..}],
 "backtest":{"trades":12,"win_rate":58.3,"total_return_pct":7.4},
 "model_version":3
}
```
`impact` ∈ bullish|bearish|neutral. `direction` ∈ bullish|bearish.

## GET /api/signals?limit=100
`[{"id":1,"symbol":"ETHUSDT","signal":"BUY","price":3400,"score":45,"confidence":0.7,"created_at":..,"outcome_pct":1.2|null,"evaluated":true}]` newest first. Only signal changes are recorded.

## GET /api/ai/status
```json
{
 "status":"idle|training|warming_up","model_version":3,"trained_at":..,"next_training_at":..,
 "training_rows":60000,"symbols_used":60,
 "metrics":{"auc":0.56,"accuracy":0.55,"directional_accuracy":0.54,"precision_buy":0.6},
 "live":{"evaluated":500,"pending":1200,"ml_hit_rate":0.55,"tech_hit_rate":0.51,"combined_hit_rate":0.56,"avg_return_buy":0.4,"avg_return_sell":-0.3},
 "weights":{"ml":0.55,"technical":0.45},
 "feature_importance":[{"feature":"rsi_14","importance":0.12}],
 "history":[{"version":3,"trained_at":..,"auc":0.56,"accuracy":0.55,"rows":60000,"promoted":true}],
 "log":[{"time":..,"message":"..."}]
}
```
## POST /api/ai/retrain → `{"ok":true}`

## WebSocket /ws/live
Server → client messages:
- `{"type":"tickers","data":[{"symbol","price","change_24h","quote_volume","high_24h","low_24h"}]}` (~every 1s, only changed symbols)
- `{"type":"signal","data":SignalRow}` new signal
- `{"type":"ai","data":{"status":"training","message":"..."}}`
- `{"type":"kline","symbol":"BTCUSDT","interval":"1h","data":{"time","open","high","low","close","volume"}}` for subscribed symbol
Client → server: `{"action":"subscribe","symbol":"BTCUSDT","interval":"1h"}` (one active subscription per connection; resend to change) / `{"action":"unsubscribe"}`
