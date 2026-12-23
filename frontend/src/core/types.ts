/**
 * Single Source of Truth (SSOT) core contracts for FELO CRYPTO INTELLIGENCE.
 * Every engine, page, alert, and AI assistant consumes ONLY these unified contracts.
 */
import type { CoinDecision, OrSolution } from '../types';

export type CentralAction =
  | 'BUY'
  | 'HOLD'
  | 'WAIT'
  | 'PARTIAL SELL'
  | 'SELL'
  | 'AVOID'
  | 'NO TRADE'
  | 'SAFE MODE';

export type DecisionStatus = 'ACTIVE' | 'EXPIRED' | 'CANCELLED' | 'SUPERSEDED';
export type DataFreshness = 'LIVE' | 'FRESH' | 'STALE' | 'UNKNOWN';
export type AppLang = 'ar' | 'en';

export interface PriceEntry {
  symbol: string;
  base: string;
  lastPrice: number;
  bid: number | null;
  ask: number | null;
  spreadPct: number | null;
  change24h: number | null;
  quoteVolume: number | null;
  high24h: number | null;
  low24h: number | null;
  exchangeTs: number;
  receivedTs: number;
  snapshotId: string;
  source: 'BINANCE_WS' | 'BINANCE_REST' | 'SNAPSHOT';
  freshness: DataFreshness;
  seq: number;
  status: 'OK' | 'DISCONNECTED' | 'INVALID';
}

export interface PortfolioPosition {
  id: string;
  symbol: string;
  base: string;
  amountUsd: number;
  entryPrice: number;
  qty: number;
  feePaidUsd?: number;
  addedAt: number;
  dismissed?: boolean;
  watched?: boolean;
  costBasisUnknown?: boolean;
  costBasisPartial?: boolean;
  lockedQty?: number;
}

export interface ExecutionRecord {
  id: string;
  type: 'BUY' | 'SELL' | 'PARTIAL_SELL' | 'DEPOSIT' | 'WITHDRAWAL';
  symbol?: string;
  price?: number;
  qty?: number;
  amountUsd: number;
  feeUsd: number;
  realizedPnlUsd?: number;
  signalId?: string;
  timestamp: number;
  note?: string;
  prevHash?: string;
  entryHash?: string;
}

export interface PortfolioState {
  version: number;
  budget: number; // total base capital / cash baseline when no deposits logged
  depositsUsd: number;
  withdrawalsUsd: number;
  positions: PortfolioPosition[];
  executions: ExecutionRecord[];
  watchedSymbols: string[];
  watchlistMigrated?: boolean;
  dismissedSignalIds: string[];
  source?: 'LOCAL_MANUAL' | 'BINANCE_READ_ONLY_LOCAL';
  binanceSyncedAt?: number | null;
  binanceLockedUsd?: number;
  missingCostAssets?: string[];
  binancePermissionsWarning?: string | null;
}

export interface LocalBinanceSyncState {
  bridgeUrl: string;
  autoSync: boolean;
  syncing: boolean;
  connected: boolean;
  lastSyncedAt: number | null;
  lastError: string | null;
  permissionsWarning: string | null;
  lockedUsdt: number;
  usdcQty: number;
  missingCostAssets: string[];
  unpricedCount: number;
  dustCount: number;
}

export interface UnifiedDecision {
  signalId: string;
  decisionVersion: number;
  supersedesSignalId: string | null;
  marketSnapshotId: string;
  portfolioVersion: number;
  strategyVersion: string;
  modelVersion: number | string | null;
  riskConfigVersion: number;
  symbol: string;
  base: string;
  positionId: string | null;
  action: CentralAction;
  actionAr: string;
  actionEn: string;
  currentPrice: number;
  entryLow: number | null;
  entryHigh: number | null;
  maxEntryPrice: number | null;
  stopLoss: number | null;
  tp1: number | null;
  tp2: number | null;
  tp3: number | null;
  recommendedAmountUsd: number;
  recommendedQty: number;
  orderType: 'LIMIT' | 'MARKET_CAUTIOUS' | 'NONE';
  expectedHoldingPeriod: string;
  potentialProfitUsd: number;
  potentialLossUsd: number;
  signalTimestamp: number;
  expirationTimestamp: number;
  status: DecisionStatus;
  reasons: string[];
  failureRisks: string[];
  riskApproved: boolean;
  riskVetoReason: string | null;
  orSolution: OrSolution | null;
  rawDecision: CoinDecision | null;
}

export interface ConsistencyCheck {
  id: string;
  label: string;
  ok: boolean;
  critical: boolean;
  detail: string;
}

export interface ConsistencyReport {
  checkedAt: number;
  totalChecks: number;
  passed: number;
  detected: number;
  resolved: number;
  unresolved: number;
  safeModeTriggered: boolean;
  safeModeReason: string | null;
  checks: ConsistencyCheck[];
}

export interface SystemHealthSnapshot {
  binanceRest: 'OK' | 'DEGRADED' | 'DOWN' | 'UNKNOWN';
  binanceWs: 'OPEN' | 'CONNECTING' | 'CLOSED';
  centralData: 'OK' | 'STALE' | 'EMPTY';
  decisionEngine: 'OK' | 'SAFE_MODE' | 'LOADING';
  riskEngine: 'ACTIVE' | 'VETOING';
  portfolioEngine: 'LOCAL_MANUAL' | 'BINANCE_READ_ONLY_LOCAL' | 'EMPTY';
  aiModels: 'READY' | 'DRIFT_ALERT' | 'UNKNOWN';
  newsFeed: 'OK' | 'STALE' | 'UNKNOWN';
  telegram: 'CONFIGURED' | 'NOT_CONFIGURED';
  storage: 'LOCAL_OK' | 'ERROR';
  monitoring24x7: 'GH_ACTIONS_30M_ONLY';
  lastSuccessfulUpdateSec: number | null;
  errorCount: number;
  contradictionsDetected: number;
  contradictionsResolved: number;
  contradictionsUnresolved: number;
  rejectedByRiskOrGate: number;
  safeModeReason: string | null;
  usdcPeg: number | null;
}

export interface AuditEntry {
  id: string;
  timestamp: number;
  type: 'DECISION' | 'SUPERSEDE' | 'EXECUTION' | 'RISK_VETO' | 'CONSISTENCY_ALERT' | 'SAFE_MODE';
  summary: string;
  signalId?: string;
  decisionVersion?: number;
  prevHash: string;
  entryHash: string;
}
