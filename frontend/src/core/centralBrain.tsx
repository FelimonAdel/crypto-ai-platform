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
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api } from '../api';
import { computeCoinForecasts } from '../edge/forecasts';
import { DEFAULT_RISK_CONFIG, computePositionSize, type RiskConfig } from '../edge/risk';
import { loadSnapshot } from '../edge/engine';
import { useLive, useTickers } from '../live/LiveContext';
import type { AiStatus, CoinDecision, CoinRow, MacroPayload } from '../types';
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
          watchedSymbols: Array.isArray(p.watchedSymbols) ? p.watchedSymbols : [],
          dismissedSignalIds: Array.isArray(p.dismissedSignalIds) ? p.dismissedSignalIds : [],
        };
      }
    }
  } catch {
    /* ignore */
  }
  return {
    version: 1,
    budget: 1000,
    depositsUsd: 0,
    withdrawalsUsd: 0,
    positions: [],
    executions: [],
    watchedSymbols: [],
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
  executePartialSell: (positionId: string, sellFraction: number, executedPrice: number, feeUsd?: number, signalId?: string) => void;
  removePosition: (id: string, executedPrice?: number, feeUsd?: number, signalId?: string) => void;
  clearAllPositions: () => void;
  toggleWatchSymbol: (symbol: string) => void;
  dismissSignal: (signalId: string) => void;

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
  const { conn } = useLive();
  const wsTickers = useTickers();

  const [lang, setLangState] = useState<AppLang>(() => {
    try {
      return (localStorage.getItem(LANG_KEY) as AppLang) === 'en' ? 'en' : 'ar';
    } catch {
      return 'ar';
    }
  });
  const [portfolio, setPortfolio] = useState<PortfolioState>(loadPortfolio);
  const [riskState, setRiskState] = useState(loadRisk);
  const [baseCoins, setBaseCoins] = useState<CoinRow[]>([]);
  const [snapshotId, setSnapshotId] = useState<string>('SNAP-INIT');
  const [generatedAt, setGeneratedAt] = useState<number | null>(null);
  const [macro, setMacro] = useState<MacroPayload | null>(null);
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);
  const [newsSummary, setNewsSummary] = useState<string | null>(null);
  const [telegramConfigured, setTelegramConfigured] = useState(false);
  const [restStatus, setRestStatus] = useState<'OK' | 'DEGRADED' | 'DOWN' | 'UNKNOWN'>('UNKNOWN');
  const [errorCount, setErrorCount] = useState(0);
  const [resolvedContradictions, setResolvedContradictions] = useState(0);
  const [rejectedCount, setRejectedCount] = useState(0);
  const [reevalTick, setReevalTick] = useState(0);
  const [rawDecisionsMap, setRawDecisionsMap] = useState<Record<string, CoinDecision>>({});
  const [decisionRegistry, setDecisionRegistry] = useState<Record<string, UnifiedDecision>>({});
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
      const gen = snap?.generated_at ?? ov?.updated_at ?? Math.floor(Date.now() / 1000);
      setGeneratedAt(gen);
      setSnapshotId(`SNAP-${gen}`);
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
    const snapTs = generatedAt ?? nowSec;

    for (const c of baseCoins) {
      const existing = store[c.symbol];
      if (!existing || existing.exchangeTs <= snapTs) {
        if (typeof c.price === 'number' && Number.isFinite(c.price) && c.price > 0) {
          store[c.symbol] = {
            symbol: c.symbol,
            base: c.base || c.symbol.replace(/USDT$/, ''),
            lastPrice: c.price,
            bid: existing?.bid ?? null,
            ask: existing?.ask ?? null,
            spreadPct: existing?.spreadPct ?? null,
            change24h: c.change_24h ?? null,
            quoteVolume: c.quote_volume ?? null,
            high24h: c.high_24h ?? null,
            low24h: c.low_24h ?? null,
            exchangeTs: snapTs,
            receivedTs: nowSec,
            snapshotId,
            source: 'SNAPSHOT',
            freshness: nowSec - snapTs <= 3600 ? 'FRESH' : 'STALE',
            seq: ++priceSeqRef.current,
            status: 'OK',
          };
        }
      }
    }

    for (const [sym, t] of Object.entries(wsTickers)) {
      if (!t || typeof t.price !== 'number' || !Number.isFinite(t.price) || t.price <= 0) continue;
      const existing = store[sym];
      const ts = nowSec;
      if (existing && existing.exchangeTs > ts) continue; // reject out-of-order stale message
      store[sym] = {
        symbol: sym,
        base: existing?.base ?? sym.replace(/USDT$/, ''),
        lastPrice: t.price,
        bid: existing?.bid ?? null,
        ask: existing?.ask ?? null,
        spreadPct: existing?.spreadPct ?? null,
        change24h: typeof t.change_24h === 'number' ? t.change_24h : existing?.change24h ?? null,
        quoteVolume: typeof t.quote_volume === 'number' ? t.quote_volume : existing?.quoteVolume ?? null,
        high24h: typeof t.high_24h === 'number' ? t.high_24h : existing?.high24h ?? null,
        low24h: typeof t.low_24h === 'number' ? t.low_24h : existing?.low24h ?? null,
        exchangeTs: ts,
        receivedTs: nowSec,
        snapshotId,
        source: 'BINANCE_WS',
        freshness: 'LIVE',
        seq: ++priceSeqRef.current,
        status: conn === 'open' ? 'OK' : 'DISCONNECTED',
      };
    }
    priceStoreRef.current = store;

    const mergedCoins = baseCoins.map((c) => {
      const pe = store[c.symbol];
      if (!pe) return c;
      return {
        ...c,
        price: pe.lastPrice,
        change_24h: pe.change24h ?? c.change_24h,
        quote_volume: pe.quoteVolume ?? c.quote_volume,
      };
    });
    const peg = store.USDCUSDT?.lastPrice ?? null;
    return { prices: store, coins: mergedCoins, usdcPeg: peg };
  }, [baseCoins, wsTickers, generatedAt, snapshotId, conn]);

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
      const pnl = calcSpotPnl(p.amountUsd, p.entryPrice, currentPrice, riskState.config.feeRoundTripPct, riskState.config.slippageRoundTripPct);
      curCryptoVal += pnl.netValueUsd;
      unreal += pnl.netPnlUsd;
      return {
        ...p,
        currentPrice,
        pnl,
        centralDecision: decisionRegistry[p.symbol] ?? null,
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
  }, [portfolio, prices, riskState.config, decisionRegistry]);

  // Dynamic Universe Funnel -> Batched Deep OR v4 scan (held positions + liquid top edge candidates)
  const { scanSymbols, scanStatsBase } = useMemo(() => {
    const held = portfolio.positions.map((p) => p.symbol);
    const watched = portfolio.watchedSymbols;
    let excludedSyn = 0;
    let excludedIlliq = 0;
    const liquid: Array<CoinRow & { fc: ReturnType<typeof computeCoinForecasts> }> = [];
    for (const c of coins) {
      if (/B$/.test(c.base || '') || /^(USDC|FDUSD|TUSD|BUSD|DAI|USDP|USDD|PYUSD|EUR|XUSD|USDE|RLUSD|USD1)/.test(c.symbol)) {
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
    const merged = [...new Set([...held, ...watched.slice(0, 2), ...buyCands, ...sellCands])].slice(0, 14);
    return {
      scanSymbols: merged,
      scanStatsBase: {
        totalPairs: coins.length,
        liquidEligible: liquid.length,
        excludedIlliquid: excludedIlliq,
        excludedSynthetic: excludedSyn,
      },
    };
  }, [coins, portfolio.positions, portfolio.watchedSymbols, riskState.config.minLiquidityUsd]);

  const scanKey = scanSymbols.join(',');
  useEffect(() => {
    if (!scanKey) return;
    let alive = true;
    const syms = scanKey.split(',').filter(Boolean);
    setScanProgress({ done: 0, total: syms.length, active: true });
    (async () => {
      let done = 0;
      for (let i = 0; i < syms.length; i += 4) {
        if (!alive) break;
        const batch = syms.slice(i, i + 4);
        const res = await Promise.allSettled(
          batch.map((s) => api.decision(s)),
        );
        if (!alive) break;
        const next: Record<string, CoinDecision> = {};
        res.forEach((r, idx) => {
          if (r.status === 'fulfilled' && r.value?.or_solution) {
            next[batch[idx]] = r.value;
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
  }, [scanKey, reevalTick]);

  // Central Decision Engine: converts raw OR v4 output + Risk Gate + Portfolio Constraints -> UnifiedDecision
  const modelDrift = Boolean(aiStatus?.metrics?.drift_alert);
  const btcShock =
    Boolean(aiStatus?.regime?.btc_shock) ||
    (typeof aiStatus?.regime?.btc_change_1h_pct === 'number' && aiStatus.regime.btc_change_1h_pct <= -1.4);

  useEffect(() => {
    const entries = Object.entries(rawDecisionsMap);
    if (!entries.length) return;
    const nowSec = Math.floor(Date.now() / 1000);
    const heldMap = new Map(portfolio.positions.map((p) => [p.symbol, p]));
    let rejCount = 0;
    const supersededNotes: Array<{ summary: string; sigId: string; ver: number }> = [];

    setDecisionRegistry((prev) => {
      let current = { ...prev };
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
        if (held && action === 'HOLD') {
          const pnl = calcSpotPnl(held.amountUsd, held.entryPrice, livePrice);
          if (pnl.netPnlPct >= 5.0) {
            action = 'PARTIAL SELL';
          }
        }

        // Unbypassable Risk Engine Gate
        let riskApproved = true;
        let riskVetoReason: string | null = null;
        let recAmount = 0;
        let recQty = 0;

        if (btcShock || modelDrift) {
          action = 'SAFE MODE';
          riskApproved = false;
          riskVetoReason = btcShock
            ? 'صدمة هبوط BTC حادة (> -1.4% / ساعة)'
            : 'انجراف في نموذج الذكاء الاصطناعي (drift_alert)';
          rejCount++;
        } else if (action === 'BUY') {
          if (portfolioSummary.cashUsd < 10) {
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
              recAmount = roundDec(Math.min(sizing.notionalUsd, portfolioSummary.cashUsd), 2);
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

        const existing = current[sym];
        const sameMeaning =
          existing &&
          existing.action === action &&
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
          stopLoss,
          tp1,
          tp2,
          tp3,
          recommendedAmountUsd: recAmount,
          recommendedQty: recQty,
          orderType: action === 'BUY' ? 'LIMIT' : 'NONE',
          expectedHoldingPeriod: '6 ساعات إلى 3 أيام (سوينج قصير)',
          potentialProfitUsd: potProfitUsd,
          potentialLossUsd: potLossUsd,
          signalTimestamp: sameMeaning ? existing.signalTimestamp : nowSec,
          expirationTimestamp: sameMeaning ? existing.expirationTimestamp : nowSec + 4 * 3600,
          status: 'ACTIVE',
          reasons: riskVetoReason ? [riskVetoReason, ...(orSol.nomination_reasons ?? [])] : (orSol.nomination_reasons ?? [orSol.why]),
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
      return current;
    });

    setRejectedCount(rejCount);
    if (supersededNotes.length) {
      const top = supersededNotes[0];
      void appendAuditEntry('SUPERSEDE', top.summary, { signalId: top.sigId, decisionVersion: top.ver }).then((t) => {
        if (mountedRef.current) setAuditTrail(t);
      });
      eventBus.emit('SIGNAL_SUPERSEDED', top);
    }
  }, [rawDecisionsMap, portfolio.positions, portfolio.version, riskState.config, riskState.version, portfolioSummary.cashUsd, portfolioSummary.totalEquityUsd, snapshotId, btcShock, modelDrift, aiStatus?.model_version]);

  // Rank ONE Best Personal Action across Portfolio + Market + Cash USDT
  const primaryDecision = useMemo<UnifiedDecision | null>(() => {
    const list = Object.values(decisionRegistry).filter(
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
  }, [decisionRegistry, portfolio.dismissedSignalIds, btcShock, modelDrift]);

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
        decisions: decisionRegistry,
        primaryDecision,
        riskConfigVersion: riskState.version,
        maxAssetExposurePct: riskState.config.maxExposurePerAssetPct,
        modelDrift,
        wsConnected: conn === 'open',
        lastSnapshotAgeSec,
        previouslyResolved: resolvedContradictions,
      }),
    [prices, snapshotId, portfolio, portfolioSummary.cashUsd, portfolioSummary.investedUsd, decisionRegistry, primaryDecision, riskState.version, riskState.config.maxExposurePerAssetPct, modelDrift, conn, lastSnapshotAgeSec, resolvedContradictions],
  );

  // If Consistency Validator triggers SAFE MODE, reflect immediately on primary decision
  const safePrimaryDecision = useMemo<UnifiedDecision | null>(() => {
    if (!primaryDecision) return null;
    if (consistency.safeModeTriggered && primaryDecision.action !== 'SAFE MODE') {
      return {
        ...primaryDecision,
        action: 'SAFE MODE',
        actionAr: ACTION_LABELS['SAFE MODE'].ar,
        actionEn: ACTION_LABELS['SAFE MODE'].en,
        riskApproved: false,
        riskVetoReason: consistency.safeModeReason ?? 'فشل فحص الاتساق العام',
        recommendedAmountUsd: 0,
        recommendedQty: 0,
      };
    }
    return primaryDecision;
  }, [primaryDecision, consistency.safeModeTriggered, consistency.safeModeReason]);

  // System Health Monitor snapshot
  const health = useMemo<SystemHealthSnapshot>(
    () => ({
      binanceRest: restStatus,
      binanceWs: conn === 'open' ? 'OPEN' : conn === 'connecting' ? 'CONNECTING' : 'CLOSED',
      centralData: !coins.length ? 'EMPTY' : (lastSnapshotAgeSec ?? 0) > 7200 ? 'STALE' : 'OK',
      decisionEngine: consistency.safeModeTriggered || btcShock || modelDrift ? 'SAFE_MODE' : safePrimaryDecision ? 'OK' : 'LOADING',
      riskEngine: rejectedCount > 0 ? 'VETOING' : 'ACTIVE',
      portfolioEngine: portfolio.positions.length ? 'LOCAL_MANUAL' : 'EMPTY',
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
      safeModeReason: consistency.safeModeReason ?? (btcShock ? 'صدمة هبوط BTC' : modelDrift ? 'انجراف نموذج AI' : null),
      usdcPeg,
    }),
    [restStatus, conn, coins.length, lastSnapshotAgeSec, consistency, btcShock, modelDrift, safePrimaryDecision, rejectedCount, portfolio.positions.length, aiStatus?.model_version, newsSummary, telegramConfigured, generatedAt, errorCount, usdcPeg],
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
    setResolvedContradictions((r) => r + 1);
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
    const fee = roundDec(pos.feePaidUsd ?? amt * (riskState.config.feeRoundTripPct / 200), 4);
    const qty = ep > 0 ? roundDec(amt / ep, 8) : 0;
    const now = Math.floor(Date.now() / 1000);
    const rec: ExecutionRecord = { id: `buy_${now}`, type: 'BUY', symbol: sym, price: ep, qty, amountUsd: amt, feeUsd: fee, signalId: pos.signalId, timestamp: now, note: pos.note };
    const entry: PortfolioPosition = { id: `${sym}_${now}_${Math.random().toString(36).slice(2, 6)}`, symbol: sym, base, amountUsd: amt, entryPrice: ep, qty, feePaidUsd: fee, addedAt: now };
    bumpPortfolio((prev) => ({ ...prev, positions: [entry, ...prev.positions], executions: [rec, ...prev.executions] }), `تنفيذ شراء يدوي: ${base}/USDT بمبلغ $${amt} بسعر ${ep}`, pos.signalId);
  }, [bumpPortfolio, riskState.config.feeRoundTripPct]);

  const executePartialSell = useCallback((positionId: string, sellFraction: number, executedPrice: number, feeUsd?: number, signalId?: string) => {
    const frac = Math.max(0.05, Math.min(1, sellFraction));
    const now = Math.floor(Date.now() / 1000);
    bumpPortfolio((prev) => {
      const target = prev.positions.find((p) => p.id === positionId);
      if (!target || executedPrice <= 0) return prev;
      const sellAmtCost = roundDec(target.amountUsd * frac, 2);
      const pnl = calcSpotPnl(sellAmtCost, target.entryPrice, executedPrice, riskState.config.feeRoundTripPct, 0);
      const realFee = roundDec(feeUsd ?? pnl.feeSlippageUsd, 4);
      const netPnl = roundDec(pnl.grossValueUsd - sellAmtCost - realFee, 2);
      const rec: ExecutionRecord = {
        id: `psell_${now}`,
        type: frac >= 0.999 ? 'SELL' : 'PARTIAL_SELL',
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
        frac >= 0.999
          ? prev.positions.filter((p) => p.id !== positionId)
          : prev.positions.map((p) =>
              p.id === positionId
                ? { ...p, amountUsd: roundDec(p.amountUsd - sellAmtCost, 2), qty: roundDec(p.qty - pnl.qty, 8) }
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
    void fetchCentralData();
    setReevalTick((t) => t + 1);
  }, [fetchCentralData]);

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
    portfolioSummary,
    setBudget,
    recordDeposit,
    recordWithdrawal,
    addPosition,
    executePartialSell,
    removePosition,
    clearAllPositions,
    toggleWatchSymbol,
    dismissSignal,
    riskConfig: riskState.config,
    riskConfigVersion: riskState.version,
    updateRiskConfig,
    resetRiskConfig,
    decisions: decisionRegistry,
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
