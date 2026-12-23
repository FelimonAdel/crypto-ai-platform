/**
 * CentralBrainProvider — THE SINGLE SOURCE OF TRUTH for FELO CRYPTO INTELLIGENCE.
 *
 * Unifies:
 *   1. Unified Market Data Engine (monotonic Binance prices, snapshotId, freshness, USDC peg)
 *   2. Unified Portfolio Intelligence Engine (Decimal math, deposits/withdrawals separated, versioned)
 *   3. Independent Risk Engine Gate (unbypassable veto, Spot-only, exposure/cash caps)
 *   4. Central Decision Engine + Best Personal Action Ranker (1 approved decision per coin + 1 primary)
 *   5. Unified Signal Registry (Signal ID, Decision Version, Superseding, Expiration, SHA-256 Audit Trail)
 *   6. Global Consistency Validator (20 automated invariants -> SAFE MODE on critical failure)
 *   7. System Health Monitor + Cross-Tab Sync + Bilingual Toggle (ar / en)
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation } from 'react-router-dom';
import { api, EDGE_MODE } from '../api';
import { freshness, usable } from '../live/quotes';
import { edgeDecision } from '../edge/engine';
import { computeCoinForecasts } from '../edge/forecasts';
import { DEFAULT_RISK_CONFIG, computePositionSize, type RiskConfig } from '../edge/risk';
import { loadSnapshot } from '../edge/engine';
import { useLive, useTickers } from '../live/LiveContext';
import type { AiStatus, CoinDecision, CoinRow, MacroPayload } from '../types';
import { DEFAULT_LOCAL_BRIDGE, normalizeLoopbackBridgeUrl } from './localBridge';
import { validateGlobalConsistency } from './consistencyValidator';
import { calcSpotPnl, roundDec } from './decimal';
import { appendAuditEntry, loadAuditTrail, makeSignalId, nextDecisionVersion, reconcileDecisionRegistry } from './decisionRegistry';
import { eventBus } from './eventBus';
import type {
  AppLang,
  AuditEntry,
  CentralAction,
  ConsistencyReport,
  ExecutionRecord,
  LocalBinanceSyncState,
  PortfolioPosition,
  PortfolioState,
  PriceEntry,
  SystemHealthSnapshot,
  UnifiedDecision,
} from './types';

const PORTFOLIO_KEY = 'crypto_ai_portfolio_v1';
const RISK_KEY = 'felo_risk_config_v1';
const RISK_VER_KEY = 'felo_risk_version_v1';
const LANG_KEY = 'felo_lang_v1';
const LOCAL_BRIDGE_URL_KEY = 'felo_local_bridge_url_v1';
const LOCAL_BRIDGE_AUTO_KEY = 'felo_local_bridge_autosync_v1';

const ACTION_LABELS: Record<CentralAction, { ar: string; en: string }> = {
  BUY: { ar: 'اشتري', en: 'BUY' },
  HOLD: { ar: 'احتفظ بعملتك', en: 'HOLD' },
  WAIT: { ar: 'انتظر (كاش USDT)', en: 'WAIT' },
  'PARTIAL SELL': { ar: 'بيع جزء من المركز', en: 'PARTIAL SELL' },
  SELL: { ar: 'اخرج / بيع', en: 'SELL' },
  AVOID: { ar: 'تجنّب العملة', en: 'AVOID' },
  'NO TRADE': { ar: 'لا تتداول الآن', en: 'NO TRADE' },
  'SAFE MODE': { ar: 'وضع الأمان (SAFE MODE)', en: 'SAFE MODE' },
};

function initialWatchlist(): string[] {
  try {
    const legacy = JSON.parse(localStorage.getItem('crypto_ai_watchlist_v1') ?? 'null');
    if (Array.isArray(legacy)) return legacy.filter(s => typeof s === 'string').slice(0,20);
  } catch { /* use initial list */ }
  return ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT'];
}

function loadPortfolio(): PortfolioState {
  try {
    const raw = localStorage.getItem(PORTFOLIO_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (p && typeof p === 'object') {
        const positions: PortfolioPosition[] = Array.isArray(p.positions)
          ? p.positions.map((x: Partial<PortfolioPosition>) => {
              const amt = Number(x.amountUsd ?? 0);
              const ep = Number(x.entryPrice ?? 0);
              return {
                id: String(x.id ?? `${x.symbol}_${Date.now()}`),
                symbol: String(x.symbol ?? '').toUpperCase(),
                base: String(x.base ?? String(x.symbol ?? '').replace(/USDT$/, '')).toUpperCase(),
                amountUsd: amt,
                entryPrice: ep,
                qty: typeof x.qty === 'number' && x.qty > 0 ? x.qty : ep > 0 ? roundDec(amt / ep, 8) : 0,
                feePaidUsd: typeof x.feePaidUsd === 'number' ? x.feePaidUsd : 0,
                addedAt: typeof x.addedAt === 'number' ? x.addedAt : Math.floor(Date.now() / 1000),
                dismissed: Boolean(x.dismissed),
                watched: Boolean(x.watched),
                costBasisUnknown: Boolean(x.costBasisUnknown),
                costBasisPartial: Boolean(x.costBasisPartial),
                lockedQty: typeof x.lockedQty === 'number' ? x.lockedQty : 0,
              };
            }).filter((x: PortfolioPosition) => x.symbol && x.amountUsd > 0 && x.entryPrice > 0)
          : [];
        return {
          version: typeof p.version === 'number' && p.version >= 1 ? p.version : 1,
          budget: typeof p.budget === 'number' && p.budget >= 0 ? p.budget : 1000,
          depositsUsd: typeof p.depositsUsd === 'number' && p.depositsUsd >= 0 ? p.depositsUsd : 0,
          withdrawalsUsd: typeof p.withdrawalsUsd === 'number' && p.withdrawalsUsd >= 0 ? p.withdrawalsUsd : 0,
          positions,
          executions: Array.isArray(p.executions) ? p.executions : [],
          watchedSymbols: p.watchlistMigrated ? p.watchedSymbols ?? [] :
            [...new Set<string>([...(p.watchedSymbols ?? []), ...initialWatchlist()])].slice(0, 20),
          watchlistMigrated: true,
          dismissedSignalIds: Array.isArray(p.dismissedSignalIds) ? p.dismissedSignalIds : [],
          source: p.source === 'BINANCE_READ_ONLY_LOCAL' ? 'BINANCE_READ_ONLY_LOCAL' : 'LOCAL_MANUAL',
          binanceSyncedAt: typeof p.binanceSyncedAt === 'number' ? p.binanceSyncedAt : null,
          binanceLockedUsd: typeof p.binanceLockedUsd === 'number' ? p.binanceLockedUsd : 0,
          missingCostAssets: Array.isArray(p.missingCostAssets) ? p.missingCostAssets : [],
          binancePermissionsWarning: typeof p.binancePermissionsWarning === 'string' ? p.binancePermissionsWarning : null,
        };
      }
    }
  } catch {
    /* ignore */
  }
  return {
    version: 1,
    budget: 0,
    depositsUsd: 0,
    withdrawalsUsd: 0,
    positions: [],
    executions: [],
    watchedSymbols: initialWatchlist(), watchlistMigrated: true,
    dismissedSignalIds: [],
  };
}

function loadRisk(): { config: RiskConfig; version: number } {
  let config = DEFAULT_RISK_CONFIG;
  let version = 1;
  try {
    const raw = localStorage.getItem(RISK_KEY);
    if (raw) config = { ...DEFAULT_RISK_CONFIG, ...JSON.parse(raw) };
    const v = Number(localStorage.getItem(RISK_VER_KEY) || '1');
    if (Number.isFinite(v) && v >= 1) version = v;
  } catch {
    /* ignore */
  }
  return { config, version };
}

export interface PortfolioSummary {
  totalEquityUsd: number;
  cashUsd: number;
  investedUsd: number;
  currentCryptoValUsd: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  totalPnlUsd: number;
  totalPnlPct: number;
  totalFeesUsd: number;
  exposurePct: number;
  positionViews: Array<
    PortfolioPosition & {
      currentPrice: number;
      pnl: ReturnType<typeof calcSpotPnl>;
      centralDecision: UnifiedDecision | null;
    }
  >;
}

export interface ScanStats {
  totalPairs: number;
  liquidEligible: number;
  excludedIlliquid: number;
  excludedSynthetic: number;
  deepScanned: number;
  activeScanning: boolean;
  scanDone: number;
  scanTotal: number;
}

export interface CentralBrainContextValue {
  lang: AppLang;
  setLang: (l: AppLang) => void;
  snapshotId: string;
  generatedAt: number | null;
  coins: CoinRow[];
  prices: Record<string, PriceEntry>;
  macro: MacroPayload | null;
  aiStatus: AiStatus | null;
  newsSummary: string | null;
  telegramConfigured: boolean;
  usdcPeg: number | null;

  portfolio: PortfolioState;
  portfolioSummary: PortfolioSummary;
  setBudget: (budget: number) => void;
  recordDeposit: (amountUsd: number, note?: string) => void;
  recordWithdrawal: (amountUsd: number, note?: string) => void;
  addPosition: (pos: { symbol: string; base: string; amountUsd: number; entryPrice: number; feePaidUsd?: number; signalId?: string; note?: string }) => void;
  updatePositionEntryPrice: (positionId: string, entryPrice: number) => void;
  executePartialSell: (positionId: string, sellFraction: number, executedPrice: number, feeUsd?: number, signalId?: string) => void;
  removePosition: (id: string, executedPrice?: number, feeUsd?: number, signalId?: string) => void;
  clearAllPositions: () => void;
  toggleWatchSymbol: (symbol: string) => void;
  dismissSignal: (signalId: string) => void;

  localBinance: LocalBinanceSyncState;
  setLocalBridgeUrl: (url: string) => boolean;
  setLocalAutoSync: (on: boolean) => void;
  syncLocalBinance: (refresh?: boolean) => Promise<{ ok: boolean; message: string }>;
  disconnectLocalBinance: () => Promise<void>;

  riskConfig: RiskConfig;
  riskConfigVersion: number;
  updateRiskConfig: <K extends keyof RiskConfig>(key: K, val: RiskConfig[K]) => void;
  resetRiskConfig: () => void;

  decisions: Record<string, UnifiedDecision>;
  primaryDecision: UnifiedDecision | null;
  scanStats: ScanStats;
  reevaluateNow: () => void;

  consistency: ConsistencyReport;
  health: SystemHealthSnapshot;
  auditTrail: AuditEntry[];
}

const CentralBrainCtx = createContext<CentralBrainContextValue | null>(null);

export function CentralBrainProvider({ children }: { children: ReactNode }) {
  const { conn, rest } = useLive();
  const { pathname, search } = useLocation();
  const encodedPair = pathname.match(/^\/coin\/([^/]+)$/)?.[1] ?? new URLSearchParams(search).get('pair') ?? 'BTCUSDT';
  let pair = encodedPair;
  try { pair = decodeURIComponent(encodedPair).toUpperCase(); } catch { pair = 'BTCUSDT'; }
  const [clock, setClock] = useState(Date.now);
  const [scanCycle, setScanCycle] = useState(0);
  const [cloudVeto, setCloudVeto] = useState(false);
  useEffect(() => {
    const clockTimer = window.setInterval(() => setClock(Date.now()), 4_000);
    const refresh = () => { if (!document.hidden) setScanCycle(i => i + 1); };
    const timer = window.setInterval(refresh, 180_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer); clearInterval(clockTimer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  const wsTickers = useTickers();

  const [lang, setLangState] = useState<AppLang>(() => {
    try {
      return (localStorage.getItem(LANG_KEY) as AppLang) === 'en' ? 'en' : 'ar';
    } catch {
      return 'ar';
    }
  });
  const [portfolio, setPortfolio] = useState<PortfolioState>(loadPortfolio);
  const [bridgeUrl, setBridgeUrlState] = useState<string>(() => {
    try {
      return normalizeLoopbackBridgeUrl(localStorage.getItem(LOCAL_BRIDGE_URL_KEY) || '') ?? DEFAULT_LOCAL_BRIDGE;
    } catch {
      return DEFAULT_LOCAL_BRIDGE;
    }
  });
  const [autoSync, setAutoSyncState] = useState<boolean>(() => {
    try {
      return localStorage.getItem(LOCAL_BRIDGE_AUTO_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [syncMeta, setSyncMeta] = useState<{
    syncing: boolean;
    lastError: string | null;
    usdcQty: number;
    unpricedCount: number;
    dustCount: number;
  }>({ syncing: false, lastError: null, usdcQty: 0, unpricedCount: 0, dustCount: 0 });
  const [riskState, setRiskState] = useState(loadRisk);
  const [baseCoins, setBaseCoins] = useState<CoinRow[]>([]);
  const [snapshotId, setSnapshotId] = useState<string>('SNAP-INIT');
  const [generatedAt, setGeneratedAt] = useState<number | null>(null);
  const [macro, setMacro] = useState<MacroPayload | null>(null);
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);
  const [newsSummary, setNewsSummary] = useState<string | null>(null);
  const [telegramConfigured, setTelegramConfigured] = useState(false);
  const [overviewStatus, setRestStatus] = useState<'OK' | 'DEGRADED' | 'DOWN' | 'UNKNOWN'>('UNKNOWN');
  const [errorCount, setErrorCount] = useState(0);
  const resolvedContradictions = 0;

  const [reevalTick, setReevalTick] = useState(0);
  const [rawDecisionsMap, setRawDecisionsMap] = useState<Record<string, CoinDecision>>({});
  const previousDecisions = useRef<Record<string, UnifiedDecision>>({});
  const [scanProgress, setScanProgress] = useState({ done: 0, total: 0, active: false });
  const [auditTrail, setAuditTrail] = useState<AuditEntry[]>(loadAuditTrail);

  const priceSeqRef = useRef(0);
  const priceStoreRef = useRef<Record<string, PriceEntry>>({});
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Apply RTL/LTR direction on document root when language toggles
  const setLang = useCallback((next: AppLang) => {
    setLangState(next);
    try {
      localStorage.setItem(LANG_KEY, next);
      document.documentElement.dir = next === 'ar' ? 'rtl' : 'ltr';
      document.documentElement.lang = next;
    } catch {
      /* ignore */
    }
    eventBus.emit('LANG_CHANGED', { lang: next });
  }, []);

  useEffect(() => {
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = lang;
  }, [lang]);

  // Persist unified portfolio & risk state + broadcast across tabs
  useEffect(() => {
    try {
      localStorage.setItem(PORTFOLIO_KEY, JSON.stringify(portfolio));
    } catch {
      /* ignore */
    }
  }, [portfolio]);

  useEffect(() => {
    try {
      localStorage.setItem(RISK_KEY, JSON.stringify(riskState.config));
      localStorage.setItem(RISK_VER_KEY, String(riskState.version));
    } catch {
      /* ignore */
    }
  }, [riskState]);

  // Cross-tab storage sync listener (prevents multi-tab inconsistency!)
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === PORTFOLIO_KEY && e.newValue) setPortfolio(loadPortfolio());
      if (e.key === RISK_KEY && e.newValue) setRiskState(loadRisk());
      if (e.key === LANG_KEY && (e.newValue === 'ar' || e.newValue === 'en')) setLangState(e.newValue);
    };
    window.addEventListener('storage', onStorage);
    const unsubReeval = eventBus.on('REEVALUATE_REQUESTED', () => setReevalTick((x) => x + 1));
    return () => {
      window.removeEventListener('storage', onStorage);
      unsubReeval();
    };
  }, []);

  // Fetch central overview + snapshot metadata periodically
  const fetchCentralData = useCallback(async () => {
    try {
      const [ov, snap, ai] = await Promise.all([api.overview(), loadSnapshot(), api.aiStatus()]);
      if (!mountedRef.current) return;
      if (ov?.coins?.length) setBaseCoins(ov.coins);
      const gen = EDGE_MODE ? snap?.generated_at ?? null : ov?.updated_at ?? null;
      setCloudVeto(!!(EDGE_MODE && snap?.consistency_report?.safe_mode_required));
      setGeneratedAt(gen);
      setSnapshotId(gen ? `SNAP-${gen}` : 'REST');
      setAiStatus(ai ?? snap?.ai_status ?? null);
      const snapExtra = snap as unknown as { macro?: MacroPayload; news?: { summary?: string }; telegram?: { configured?: boolean } } | null;
      if (snapExtra?.macro) setMacro(snapExtra.macro);
      if (snapExtra?.news?.summary) setNewsSummary(snapExtra.news.summary);
      setTelegramConfigured(Boolean(snapExtra?.telegram?.configured));
      setRestStatus('OK');
    } catch {
      if (!mountedRef.current) return;
      setErrorCount((c) => c + 1);
      setRestStatus('DEGRADED');
    }
  }, []);

  useEffect(() => {
    void fetchCentralData();
    const id = window.setInterval(() => void fetchCentralData(), 60_000);
    return () => window.clearInterval(id);
  }, [fetchCentralData, reevalTick]);

  // Unified Monotonic Market Data Store (NEVER lets older timestamps overwrite newer ticks!)
  const { prices, coins, usdcPeg } = useMemo(() => {
    const nowSec = Math.floor(Date.now() / 1000);
    const store = { ...priceStoreRef.current };
    for (const c of baseCoins) {
      const existing = store[c.symbol];
      const ts = c.exchangeMs ? c.exchangeMs / 1000 : generatedAt ?? 0;
      if (existing && existing.exchangeTs >= ts) continue;
      if (typeof c.price !== 'number' || !Number.isFinite(c.price) || c.price <= 0) continue;
      store[c.symbol] = {
        symbol: c.symbol, base: c.base, lastPrice: c.price, bid: null, ask: null, spreadPct: null,
        change24h: c.change_24h, quoteVolume: c.quote_volume, high24h: c.high_24h, low24h: c.low_24h,
        exchangeTs: ts, receivedTs: nowSec, snapshotId, source: 'SNAPSHOT',
        freshness: 'STALE', seq: ++priceSeqRef.current, status: 'DISCONNECTED',
      };
    }
    for (const [sym, t] of Object.entries(wsTickers)) {
      if (!Number.isFinite(t.price) || t.price <= 0 || !t.exchangeMs || !t.source) continue;
      const existing = store[sym];
      const ts = t.exchangeMs / 1000;
      if (existing && (existing.exchangeTs > ts || (existing.exchangeTs === ts && existing.source !== 'SNAPSHOT'))) continue;
      store[sym] = {
        symbol: sym, base: existing?.base ?? sym.replace(/USDT$/, ''), lastPrice: t.price,
        bid: null, ask: null, spreadPct: null, change24h: t.change_24h ?? existing?.change24h ?? null,
        quoteVolume: t.quote_volume ?? existing?.quoteVolume ?? null,
        high24h: t.high_24h ?? existing?.high24h ?? null, low24h: t.low_24h ?? existing?.low24h ?? null,
        exchangeTs: ts, receivedTs: (t.receivedMs ?? t.exchangeMs) / 1000, snapshotId,
        source: t.source, freshness: 'UNKNOWN', seq: ++priceSeqRef.current, status: 'OK',
      };
    }
    for (const [symbol, p] of Object.entries(store)) {
      const age = freshness(p.source, nowSec - p.exchangeTs);
      if (p.freshness !== age) store[symbol] = { ...p, freshness: age,
        status: age === 'LIVE' || age === 'FRESH' ? 'OK' : 'DISCONNECTED' };
    }
    priceStoreRef.current = store;

    const mergedCoins = baseCoins.map((c) => {
      const pe = store[c.symbol];
      if (!pe) return c;
      return {
        ...c,
        referencePrice: c.referencePrice ?? c.price,
        price: pe.lastPrice,
        low_24h: pe.low24h, high_24h: pe.high24h,
        change_24h: pe.change24h ?? c.change_24h,
        quote_volume: pe.quoteVolume ?? c.quote_volume,
      };
    });
    const peg = store.USDCUSDT?.lastPrice ?? null;
    return { prices: store, coins: mergedCoins, usdcPeg: peg };
  }, [baseCoins, wsTickers, generatedAt, snapshotId, clock]);

  // Unified Portfolio Summary (Decimal arithmetic — exact same figure on EVERY page!)
  const portfolioSummary = useMemo<PortfolioSummary>(() => {
    const invested = roundDec(portfolio.positions.reduce((s, p) => s + p.amountUsd, 0), 2);
    const realized = roundDec(
      portfolio.executions.reduce((s, e) => s + (typeof e.realizedPnlUsd === 'number' ? e.realizedPnlUsd : 0), 0),
      2,
    );
    const totalFees = roundDec(portfolio.executions.reduce((s, e) => s + (e.feeUsd ?? 0), 0), 4);
    const netFlows = portfolio.depositsUsd - portfolio.withdrawalsUsd;
    const baseCap = Math.max(0, portfolio.budget + netFlows + realized);
    const cashUsd = Math.max(0, roundDec(baseCap - invested, 2));

    let curCryptoVal = 0;
    let unreal = 0;
    const positionViews = portfolio.positions.map((p) => {
      const currentPrice = prices[p.symbol]?.lastPrice ?? p.entryPrice;
      const paidPct = p.feePaidUsd == null ? riskState.config.feeRoundTripPct/2 : 100*p.feePaidUsd/p.amountUsd;
      const pnl = calcSpotPnl(p.amountUsd, p.entryPrice, currentPrice, paidPct + riskState.config.feeRoundTripPct/2, riskState.config.slippageRoundTripPct);
      curCryptoVal += pnl.netValueUsd;
      unreal += pnl.netPnlUsd;
      return {
        ...p,
        currentPrice,
        pnl,
        centralDecision: null,
      };
    });
    curCryptoVal = roundDec(curCryptoVal, 2);
    unreal = roundDec(unreal, 2);
    const totalEquityUsd = roundDec(cashUsd + curCryptoVal, 2);
    const totalPnlUsd = roundDec(realized + unreal, 2);
    const denom = Math.max(portfolio.budget + netFlows, 1);
    const totalPnlPct = portfolio.budget + netFlows > 0 ? roundDec((totalPnlUsd / denom) * 100, 2) : 0;
    const exposurePct = totalEquityUsd > 0 ? roundDec((curCryptoVal / totalEquityUsd) * 100, 1) : 0;

    return {
      totalEquityUsd,
      cashUsd,
      investedUsd: invested,
      currentCryptoValUsd: curCryptoVal,
      realizedPnlUsd: realized,
      unrealizedPnlUsd: unreal,
      totalPnlUsd,
      totalPnlPct,
      totalFeesUsd: totalFees,
      exposurePct,
      positionViews,
    };
  }, [portfolio, prices, riskState.config]);

  // Dynamic Universe Funnel -> Batched Deep OR v4 scan (held positions + liquid top edge candidates)
  const { scanSymbols, scanStatsBase } = useMemo(() => {
    const held = portfolio.positions.map((p) => p.symbol);
    const watched = portfolio.watchedSymbols;
    let excludedSyn = 0;
    let excludedIlliq = 0;
    const liquid: Array<CoinRow & { fc: ReturnType<typeof computeCoinForecasts> }> = [];
    for (const c of baseCoins) {
      if (/(UP|DOWN|BULL|BEAR)$/.test(c.base || '') || /^(USDC|FDUSD|TUSD|BUSD|DAI|USDP|USDD|PYUSD|EUR|XUSD|USDE|RLUSD|USD1)/.test(c.symbol)) {
        excludedSyn++;
        continue;
      }
      if ((c.quote_volume ?? 0) < riskState.config.minLiquidityUsd) {
        excludedIlliq++;
        continue;
      }
      liquid.push({ ...c, fc: computeCoinForecasts(c) });
    }
    const edgeScore = (c: CoinRow & { fc: ReturnType<typeof computeCoinForecasts> }) => {
      const atrPct = typeof c.atr_pct === 'number' ? c.atr_pct * 100 : 1.2;
      const buyBias = c.fc.actionGroup === 'BUY' ? 40 : c.fc.actionGroup === 'WAIT' ? 10 : -20;
      const volFit = atrPct >= 0.6 && atrPct <= 4.0 ? 20 : atrPct > 4.0 ? -15 : 0;
      return buyBias + volFit + c.fc.optimalPct * 0.5 + (c.score ?? 0) * 0.4;
    };
    const buyCands = [...liquid].sort((a, b) => edgeScore(b) - edgeScore(a)).slice(0, 8).map((c) => c.symbol);
    const sellCands = [...liquid].filter((c) => c.fc.actionGroup === 'SELL').sort((a, b) => b.fc.optimalPct - a.fc.optimalPct).slice(0, 3).map((c) => c.symbol);
    const requested = baseCoins.find(c => c.symbol === pair)?.symbol;
    const merged = [...new Set([...(requested ? [requested] : []), ...held, ...watched.slice(0, 5), ...buyCands, ...sellCands])]
      .filter(s => baseCoins.some(c => c.symbol === s)).slice(0, 16);
    return {
      scanSymbols: merged,
      scanStatsBase: {
        totalPairs: baseCoins.length,
        liquidEligible: liquid.length,
        excludedIlliquid: excludedIlliq,
        excludedSynthetic: excludedSyn,
      },
    };
  }, [baseCoins, pair, portfolio.positions, portfolio.watchedSymbols, riskState.config.minLiquidityUsd]);

  const scanKey = scanSymbols.join(',');
  const heldKey = portfolio.positions.map(p => p.symbol).sort().join(',');
  useEffect(() => {
    if (!scanKey) return;
    let alive = true;
    const syms = scanKey.split(',').filter(Boolean);
    const held = new Set(heldKey.split(','));
    setRawDecisionsMap(prev => Object.fromEntries(Object.entries(prev).filter(([sym, d]) =>
      syms.includes(sym) && d.heldAtScan === held.has(sym) && d.scanSnapshot === snapshotId)));
    setScanProgress({ done: 0, total: syms.length, active: true });
    (async () => {
      let done = 0;
      for (let i = 0; i < syms.length;) {
        if (!alive) break;
        // Resolve the selected pair before background work competes for sockets.
        const batch = syms.slice(i, i + (i === 0 ? 1 : 2));
        i += batch.length;
        const res = await Promise.allSettled(
          batch.map((s) => EDGE_MODE ? edgeDecision(s, { isHeld: held.has(s) }) : api.decision(s)),
        );
        if (!alive) break;
        const next: Record<string, CoinDecision> = {};
        res.forEach((r, idx) => {
          if (r.status === 'fulfilled' && r.value?.or_solution) {
            next[batch[idx]] = { ...r.value, scannedAt: Date.now() / 1000, heldAtScan: held.has(batch[idx]), scanSnapshot: snapshotId };
          }
        });
        done += batch.length;
        if (Object.keys(next).length) setRawDecisionsMap((prev) => ({ ...prev, ...next }));
        setScanProgress({ done, total: syms.length, active: done < syms.length });
      }
      if (alive) setScanProgress((p) => ({ ...p, active: false }));
    })();
    return () => {
      alive = false;
    };
  }, [scanKey, heldKey, reevalTick, scanCycle, snapshotId]);

  // Central Decision Engine: converts raw OR v4 output + Risk Gate + Portfolio Constraints -> UnifiedDecision
  const modelDrift = Boolean(aiStatus?.metrics?.drift_alert);
  const btcShock =
    Boolean(aiStatus?.regime?.btc_shock) ||
    (typeof aiStatus?.regime?.btc_change_1h_pct === 'number' && aiStatus.regime.btc_change_1h_pct <= -1.4);

  const { currentRegistry, rejectedCount, revision } = useMemo(() => {
    const entries = Object.entries(rawDecisionsMap);
    const nowSec = Math.floor(Date.now() / 1000);
    const heldMap = new Map(portfolio.positions.map((p) => [p.symbol, p]));
    let rejCount = 0;
    const supersededNotes: Array<{ summary: string; sigId: string; ver: number }> = [];

    const prev = previousDecisions.current;
    let current: Record<string,UnifiedDecision> = {};
      for (const [sym, dec] of entries) {
        const orSol = dec.or_solution;
        if (!orSol) continue;
        const held = heldMap.get(sym) ?? null;
        const livePrice = prices[sym]?.lastPrice ?? dec.price;
        const tp = dec.trade_plan ?? {};
        const stopLoss = typeof tp.stop_loss === 'number' ? tp.stop_loss : roundDec(livePrice * 0.97, 8);
        const tp1 = typeof tp.take_profit_1 === 'number' ? tp.take_profit_1 : roundDec(livePrice * 1.03, 8);
        const tp2 = typeof tp.take_profit_2 === 'number' ? tp.take_profit_2 : roundDec(livePrice * 1.05, 8);
        const tp3 = roundDec(tp2 + Math.max(0, tp2 - tp1) * 0.5, 8);

        let action: CentralAction =
          orSol.optimal_action === 'BUY'
            ? 'BUY'
            : orSol.optimal_action === 'SELL'
              ? held
                ? 'SELL'
                : 'AVOID'
              : orSol.optimal_action === 'HOLD'
                ? held
                  ? 'HOLD'
                  : 'WAIT'
                : orSol.optimal_action === 'AVOID'
                  ? 'AVOID'
                  : orSol.optimal_action === 'NO TRADE'
                    ? 'NO TRADE'
                    : 'WAIT';

        // Check partial profit taking opportunity on held positions (+5% unrealized + weak momentum)
        if (held && action === 'HOLD' && portfolio.positions.filter(p=>p.symbol===sym).length === 1) {
          const pnl = calcSpotPnl(held.amountUsd, held.entryPrice, livePrice, riskState.config.feeRoundTripPct, riskState.config.slippageRoundTripPct);
          if (pnl.netPnlPct >= 5.0) {
            action = 'PARTIAL SELL';
          }
        }

        // Unbypassable Risk Engine Gate
        let riskApproved = true;
        let riskVetoReason: string | null = null;
        let recAmount = 0;
        let recQty = 0;

        if (!usable(prices[sym]) || !dec.scannedAt || nowSec - dec.scannedAt > 300 ||
            !generatedAt || nowSec - generatedAt > 7200 || generatedAt > nowSec + 30 || cloudVeto || dec.scanSnapshot !== snapshotId ||
            dec.heldAtScan !== !!held) {
          action = 'SAFE MODE';
          riskApproved = false;
          riskVetoReason = !usable(prices[sym]) ? 'في انتظار سعر حديث من Binance' :
            cloudVeto ? 'فحص اتساق التحليل لم ينجح' : 'التحليل محتاج تحديث قبل إصدار قرار جديد';
          rejCount++;
        } else if (btcShock || modelDrift) {
          action = 'SAFE MODE';
          riskApproved = false;
          riskVetoReason = btcShock
            ? 'صدمة هبوط BTC حادة (> -1.4% / ساعة)'
            : 'انجراف في نموذج الذكاء الاصطناعي (drift_alert)';
          rejCount++;
        } else if (action === 'BUY') {
          if ((prices[sym]?.quoteVolume ?? 0) < riskState.config.minLiquidityUsd ||
              !dec.book?.available && EDGE_MODE || (dec.book?.spreadPct ?? 0) > riskState.config.maxSpreadPct ||
              (orSol.plain_answers?.max_entry && livePrice > orSol.plain_answers.max_entry)) {
            action = 'WAIT';
            riskApproved = false;
            riskVetoReason = 'السعر أو السيولة أو دفتر الأوامر خارج شروط الدخول';
            rejCount++;
          } else if (portfolioSummary.cashUsd < 10) {
            action = 'WAIT';
            riskApproved = false;
            riskVetoReason = `السيولة المتاحة غير كافية ($${portfolioSummary.cashUsd.toFixed(2)})`;
            rejCount++;
          } else {
            const sizing = computePositionSize(portfolioSummary.totalEquityUsd, livePrice, stopLoss, riskState.config);
            if (!sizing.valid || !sizing.notionalUsd) {
              action = 'WAIT';
              riskApproved = false;
              riskVetoReason = sizing.reason ?? 'فشل حساب حجم الصفقة الآمن';
              rejCount++;
            } else {
              const existingValue = portfolio.positions.filter(p => p.symbol === sym).reduce((sum,p) => sum + p.qty * livePrice, 0);
              const remaining = portfolioSummary.totalEquityUsd * riskState.config.maxExposurePerAssetPct / 100 - existingValue;
              recAmount = roundDec(Math.max(0, Math.min(remaining, sizing.notionalUsd, portfolioSummary.cashUsd)), 2);
              recQty = roundDec(recAmount / livePrice, 8);
              if (recAmount < 10) {
                action = 'WAIT';
                riskApproved = false;
                riskVetoReason = 'الحجم المقترح أقل من الحد الأدنى للتنفيذ الآمن ($10)';
                rejCount++;
              }
            }
          }
        }

        // Sanity geometry guard: never publish broken BUY SL/TP levels
        if (action === 'BUY' && !(stopLoss > 0 && stopLoss < livePrice && tp1 > livePrice && tp2 >= tp1)) {
          action = 'SAFE MODE';
          riskApproved = false;
          riskVetoReason = 'عدم تطابق هندسة الوقف/الأهداف مع السعر الحي';
          rejCount++;
        }

        if (action !== 'BUY') { recAmount = 0; recQty = 0; }
        const existing = prev[sym];
        if(existing) current[sym] = existing;
        const sameMeaning =
          existing &&
          existing.action === action &&
          existing.marketSnapshotId === snapshotId && (action !== 'BUY' || (existing.stopLoss === stopLoss && existing.tp2 === tp2)) &&
          existing.portfolioVersion === portfolio.version &&
          existing.riskConfigVersion === riskState.version &&
          existing.expirationTimestamp > nowSec;

        const ver = sameMeaning ? existing.decisionVersion : nextDecisionVersion();
        const sigId = sameMeaning ? existing.signalId : makeSignalId(sym, ver, snapshotId);
        const potProfitUsd =
          action === 'BUY' && recAmount > 0 && tp2 > livePrice
            ? calcSpotPnl(recAmount, livePrice, tp2, riskState.config.feeRoundTripPct, riskState.config.slippageRoundTripPct).netPnlUsd
            : 0;
        const potLossUsd =
          action === 'BUY' && recAmount > 0 && stopLoss < livePrice
            ? calcSpotPnl(recAmount, livePrice, stopLoss, riskState.config.feeRoundTripPct, riskState.config.slippageRoundTripPct).netPnlUsd
            : 0;

        const unified: UnifiedDecision = {
          signalId: sigId,
          decisionVersion: ver,
          supersedesSignalId: sameMeaning ? existing.supersedesSignalId : null,
          marketSnapshotId: snapshotId,
          portfolioVersion: portfolio.version,
          strategyVersion: orSol.strategy_version ?? 'OR-v4.0',
          modelVersion: dec.model_version ?? aiStatus?.model_version ?? null,
          riskConfigVersion: riskState.version,
          symbol: sym,
          base: dec.base || sym.replace(/USDT$/, ''),
          positionId: held?.id ?? null,
          action,
          actionAr: ACTION_LABELS[action].ar,
          actionEn: ACTION_LABELS[action].en,
          currentPrice: livePrice,
          entryLow: action === 'BUY' ? roundDec(livePrice * 0.997, 8) : null,
          entryHigh: action === 'BUY' ? roundDec(livePrice * 1.003, 8) : null,
          maxEntryPrice: action === 'BUY' ? orSol.plain_answers?.max_entry ?? roundDec(livePrice * 1.005, 8) : null,
          stopLoss: action==='BUY' ? stopLoss : null,
          tp1: action==='BUY' ? tp1 : null,
          tp2: action==='BUY' ? tp2 : null,
          tp3: action==='BUY' ? tp3 : null,
          recommendedAmountUsd: recAmount,
          recommendedQty: recQty,
          orderType: action === 'BUY' ? 'LIMIT' : 'NONE',
          expectedHoldingPeriod: '6 ساعات إلى 3 أيام (سوينج قصير)',
          potentialProfitUsd: potProfitUsd,
          potentialLossUsd: potLossUsd,
          signalTimestamp: sameMeaning ? existing.signalTimestamp : nowSec,
          expirationTimestamp: sameMeaning ? existing.expirationTimestamp : nowSec + 4 * 3600,
          status: 'ACTIVE',
          reasons: riskVetoReason ? [riskVetoReason] :
            action === 'PARTIAL SELL' ? ['تجاوز الربح المقدّر 5% مع إشارة احتفاظ.'] :
            action === 'AVOID' && orSol.optimal_action === 'SELL' ? ['الإشارة سلبية ومفيش مركز مفتوح للعملة دي.'] :
            (orSol.nomination_reasons?.length ? orSol.nomination_reasons : [orSol.why]),
          failureRisks: orSol.plain_answers?.what_could_go_wrong ? [orSol.plain_answers.what_could_go_wrong] : ['أي هبوط مفاجئ في BTC أو خبر عاجل قد يلغي الفرضية.'],
          riskApproved,
          riskVetoReason,
          orSolution: orSol,
          rawDecision: dec,
        };
        const { map: nextMap, superseded } = reconcileDecisionRegistry(current, unified, nowSec);
        current = nextMap;
        if (superseded) {
          supersededNotes.push({
            summary: `تحديث ${unified.base}: ${superseded.action} ← ${unified.action} (إلغاء ${superseded.signalId})`,
            sigId: unified.signalId,
            ver: unified.decisionVersion,
          });
        }
      }
    return { currentRegistry:current, rejectedCount:rejCount, revision:supersededNotes[0] };
  }, [rawDecisionsMap, prices, generatedAt, cloudVeto, portfolio.positions, portfolio.version, riskState.config, riskState.version, portfolioSummary.cashUsd, portfolioSummary.totalEquityUsd, snapshotId, btcShock, modelDrift, aiStatus?.model_version]);

  // Record only committed revisions. Do not feed registry writes back into pricing.
  useLayoutEffect(() => {
    previousDecisions.current = currentRegistry;
    if (revision) {
      const top = revision;
      void appendAuditEntry('SUPERSEDE', top.summary, { signalId: top.sigId, decisionVersion: top.ver }).then((t) => {
        if (mountedRef.current) setAuditTrail(t);
      });
      eventBus.emit('SIGNAL_SUPERSEDED', top);
    }
  }, [currentRegistry, revision]);

  // Rank ONE Best Personal Action across Portfolio + Market + Cash USDT
  const primaryDecision = useMemo<UnifiedDecision | null>(() => {
    const list = Object.values(currentRegistry).filter(
      (d) => d.status === 'ACTIVE' && !portfolio.dismissedSignalIds.includes(d.signalId),
    );
    if (!list.length) return null;
    if (btcShock || modelDrift) {
      return list.find((d) => d.action === 'SAFE MODE') ?? list[0];
    }
    const sellHeld = list.find((d) => d.positionId && d.action === 'SELL');
    if (sellHeld) return sellHeld;
    const partialHeld = list.find((d) => d.positionId && d.action === 'PARTIAL SELL');
    if (partialHeld) return partialHeld;
    const buys = list
      .filter((d) => d.action === 'BUY' && d.riskApproved && d.recommendedAmountUsd >= 10)
      .sort((a, b) => (b.orSolution?.signal_quality_score ?? 0) - (a.orSolution?.signal_quality_score ?? 0));
    if (buys.length) return buys[0];
    const holdHeld = list.find((d) => d.positionId && d.action === 'HOLD');
    if (holdHeld) return holdHeld;
    return [...list].sort((a, b) => (b.orSolution?.net_score ?? -999) - (a.orSolution?.net_score ?? -999))[0];
  }, [currentRegistry, portfolio.dismissedSignalIds, btcShock, modelDrift]);

  // Global Consistency Validator (runs on every material state change — ZERO silent contradictions!)
  const lastSnapshotAgeSec = generatedAt ? Math.max(0, Math.floor(Date.now() / 1000) - generatedAt) : null;
  const consistency = useMemo(
    () =>
      validateGlobalConsistency({
        prices,
        snapshotId,
        portfolio,
        cashUsd: portfolioSummary.cashUsd,
        investedUsd: portfolioSummary.investedUsd,
        decisions: currentRegistry,
        primaryDecision,
        riskConfigVersion: riskState.version,
        maxAssetExposurePct: riskState.config.maxExposurePerAssetPct,
        modelDrift,
        wsConnected: conn === 'open',
        lastSnapshotAgeSec,
        previouslyResolved: resolvedContradictions,
      }),
    [prices, snapshotId, portfolio, portfolioSummary.cashUsd, portfolioSummary.investedUsd, currentRegistry, primaryDecision, riskState.version, riskState.config.maxExposurePerAssetPct, modelDrift, conn, lastSnapshotAgeSec, resolvedContradictions],
  );

  const decisions = useMemo(() => {
    if (!consistency.safeModeTriggered) return currentRegistry;
    return Object.fromEntries(Object.entries(currentRegistry).map(([sym,d]) => [sym, {
      ...d, action: 'SAFE MODE' as const, actionAr: ACTION_LABELS['SAFE MODE'].ar, actionEn: ACTION_LABELS['SAFE MODE'].en,
      riskApproved: false, riskVetoReason: consistency.safeModeReason, reasons:[consistency.safeModeReason??'تقييم المخاطر'],
      stopLoss:null,tp1:null,tp2:null,tp3:null,entryLow:null,entryHigh:null,maxEntryPrice:null,recommendedAmountUsd: 0, recommendedQty: 0,
      orderType: 'NONE' as const, potentialProfitUsd: 0, potentialLossUsd: 0,
    }]));
  }, [currentRegistry, consistency]);
  const safePrimaryDecision = primaryDecision ? decisions[primaryDecision.symbol] : null;
  // System Health Monitor snapshot
  const health = useMemo<SystemHealthSnapshot>(
    () => ({
      binanceRest: EDGE_MODE ? rest : overviewStatus,
      binanceWs: conn === 'open' ? 'OPEN' : conn === 'connecting' ? 'CONNECTING' : 'CLOSED',
      centralData: !coins.length ? 'EMPTY' : (lastSnapshotAgeSec ?? 0) > 7200 ? 'STALE' : 'OK',
      decisionEngine: consistency.safeModeTriggered || cloudVeto || safePrimaryDecision?.action === 'SAFE MODE' || btcShock || modelDrift ? 'SAFE_MODE' : safePrimaryDecision ? 'OK' : 'LOADING',
      riskEngine: rejectedCount > 0 ? 'VETOING' : 'ACTIVE',
      portfolioEngine:
        portfolio.source === 'BINANCE_READ_ONLY_LOCAL'
          ? 'BINANCE_READ_ONLY_LOCAL'
          : portfolio.positions.length || portfolio.budget > 0
            ? 'LOCAL_MANUAL'
            : 'EMPTY',
      aiModels: modelDrift ? 'DRIFT_ALERT' : aiStatus?.model_version ? 'READY' : 'UNKNOWN',
      newsFeed: newsSummary ? 'OK' : 'UNKNOWN',
      telegram: telegramConfigured ? 'CONFIGURED' : 'NOT_CONFIGURED',
      storage: 'LOCAL_OK',
      monitoring24x7: 'GH_ACTIONS_30M_ONLY',
      lastSuccessfulUpdateSec: generatedAt,
      errorCount,
      contradictionsDetected: consistency.detected,
      contradictionsResolved: consistency.resolved,
      contradictionsUnresolved: consistency.unresolved,
      rejectedByRiskOrGate: rejectedCount,
      safeModeReason: consistency.safeModeReason ?? (safePrimaryDecision?.action === 'SAFE MODE' ? safePrimaryDecision.riskVetoReason : null) ?? (btcShock ? 'صدمة هبوط BTC' : modelDrift ? 'انجراف نموذج AI' : null),
      usdcPeg,
    }),
    [cloudVeto, rest, overviewStatus, conn, coins.length, lastSnapshotAgeSec, consistency, btcShock, modelDrift, safePrimaryDecision, rejectedCount, portfolio.source, portfolio.positions.length, portfolio.budget, aiStatus?.model_version, newsSummary, telegramConfigured, generatedAt, errorCount, usdcPeg],
  );

  // Portfolio & Risk mutation helpers (bump version -> auto re-evaluation + audit trail + broadcast!)
  const bumpPortfolio = useCallback((fn: (prev: PortfolioState) => PortfolioState, auditSummary?: string, sigId?: string) => {
    setPortfolio((prev) => {
      const next = { ...fn(prev), version: prev.version + 1 };
      eventBus.emit('PORTFOLIO_UPDATED', { version: next.version });
      return next;
    });
    if (auditSummary) {
      void appendAuditEntry('EXECUTION', auditSummary, { signalId: sigId }).then((t) => {
        if (mountedRef.current) setAuditTrail(t);
      });
    }
  }, []);

  const setBudget = useCallback((budget: number) => {
    bumpPortfolio((prev) => ({ ...prev, budget: Math.max(0, roundDec(budget, 2)) }), `تعديل رأس المال الأساسي إلى $${roundDec(budget, 2)}`);
  }, [bumpPortfolio]);

  const recordDeposit = useCallback((amountUsd: number, note = 'إيداع كاش') => {
    if (!Number.isFinite(amountUsd) || amountUsd <= 0) return;
    const rec: ExecutionRecord = { id: `dep_${Date.now()}`, type: 'DEPOSIT', amountUsd: roundDec(amountUsd, 2), feeUsd: 0, timestamp: Math.floor(Date.now() / 1000), note };
    bumpPortfolio((prev) => ({ ...prev, depositsUsd: roundDec(prev.depositsUsd + amountUsd, 2), executions: [rec, ...prev.executions] }), `تسجيل إيداع $${roundDec(amountUsd, 2)}`);
  }, [bumpPortfolio]);

  const recordWithdrawal = useCallback((amountUsd: number, note = 'سحب كاش') => {
    if (!Number.isFinite(amountUsd) || amountUsd <= 0) return;
    const rec: ExecutionRecord = { id: `wdr_${Date.now()}`, type: 'WITHDRAWAL', amountUsd: roundDec(amountUsd, 2), feeUsd: 0, timestamp: Math.floor(Date.now() / 1000), note };
    bumpPortfolio((prev) => ({ ...prev, withdrawalsUsd: roundDec(prev.withdrawalsUsd + amountUsd, 2), executions: [rec, ...prev.executions] }), `تسجيل سحب $${roundDec(amountUsd, 2)}`);
  }, [bumpPortfolio]);

  const addPosition = useCallback((pos: { symbol: string; base: string; amountUsd: number; entryPrice: number; feePaidUsd?: number; signalId?: string; note?: string }) => {
    const sym = pos.symbol.toUpperCase();
    const base = (pos.base || sym.replace(/USDT$/, '')).toUpperCase();
    const amt = roundDec(pos.amountUsd, 2);
    const ep = roundDec(pos.entryPrice, 8);
    if(amt <= 0 || ep <= 0) return;
    const fee = roundDec(pos.feePaidUsd ?? amt * (riskState.config.feeRoundTripPct / 200), 4);
    const qty = ep > 0 ? roundDec(amt / ep, 8) : 0;
    const now = Math.floor(Date.now() / 1000);
    const rec: ExecutionRecord = { id: `buy_${now}`, type: 'BUY', symbol: sym, price: ep, qty, amountUsd: amt, feeUsd: fee, signalId: pos.signalId, timestamp: now, note: pos.note };
    const entry: PortfolioPosition = { id: `${sym}_${now}_${Math.random().toString(36).slice(2, 6)}`, symbol: sym, base, amountUsd: amt, entryPrice: ep, qty, feePaidUsd: fee, addedAt: now };
    bumpPortfolio((prev) => ({ ...prev, positions: [entry, ...prev.positions], executions: [rec, ...prev.executions] }), `تنفيذ شراء يدوي: ${base}/USDT بمبلغ $${amt} بسعر ${ep}`, pos.signalId);
  }, [bumpPortfolio, riskState.config.feeRoundTripPct]);

  const updatePositionEntryPrice = useCallback((positionId: string, entryPrice: number) => {
    const ep = roundDec(entryPrice, 8);
    if (!Number.isFinite(ep) || ep <= 0) return;
    bumpPortfolio((prev) => {
      const target = prev.positions.find((p) => p.id === positionId);
      if (!target) return prev;
      const oldAmt = target.amountUsd;
      const newAmt = roundDec(target.qty * ep, 2);
      if (newAmt <= 0) return prev;
      const diff = roundDec(newAmt - oldAmt, 2);
      const nextPositions = prev.positions.map((p) =>
        p.id === positionId
          ? { ...p, entryPrice: ep, amountUsd: newAmt, costBasisUnknown: false, costBasisPartial: false }
          : p,
      );
      const nextMissing = (prev.missingCostAssets ?? []).filter((a) => a !== target.base);
      return {
        ...prev,
        budget: Math.max(0, roundDec(prev.budget + diff, 2)),
        positions: nextPositions,
        missingCostAssets: nextMissing,
      };
    }, `تحديث متوسط سعر الشراء للمركز إلى ${ep}`);
  }, [bumpPortfolio]);

  const executePartialSell = useCallback((positionId: string, sellFraction: number, executedPrice: number, feeUsd?: number, signalId?: string) => {
    const frac = Math.max(0.05, Math.min(1, sellFraction));
    const now = Math.floor(Date.now() / 1000);
    bumpPortfolio((prev) => {
      const target = prev.positions.find((p) => p.id === positionId);
      if (!target || !Number.isFinite(executedPrice) || executedPrice <= 0) return prev;
      const sellAmtCost = roundDec(target.amountUsd * frac, 2);
      if(sellAmtCost<=0)return prev;
      const pnl = calcSpotPnl(sellAmtCost, target.entryPrice, executedPrice, riskState.config.feeRoundTripPct, 0);
      const realFee = roundDec(feeUsd ?? pnl.grossValueUsd*riskState.config.feeRoundTripPct/200, 4);
      const buyFee = roundDec((target.feePaidUsd ?? 0) * sellAmtCost / target.amountUsd, 4);
      const netPnl = roundDec(pnl.grossValueUsd - sellAmtCost - buyFee - realFee, 2);
      const rec: ExecutionRecord = {
        id: `psell_${now}`,
        type: sellAmtCost >= target.amountUsd ? 'SELL' : 'PARTIAL_SELL',
        symbol: target.symbol,
        price: executedPrice,
        qty: pnl.qty,
        amountUsd: sellAmtCost,
        feeUsd: realFee,
        realizedPnlUsd: netPnl,
        signalId,
        timestamp: now,
      };
      const nextPositions =
        sellAmtCost >= target.amountUsd
          ? prev.positions.filter((p) => p.id !== positionId)
          : prev.positions.map((p) =>
              p.id === positionId
                ? { ...p, feePaidUsd: roundDec((p.feePaidUsd ?? 0)-buyFee,4), amountUsd: roundDec(p.amountUsd - sellAmtCost, 2), qty: roundDec(p.qty - pnl.qty, 8) }
                : p,
            );
      return { ...prev, positions: nextPositions, executions: [rec, ...prev.executions] };
    }, `تنفيذ ${frac >= 0.999 ? 'بيع كامل' : `بيع جزئي ${Math.round(frac * 100)}%`} بسعر ${executedPrice}`, signalId);
  }, [bumpPortfolio, riskState.config.feeRoundTripPct]);

  const removePosition = useCallback((id: string, executedPrice?: number, feeUsd?: number, signalId?: string) => {
    if (executedPrice && executedPrice > 0) {
      executePartialSell(id, 1, executedPrice, feeUsd, signalId);
      return;
    }
    bumpPortfolio((prev) => ({ ...prev, positions: prev.positions.filter((p) => p.id !== id) }), 'حذف مركز من السجل اليدوي');
  }, [bumpPortfolio, executePartialSell]);

  const clearAllPositions = useCallback(() => {
    bumpPortfolio((prev) => ({ ...prev, positions: [] }), 'مسح جميع المراكز اليدوية');
  }, [bumpPortfolio]);

  const toggleWatchSymbol = useCallback((symbol: string) => {
    const sym = symbol.toUpperCase();
    bumpPortfolio((prev) => ({
      ...prev,
      watchedSymbols: prev.watchedSymbols.includes(sym)
        ? prev.watchedSymbols.filter((x) => x !== sym)
        : [sym, ...prev.watchedSymbols].slice(0, 20),
    }));
  }, [bumpPortfolio]);

  const dismissSignal = useCallback((signalId: string) => {
    bumpPortfolio((prev) => ({
      ...prev,
      dismissedSignalIds: [...new Set([signalId, ...prev.dismissedSignalIds])].slice(0, 100),
    }), `تجاهل الفرصة ${signalId}`, signalId);
  }, [bumpPortfolio]);

  const setLocalBridgeUrl = useCallback((rawUrl: string): boolean => {
    const cleanUrl = normalizeLoopbackBridgeUrl(rawUrl);
    if (!cleanUrl) return false;
    setBridgeUrlState(cleanUrl);
    try {
      localStorage.setItem(LOCAL_BRIDGE_URL_KEY, cleanUrl);
    } catch {
      /* ignore */
    }
    return true;
  }, []);

  const setLocalAutoSync = useCallback((on: boolean) => {
    setAutoSyncState(on);
    try {
      localStorage.setItem(LOCAL_BRIDGE_AUTO_KEY, on ? '1' : '0');
    } catch {
      /* ignore */
    }
  }, []);

  const syncLocalBinance = useCallback(async (refresh = true): Promise<{ ok: boolean; message: string }> => {
    const cleanUrl = normalizeLoopbackBridgeUrl(bridgeUrl);
    if (!cleanUrl) {
      const msg = 'عنوان الجسر المحلي يجب أن يكون على جهازك فقط (http://127.0.0.1:8000).';
      setSyncMeta((s) => ({ ...s, syncing: false, lastError: msg }));
      return { ok: false, message: msg };
    }
    setSyncMeta((s) => ({ ...s, syncing: true, lastError: null }));
    try {
      const res = await fetch(`${cleanUrl}/api/binance/portfolio?refresh=${refresh ? '1' : '0'}`, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        let detail = `HTTP ${res.status}`;
        try {
          const body = await res.json();
          if (body?.detail) detail = String(body.detail);
        } catch {
          /* ignore */
        }
        throw new Error(detail);
      }
      const data = (await res.json()) as {
        synced_at: number;
        total_cash_usd: number;
        locked_usdt: number;
        usdc_qty: number;
        permissions?: { warning?: string | null; read_only_safe?: boolean };
        positions?: Array<{
          symbol: string;
          base: string;
          qty: number;
          locked_qty?: number;
          live_price: number;
          entry_price: number | null;
          amount_usd: number | null;
          cost_basis_known: boolean;
          cost_basis_partial?: boolean;
          fee_paid_usd?: number;
          realized_pnl_usd?: number;
        }>;
        missing_cost_assets?: string[];
        dust_assets?: unknown[];
        unpriced_assets?: unknown[];
        recent_trades?: Array<{
          id: string;
          symbol: string;
          side: 'BUY' | 'SELL';
          price: number;
          qty: number;
          quote_qty: number;
          fee: number;
          fee_asset?: string;
          timestamp: number;
        }>;
      };

      const syncedAt = Number(data.synced_at) || Math.floor(Date.now() / 1000);
      const totalCash = Math.max(0, roundDec(Number(data.total_cash_usd || 0), 2));
      const lockedUsdt = Math.max(0, roundDec(Number(data.locked_usdt || 0), 2));
      const usdcQty = Math.max(0, roundDec(Number(data.usdc_qty || 0), 4));
      const permWarning = data.permissions?.warning ?? null;
      const incoming = Array.isArray(data.positions) ? data.positions : [];

      bumpPortfolio((prev) => {
        const prevKnownEntry = new Map<string, number>();
        for (const old of prev.positions) {
          if (!old.costBasisUnknown && old.entryPrice > 0) {
            prevKnownEntry.set(old.symbol, old.entryPrice);
          }
        }

        const missingList: string[] = [];
        const nextPositions: PortfolioPosition[] = [];
        let totalRealized = 0;

        for (const p of incoming) {
          const sym = String(p.symbol || '').toUpperCase();
          const base = String(p.base || sym.replace(/USDT$/, '')).toUpperCase();
          const qty = roundDec(Number(p.qty || 0), 8);
          const livePx = roundDec(Number(p.live_price || 0), 8);
          if (!sym || qty <= 0 || livePx <= 0) continue;

          totalRealized += Number(p.realized_pnl_usd || 0);
          const hasApiCost = Boolean(p.cost_basis_known && p.entry_price && p.entry_price > 0);
          const manualFallback = prevKnownEntry.get(sym);

          let ep: number;
          let amt: number;
          let unknown = false;
          if (hasApiCost) {
            ep = roundDec(Number(p.entry_price), 8);
            amt = roundDec(Number(p.amount_usd || qty * ep), 2);
          } else if (manualFallback && manualFallback > 0) {
            ep = roundDec(manualFallback, 8);
            amt = roundDec(qty * ep, 2);
          } else {
            // Neutral valuation baseline — UI clearly flags cost basis as missing (never invents profit)
            ep = livePx;
            amt = roundDec(qty * livePx, 2);
            unknown = true;
            missingList.push(base);
          }
          if (amt <= 0) continue;

          nextPositions.push({
            id: `bn_${sym}`,
            symbol: sym,
            base,
            qty,
            lockedQty: roundDec(Number(p.locked_qty || 0), 8),
            entryPrice: ep,
            amountUsd: amt,
            feePaidUsd: Math.max(0, roundDec(Number(p.fee_paid_usd || 0), 4)),
            addedAt: syncedAt,
            costBasisUnknown: unknown,
            costBasisPartial: Boolean(p.cost_basis_partial),
          });
        }

        const investedSum = roundDec(nextPositions.reduce((s, x) => s + x.amountUsd, 0), 2);
        const execs: ExecutionRecord[] = (Array.isArray(data.recent_trades) ? data.recent_trades : []).map((t) => ({
          id: `bnt_${t.symbol}_${t.id}`,
          type: t.side === 'SELL' ? 'SELL' : 'BUY',
          symbol: t.symbol,
          price: roundDec(Number(t.price || 0), 8),
          qty: roundDec(Number(t.qty || 0), 8),
          amountUsd: Math.max(0, roundDec(Number(t.quote_qty || 0), 2)),
          feeUsd: t.fee_asset && /^(USDT|USDC|FDUSD|BUSD|TUSD)$/i.test(t.fee_asset) ? Math.max(0, roundDec(Number(t.fee || 0), 4)) : 0,
          timestamp: Number(t.timestamp || syncedAt),
          note: 'Binance Spot (Read-Only)',
        }));
        if (Math.abs(totalRealized) >= 0.01) {
          execs.unshift({
            id: `bn_realized_${syncedAt}`,
            type: 'SELL',
            symbol: 'BINANCE',
            amountUsd: 0,
            feeUsd: 0,
            realizedPnlUsd: roundDec(totalRealized, 2),
            timestamp: syncedAt,
            note: 'صافي الربح المحقق من سجل صفقات Binance',
          });
        }
        const netRealized = roundDec(totalRealized, 2);
        const exactBudget = Math.max(0, roundDec(totalCash + investedSum - netRealized, 2));

        return {
          ...prev,
          source: 'BINANCE_READ_ONLY_LOCAL',
          binanceSyncedAt: syncedAt,
          binanceLockedUsd: lockedUsdt,
          missingCostAssets: missingList,
          binancePermissionsWarning: permWarning,
          budget: exactBudget,
          depositsUsd: 0,
          withdrawalsUsd: 0,
          positions: nextPositions,
          executions: execs,
        };
      }, `مزامنة محفظة Binance المحلية (قراءة فقط): كاش $${totalCash} + ${incoming.length} عملة`);

      setSyncMeta({
        syncing: false,
        lastError: null,
        usdcQty,
        unpricedCount: Array.isArray(data.unpriced_assets) ? data.unpriced_assets.length : 0,
        dustCount: Array.isArray(data.dust_assets) ? data.dust_assets.length : 0,
      });

      const okMsg =
        lang === 'en'
          ? `Synced from local Binance bridge: ${incoming.length} holdings & ${totalCash} USDT cash.`
          : `تمت المزامنة من Binance محلياً: ${incoming.length} عملة وسيولة ${totalCash} USDT.`;
      return { ok: true, message: okMsg };
    } catch (e) {
      const rawErr = e instanceof Error ? e.message : String(e);
      const isOffline = /Failed to fetch|NetworkError|Load failed|ERR_CONNECTION/i.test(rawErr);
      const msg = isOffline
        ? lang === 'en'
          ? `Local bridge is not running at ${cleanUrl}. Run "python scripts/start_binance_sync.py" on your computer first.`
          : `الجسر المحلي غير شغال على ${cleanUrl}. شغّل الأول: python scripts/start_binance_sync.py على جهازك.`
        : rawErr;
      setSyncMeta((s) => ({ ...s, syncing: false, lastError: msg }));
      return { ok: false, message: msg };
    }
  }, [bridgeUrl, bumpPortfolio, lang]);

  const disconnectLocalBinance = useCallback(async () => {
    setLocalAutoSync(false);
    const cleanUrl = normalizeLoopbackBridgeUrl(bridgeUrl);
    if (cleanUrl) {
      try {
        await fetch(`${cleanUrl}/api/binance/disconnect`, { method: 'POST' });
      } catch {
        /* local server may already be stopped */
      }
    }
    setSyncMeta((s) => ({ ...s, syncing: false, lastError: null }));
    bumpPortfolio(
      (prev) => ({
        ...prev,
        source: 'LOCAL_MANUAL',
        binanceSyncedAt: null,
        binanceLockedUsd: 0,
        binancePermissionsWarning: null,
      }),
      'فصل الربط المحلي بـ Binance والعودة للوضع اليدوي',
    );
  }, [bridgeUrl, bumpPortfolio, setLocalAutoSync]);

  // Auto-sync every 60s when connected to local read-only bridge and tab is visible
  useEffect(() => {
    if (!autoSync || portfolio.source !== 'BINANCE_READ_ONLY_LOCAL') return;
    const id = window.setInterval(() => {
      if (!document.hidden) void syncLocalBinance(true);
    }, 60_000);
    return () => clearInterval(id);
  }, [autoSync, portfolio.source, syncLocalBinance]);

  const localBinance = useMemo<LocalBinanceSyncState>(
    () => ({
      bridgeUrl,
      autoSync,
      syncing: syncMeta.syncing,
      connected: portfolio.source === 'BINANCE_READ_ONLY_LOCAL',
      lastSyncedAt: portfolio.binanceSyncedAt ?? null,
      lastError: syncMeta.lastError,
      permissionsWarning: portfolio.binancePermissionsWarning ?? null,
      lockedUsdt: portfolio.binanceLockedUsd ?? 0,
      usdcQty: syncMeta.usdcQty,
      missingCostAssets: portfolio.missingCostAssets ?? [],
      unpricedCount: syncMeta.unpricedCount,
      dustCount: syncMeta.dustCount,
    }),
    [bridgeUrl, autoSync, syncMeta, portfolio.source, portfolio.binanceSyncedAt, portfolio.binancePermissionsWarning, portfolio.binanceLockedUsd, portfolio.missingCostAssets],
  );

  const updateRiskConfig = useCallback(<K extends keyof RiskConfig>(key: K, val: RiskConfig[K]) => {
    setRiskState((prev) => {
      const next = { config: { ...prev.config, [key]: val }, version: prev.version + 1 };
      eventBus.emit('RISK_UPDATED', { version: next.version });
      return next;
    });
  }, []);

  const resetRiskConfig = useCallback(() => {
    setRiskState((prev) => ({ config: DEFAULT_RISK_CONFIG, version: prev.version + 1 }));
    eventBus.emit('RISK_UPDATED', { reset: true });
  }, []);

  const reevaluateNow = useCallback(() => {
    eventBus.emit('REEVALUATE_REQUESTED');
  }, []);

  const value: CentralBrainContextValue = {
    lang,
    setLang,
    snapshotId,
    generatedAt,
    coins,
    prices,
    macro,
    aiStatus,
    newsSummary,
    telegramConfigured,
    usdcPeg,
    portfolio,
    portfolioSummary: { ...portfolioSummary, positionViews: portfolioSummary.positionViews.map(v => ({
      ...v, centralDecision: decisions[v.symbol] ?? null,
    })) },
    setBudget,
    recordDeposit,
    recordWithdrawal,
    addPosition,
    updatePositionEntryPrice,
    executePartialSell,
    removePosition,
    clearAllPositions,
    toggleWatchSymbol,
    dismissSignal,
    localBinance,
    setLocalBridgeUrl,
    setLocalAutoSync,
    syncLocalBinance,
    disconnectLocalBinance,
    riskConfig: riskState.config,
    riskConfigVersion: riskState.version,
    updateRiskConfig,
    resetRiskConfig,
    decisions,
    primaryDecision: safePrimaryDecision,
    scanStats: {
      ...scanStatsBase,
      deepScanned: Object.keys(rawDecisionsMap).length,
      activeScanning: scanProgress.active,
      scanDone: scanProgress.done,
      scanTotal: scanProgress.total,
    },
    reevaluateNow,
    consistency,
    health,
    auditTrail,
  };

  return <CentralBrainCtx.Provider value={value}>{children}</CentralBrainCtx.Provider>;
}

export function useCentralBrain(): CentralBrainContextValue {
  const ctx = useContext(CentralBrainCtx);
  if (!ctx) throw new Error('useCentralBrain must be used inside CentralBrainProvider');
  return ctx;
}
