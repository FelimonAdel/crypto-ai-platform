"""Global configuration for the Crypto AI platform."""
import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parents[2]
DATA_DIR = BASE_DIR / "data"
DB_PATH = DATA_DIR / "crypto.db"
MODEL_DIR = DATA_DIR / "models"
FRONTEND_DIST = BASE_DIR / "frontend" / "dist"

# Binance public endpoints (market data only - no trading, no keys needed)
REST_BASES = ["https://api.binance.com", "https://data-api.binance.vision"]
WS_BASES = ["wss://stream.binance.com:9443", "wss://data-stream.binance.vision"]

QUOTE = "USDT"
PRIMARY_INTERVAL = "1h"
INTERVAL_SECONDS = {"15m": 900, "1h": 3600, "4h": 14400, "1d": 86400}

LOW_MEMORY = os.getenv("LOW_MEMORY", "0") == "1"

HISTORY_CANDLES = 220 if LOW_MEMORY else 1000          # history fetched for every coin
TRAIN_HISTORY_CANDLES = 600 if LOW_MEMORY else 3000    # deeper history for the most liquid coins (training set)
MAX_CANDLES_IN_MEMORY = 260 if LOW_MEMORY else 3000
TRAIN_TOP_N = 12 if LOW_MEMORY else 60                 # number of most liquid coins used to train the global model

SCAN_INTERVAL_SEC = 300 if LOW_MEMORY else 180         # refresh candles + re-analyse every coin
RETRAIN_INTERVAL_SEC = 3600     # self-training cadence (every closed hourly candle)

HORIZONS = [1, 3, 6, 12, 24]    # forecast horizons (in 1h candles)
CLASS_HORIZON = 6               # main decision horizon (hours) used for buy/sell & self-evaluation
FEE_PCT = 0.1                   # per side, used in backtests

# Stablecoins / fiat / leveraged tokens are excluded from analysis
EXCLUDED_BASES = {
    "USDC", "FDUSD", "TUSD", "BUSD", "DAI", "USDP", "USDD", "PYUSD", "EUR", "EURI", "AEUR",
    "GBP", "TRY", "BRL", "USDS", "USDE", "XUSD", "BFUSD", "RLUSD", "USD1", "UST", "PAXG",
}
EXCLUDED_SUFFIXES = ("UP", "DOWN", "BULL", "BEAR")
