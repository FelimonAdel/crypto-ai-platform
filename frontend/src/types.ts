// Types mirroring /home/antigravity/crypto-ai/API_CONTRACT.md

export type Signal = 'STRONG_BUY' | 'BUY' | 'HOLD' | 'SELL' | 'STRONG_SELL';
export type Trend = 'UP' | 'DOWN' | 'SIDEWAYS';
export type Interval = '15m' | '1h' | '4h' | '1d';
export const INTERVALS: Interval[] = ['15m', '1h', '4h', '1d'];

export interface Stats {
  total: number;
  analyzed: number;
  gainers: number;
  losers: number;
  buy_signals: number;
  sell_signals: number;
  ws_connected: boolean;
}

export interface CoinRow {
  expected_returns?: Record<string, number | null> | null;
  referencePrice?: number | null;
  exchangeMs?: number;
  symbol: string;
  base: string;
  price: number | null;
  change_24h: number | null;
  high_24h: number | null;
  low_24h: number | null;
  quote_volume: number | null;
  signal: Signal | null;
  score: number | null;
  confidence: number | null;
  prob_up: number | null;
  forecast_24h: number | null;
  rsi: number | null;
  trend: Trend | null;
  atr_pct?: number | null;
  analyzed_at: number | null;
}

export interface Overview {
  updated_at: number;
  stats: Stats;
  coins: CoinRow[];
}

export interface Kline {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface TimeValue {
  time: number;
  value: number;
}

export interface ForecastPoint {
  time: number;
  value: number;
  lower?: number | null;
  upper?: number | null;
}

export type Impact = 'bullish' | 'bearish' | 'neutral';

export interface IndicatorSeries {
  ema20?: TimeValue[];
  ema50?: TimeValue[];
  ema200?: TimeValue[];
  bb_upper?: TimeValue[];
  bb_mid?: TimeValue[];
  bb_lower?: TimeValue[];
  rsi?: TimeValue[];
  macd?: TimeValue[];
  macd_signal?: TimeValue[];
  macd_hist?: TimeValue[];
}

export interface IndicatorLatest {
  rsi?: number | null;
  macd?: number | null;
  macd_signal?: number | null;
  adx?: number | null;
  atr?: number | null;
  atr_pct?: number | null;
  stoch_k?: number | null;
  stoch_d?: number | null;
  ema20?: number | null;
  ema50?: number | null;
  ema200?: number | null;
  volume_ratio?: number | null;
  bb_position?: number | null;
}

export interface TradePlan {
  action?: Signal | string | null;
  entry?: number | null;
  stop_loss?: number | null;
  take_profit_1?: number | null;
  take_profit_2?: number | null;
  risk_reward?: number | null;
}

export interface Analysis {
  symbol: string;
  interval: Interval;
  price: number | null;
  signal: Signal | null;
  score: number | null;
  confidence: number | null;
  prob_up: number | null;
  technical_score: number | null;
  ml_score: number | null;
  weights?: { ml: number; technical: number } | null;
  expected_returns?: Record<string, number | null> | null;
  forecast?: ForecastPoint[] | null;
  indicators?: { series?: IndicatorSeries | null; latest?: IndicatorLatest | null } | null;
  levels?: { support?: number[]; resistance?: number[] } | null;
  patterns?: { time: number; name: string; direction: 'bullish' | 'bearish' }[] | null;
  trade_plan?: TradePlan | null;
  reasons?: { text: string; impact: Impact }[] | null;
  history_markers?: { time: number; type: Signal | string; price?: number | null }[] | null;
  backtest?: { trades?: number | null; win_rate?: number | null; total_return_pct?: number | null } | null;
  model_version?: number | null;
}

export interface SignalRow {
  id: number;
  symbol: string;
  signal: Signal;
  price: number;
  score: number | null;
  confidence: number | null;
  created_at: number;
  outcome_pct: number | null;
  evaluated: boolean;
}

export type AiState = 'idle' | 'training' | 'warming_up' | string;

export interface AiStatus {
  status: AiState;
  model_version: number | null;
  trained_at: number | null;
  next_training_at: number | null;
  training_rows: number | null;
  symbols_used: number | null;
  metrics?: Record<string, number | boolean | null> | null;
  live?: {
    evaluated?: number | null;
    pending?: number | null;
    ml_hit_rate?: number | null;
    tech_hit_rate?: number | null;
    combined_hit_rate?: number | null;
    avg_return_buy?: number | null;
    avg_return_sell?: number | null;
  } | null;
  weights?: { ml: number; technical: number } | null;
  feature_importance?: { feature: string; importance: number }[] | null;
  history?: {
    version: number;
    trained_at: number;
    auc: number | null;
    accuracy: number | null;
    rows: number | null;
    promoted: boolean;
  }[] | null;
  log?: { time: number; message: string }[] | null;
  regime?: {
    code: string;
    label_ar: string;
    btc_adx?: number;
    btc_atr_pct?: number;
    btc_change_1h_pct?: number;
    btc_shock?: boolean;
  } | null;
  meta_learner?: {
    evaluated_votes: number;
    learned_weights: Record<string, number>;
    hit_rates_pct: Record<string, number>;
    sources: Record<string, { wins: number; total: number; hit_rate_pct: number; weight_pct: number }>;
  } | null;
}

export interface Ticker {
  exchangeMs?: number;
  receivedMs?: number;
  source?: 'BINANCE_WS' | 'BINANCE_REST';
  symbol: string;
  price: number;
  change_24h?: number;
  quote_volume?: number;
  high_24h?: number;
  low_24h?: number;
}

export type WsMessage =
  | { type: 'tickers'; data: Ticker[] }
  | { type: 'signal'; data: SignalRow }
  | { type: 'ai'; data: { status: AiState; message?: string } }
  | { type: 'advisor'; data: AdvisorDecision }
  | { type: 'kline'; symbol: string; interval: Interval; data: Kline };

export interface AdvisorItem {
  id: string;
  name: string;
  role: string;
  verdict: 'BUY' | 'SELL' | 'WAIT';
  opinion?: string;
  reason?: string;
}

export interface AdvisorDecision {
  updated_at: number;
  since?: number;
  changed?: boolean;
  action: 'BUY' | 'SELL' | 'WAIT';
  action_ar: string;
  headline: string;
  instruction: string;
  screened_coins: number;
  model_version: number | null;
  fear_greed: string | null;
  reasons: string[];
  symbol: string | null;
  base: string | null;
  price: number | null;
  plan: {
    entry?: number | null;
    stop_loss?: number | null;
    take_profit_1?: number | null;
    take_profit_2?: number | null;
    exit?: number | null;
    next_support?: number | null;
  } | null;
  advisors: AdvisorItem[];
  or_solution?: OrSolution | null;
}

export interface NewsHeadline {
  title: string;
  link: string;
  published_at: number;
  sentiment: 'bullish' | 'bearish' | 'neutral';
  score: number;
  coins?: string[];
  source?: string;
}

export interface OrSourceRow {
  id: string;
  name: string;
  role: string;
  verdict: 'BUY' | 'SELL' | 'WAIT';
  opinion: string;
  score: number;
  weight_pct: number;
  contribution: number;
  why_weight: string;
  summary: string;
}

export interface OrConstraint {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export type OrAction = 'BUY' | 'SELL' | 'HOLD' | 'WAIT' | 'AVOID' | 'NO TRADE';

export interface OrPlainAnswers {
  buy_or_wait: string;
  which_coin: string;
  entry: number | null;
  max_entry: number | null;
  allocation_pct: number;
  take_profit: number | null;
  invalidate_at: number | null;
  exit_protect: string;
  potential_profit_pct: number | null;
  potential_loss_pct: number;
  why_better: string;
  what_could_go_wrong: string;
}

export interface OrSolution {
  method: string;
  strategy_version?: string;
  optimal_action: OrAction;
  optimal_action_ar: string;
  grade?: 'S+' | 'A' | 'B' | 'C';
  grade_label?: string;
  signal_quality_score?: number;
  data_quality_score?: number;
  risk_score?: number;
  estimated_prob_success?: number | null;
  prob_status_ar?: string;
  conviction_pct?: number;
  agree_count?: number;
  total_sources?: number;
  headline: string;
  net_score: number;
  conflict_pct: number;
  conflict_label: string;
  bull_weight_pct: number;
  bear_weight_pct: number;
  utilities: { BUY: number; SELL: number; WAIT: number };
  feasible_actions: ('BUY' | 'SELL' | 'WAIT')[];
  constraints: OrConstraint[];
  sources: OrSourceRow[];
  top_driver: string;
  why: string;
  nomination_reasons?: string[];
  target_pct?: number | null;
  net_target_pct?: number | null;
  min_target_pct?: number;
  cost_model_pct?: number;
  rr_net?: number;
  safe_mode?: boolean;
  quant_summary?: {
    ichimoku?: string | null;
    vp_position?: string | null;
    avwap_above?: boolean | null;
    cvd_bias?: string | null;
    structure?: string | null;
    vol_regime?: string | null;
    trap_blocked?: boolean;
  };
  plain_answers?: OrPlainAnswers;
  news_headlines: NewsHeadline[];
}

export interface AdvisorHistoryItem {
  id: number;
  created_at: number;
  action: 'BUY' | 'SELL';
  symbol: string;
  base: string | null;
  entry: number | null;
  stop_loss: number | null;
  tp1: number | null;
  tp2: number | null;
  headline: string | null;
  status: string;
  closed_at: number | null;
  exit_price: number | null;
  pnl_pct: number | null;
}

export interface AdvisorHistoryResponse {
  items: AdvisorHistoryItem[];
  summary: {
    total: number;
    open: number;
    closed: number;
    wins: number;
    losses: number;
    win_rate_pct: number | null;
    avg_pnl_pct: number | null;
  };
}

export interface TelegramStatus {
  configured: boolean;
}

export interface OptimalGate {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface TimeframeSnap {
  trend: Trend;
  score: number;
  rsi: number | null;
}

export interface OptimalCandidate {
  symbol: string;
  base: string;
  direction: 'BUY' | 'SELL';
  signal: Signal | null;
  price: number;
  change_24h: number | null;
  quote_volume: number | null;
  conviction_index: number;
  gates_passed: number;
  gates_total: number;
  gates: OptimalGate[];
  timeframes: Record<Interval, TimeframeSnap>;
  prob_up: number | null;
  score: number | null;
  confidence: number | null;
  ml_score: number | null;
  technical_score: number | null;
  expected_returns?: Record<string, number | null> | null;
  trade_plan?: TradePlan | null;
  backtest?: { trades?: number | null; win_rate?: number | null; total_return_pct?: number | null } | null;
  reasons?: { text: string; impact: Impact }[] | null;
  model_version?: number | null;
}

export interface OptimalResponse {
  updated_at: number;
  screened_coins: number;
  model_version: number | null;
  ai_status: AiState;
  verdict: 'OPTIMAL_BUY' | 'MARKET_DEFENSIVE' | 'WAIT_NO_TRADE';
  headline: string;
  buy_qualified: boolean;
  optimal_buy: OptimalCandidate | null;
  runner_up_buys: OptimalCandidate[];
  optimal_sell: OptimalCandidate | null;
  risk_notice: string;
}

export interface WhaleData {
  available: boolean;
  whale_long_pct?: number;
  whale_short_pct?: number;
  whale_ratio?: number;
  retail_long_pct?: number | null;
  taker_buy_sell_ratio?: number | null;
  funding_rate_pct?: number | null;
}

export interface FearGreed {
  value: number;
  classification: string;
  label_ar: string;
  specialist_note: string;
}

export interface ExpertSchool {
  id: string;
  name: string;
  role: string;
  verdict: 'BUY' | 'SELL' | 'WAIT';
  opinion?: string;
  score: number;
  summary: string;
  points: string[];
}

export interface MarketPulse {
  fear_greed: FearGreed;
  btc_whales: WhaleData;
  breadth: {
    analyzed: number;
    up_trend_pct: number;
    avg_rsi: number | null;
  };
}

export interface CoinDecision {
  book?: import('./edge/depth').OrderBookShield;
  scannedAt?: number;
  heldAtScan?: boolean;
  scanSnapshot?: string;
  final?: {
    action: OrAction;
    action_ar: string;
    line: string;
    backed_by: string[];
  };
  or_solution?: OrSolution | null;
  symbol: string;
  base: string;
  price: number;
  change_24h: number | null;
  quote_volume: number | null;
  action: Signal;
  consensus_score: number;
  confidence: number | null;
  prob_up: number | null;
  expected_returns?: Record<string, number | null> | null;
  headline: string;
  advice: string;
  votes: { buy: number; sell: number; wait: number; total: number };
  schools: ExpertSchool[];
  whales: WhaleData;
  fear_greed: FearGreed;
  timeframes: Record<Interval, TimeframeSnap>;
  trade_plan?: TradePlan | null;
  levels?: { support?: number[]; resistance?: number[] } | null;
  backtest?: { trades?: number | null; win_rate?: number | null; total_return_pct?: number | null } | null;
  model_version?: number | null;
}

export interface MacroPayload {
  btc_dom: number | null;
  eth_dom: number | null;
  total_mcap_usd: number | null;
  mcap_change_24h_pct: number | null;
  alt_season_note: string | null;
  fx_rates: Record<string, number>;
  updated_at?: number;
}

export interface BacktestSummary {
  trades: number;
  win_rate_pct: number;
  ci95_low_pct: number;
  ci95_high_pct: number;
  profit_factor: number;
  sharpe: number;
  sortino: number;
  calmar: number;
  max_drawdown_pct: number;
  expected_value_pct: number;
  avg_win_pct: number;
  avg_loss_pct: number;
  net_return_pct: number;
}

export interface BacktestReport {
  strategy: string;
  cost_model_pct: number;
  horizon_hours: number;
  overall: BacktestSummary;
  by_regime: Record<string, BacktestSummary>;
  approved_for_live: boolean;
}
