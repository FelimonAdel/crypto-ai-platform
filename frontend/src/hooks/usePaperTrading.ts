import { useCallback, useEffect, useMemo, useState } from 'react';

export interface PaperTrade {
  id: string;
  symbol: string;
  base: string;
  status: 'OPEN' | 'CLOSED';
  openedAt: number;
  closedAt: number | null;
  amountUsd: number;
  entryPrice: number;
  stopLoss: number | null;
  takeProfit: number | null;
  exitPrice: number | null;
  feeUsd: number;
  realizedPnlUsd: number | null;
  realizedPnlPct: number | null;
  note: string;
  strategyVersion?: string;
  modelVersion?: string | number | null;
  priceSnapshot?: number;
  prevHash?: string;
  entryHash?: string;
  closeHash?: string | null;
}

interface PaperState {
  startingBalanceUsd: number;
  trades: PaperTrade[];
}

const KEY = 'felo_paper_trading_v1';
const FEE_SIDE = 0.001; // 0.1% Binance Spot per side
const SLIP_SIDE = 0.0005; // 0.05% conservative slippage per side
const GENESIS_HASH = '0000000000000000000000000000000000000000000000000000000000000000';

async function sha256Hex(payload: string): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
      return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    /* fallback below for non-HTTPS test environments */
  }
  let h = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    h ^= payload.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fnv32_${(h >>> 0).toString(16).padStart(8, '0')}`;
}

function canonicalEntryPayload(t: Omit<PaperTrade, 'entryHash' | 'closeHash' | 'status' | 'closedAt' | 'exitPrice' | 'realizedPnlUsd' | 'realizedPnlPct'> & { status?: string }) {
  return JSON.stringify({
    id: t.id,
    symbol: t.symbol,
    openedAt: t.openedAt,
    amountUsd: t.amountUsd,
    entryPrice: t.entryPrice,
    stopLoss: t.stopLoss,
    takeProfit: t.takeProfit,
    strategyVersion: t.strategyVersion ?? 'OR-v4.0',
    modelVersion: t.modelVersion ?? null,
    priceSnapshot: t.priceSnapshot ?? t.entryPrice,
    prevHash: t.prevHash ?? GENESIS_HASH,
    note: t.note,
  });
}

function load(): PaperState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (p && typeof p === 'object' && Array.isArray(p.trades)) {
        return {
          startingBalanceUsd: typeof p.startingBalanceUsd === 'number' && p.startingBalanceUsd > 0 ? p.startingBalanceUsd : 1000,
          trades: p.trades,
        };
      }
    }
  } catch {
    /* ignore */
  }
  return { startingBalanceUsd: 1000, trades: [] };
}

export function usePaperTrading() {
  const [state, setState] = useState<PaperState>(load);
  const [chainValid, setChainValid] = useState<{ ok: boolean; checked: number; note: string }>({
    ok: true,
    checked: 0,
    note: 'سلسلة SHA-256 المحلية سليمة',
  });

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* ignore */
    }
  }, [state]);

  // Verify SHA-256 hash chain over all chained entries chronologically
  useEffect(() => {
    let alive = true;
    (async () => {
      const chained = [...state.trades]
        .filter((t) => Boolean(t.entryHash && t.prevHash))
        .sort((a, b) => a.openedAt - b.openedAt || a.id.localeCompare(b.id));
      let expectedPrev = GENESIS_HASH;
      for (const t of chained) {
        if (t.prevHash !== expectedPrev) {
          if (alive) {
            setChainValid({
              ok: false,
              checked: chained.length,
              note: `تحذير: تم اكتشاف تعديل أو فجوة في تسلسل السجل عند الصفقة ${t.symbol}`,
            });
          }
          return;
        }
        const computed = await sha256Hex(canonicalEntryPayload(t));
        if (computed !== t.entryHash) {
          if (alive) {
            setChainValid({
              ok: false,
              checked: chained.length,
              note: `تحذير: بصمة SHA-256 لا تطابق بيانات الصفقة ${t.symbol}`,
            });
          }
          return;
        }
        expectedPrev = t.entryHash!;
      }
      if (alive) {
        setChainValid({
          ok: true,
          checked: chained.length,
          note: chained.length
            ? `تم التحقق من سلامة ${chained.length} سجل ببصمة SHA-256 (تخزين محلي — لا يمنع مسح بيانات المتصفح)`
            : 'جاهز لتسجيل أول صفقة ببصمة SHA-256 متسلسلة',
        });
      }
    })();
    return () => {
      alive = false;
    };
  }, [state.trades]);

  const setStartingBalance = useCallback((v: number) => {
    if (!Number.isFinite(v) || v <= 0) return;
    setState((prev) => ({ ...prev, startingBalanceUsd: v }));
  }, []);

  const openTrade = useCallback(
    async (input: {
      symbol: string;
      base: string;
      amountUsd: number;
      entryPrice: number;
      stopLoss?: number | null;
      takeProfit?: number | null;
      note?: string;
      strategyVersion?: string;
      modelVersion?: string | number | null;
    }) => {
      const effEntry = input.entryPrice * (1 + SLIP_SIDE);
      const buyFee = input.amountUsd * FEE_SIDE;
      const openedAt = Math.floor(Date.now() / 1000);
      const id = `pt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const entryRounded = Number(effEntry.toPrecision(14));
      const baseTrade = {
        id,
        symbol: input.symbol.toUpperCase(),
        base: input.base.toUpperCase(),
        openedAt,
        amountUsd: input.amountUsd,
        entryPrice: entryRounded,
        stopLoss: input.stopLoss ?? null,
        takeProfit: input.takeProfit ?? null,
        feeUsd: Number(buyFee.toFixed(4)),
        note: (input.note ?? '').trim(),
        strategyVersion: input.strategyVersion ?? 'OR-v4.0',
        modelVersion: input.modelVersion ?? null,
        priceSnapshot: input.entryPrice,
      };
      // Append-only hash chain linking to previous latest chained entry
      const lastChained = state.trades.find((t) => Boolean(t.entryHash));
      const prevHash = lastChained?.entryHash ?? GENESIS_HASH;
      const entryHash = await sha256Hex(canonicalEntryPayload({ ...baseTrade, prevHash }));
      const trade: PaperTrade = {
        ...baseTrade,
        status: 'OPEN',
        closedAt: null,
        exitPrice: null,
        realizedPnlUsd: null,
        realizedPnlPct: null,
        prevHash,
        entryHash,
        closeHash: null,
      };
      setState((prev) => ({ ...prev, trades: [trade, ...prev.trades] }));
      return trade;
    },
    [state.trades],
  );

  const closeTrade = useCallback(async (id: string, livePrice: number) => {
    if (!Number.isFinite(livePrice) || livePrice <= 0) return;
    const closedAt = Math.floor(Date.now() / 1000);
    const target = state.trades.find((t) => t.id === id && t.status === 'OPEN');
    if (!target) return;
    const effExit = livePrice * (1 - SLIP_SIDE);
    const qty = target.amountUsd / target.entryPrice;
    const grossValue = qty * effExit;
    const sellFee = grossValue * FEE_SIDE;
    const totalFee = target.feeUsd + sellFee;
    const netPnl = grossValue - target.amountUsd - totalFee;
    const netPct = (netPnl / target.amountUsd) * 100;
    const closeHash = await sha256Hex(
      JSON.stringify({
        entryHash: target.entryHash ?? GENESIS_HASH,
        closedAt,
        exitPrice: Number(effExit.toFixed(8)),
        netPnl: Number(netPnl.toFixed(2)),
      }),
    );
    setState((prev) => ({
      ...prev,
      trades: prev.trades.map((t) =>
        t.id === id && t.status === 'OPEN'
          ? {
              ...t,
              status: 'CLOSED',
              closedAt,
              exitPrice: Number(effExit.toFixed(8)),
              feeUsd: Number(totalFee.toFixed(4)),
              realizedPnlUsd: Number(netPnl.toFixed(2)),
              realizedPnlPct: Number(netPct.toFixed(2)),
              closeHash,
            }
          : t,
      ),
    }));
  }, [state.trades]);

  const resetLedger = useCallback(() => {
    setState((prev) => ({ ...prev, trades: [] }));
  }, []);

  const stats = useMemo(() => {
    const closed = state.trades.filter((t) => t.status === 'CLOSED' && t.realizedPnlUsd !== null);
    const wins = closed.filter((t) => (t.realizedPnlUsd ?? 0) > 0);
    const losses = closed.filter((t) => (t.realizedPnlUsd ?? 0) <= 0);
    const grossWin = wins.reduce((s, t) => s + (t.realizedPnlUsd ?? 0), 0);
    const grossLoss = Math.abs(losses.reduce((s, t) => s + (t.realizedPnlUsd ?? 0), 0));
    const realizedPnlUsd = closed.reduce((s, t) => s + (t.realizedPnlUsd ?? 0), 0);
    const openCapitalUsd = state.trades.filter((t) => t.status === 'OPEN').reduce((s, t) => s + t.amountUsd, 0);
    const cashUsd = Math.max(0, state.startingBalanceUsd + realizedPnlUsd - openCapitalUsd - state.trades.filter(x=>x.status==='OPEN').reduce((n,x)=>n+x.feeUsd,0));
    const profitFactor = grossLoss > 0 ? grossWin / grossLoss : NaN;

    const chrono = [...closed].sort((a, b) => (a.closedAt ?? 0) - (b.closedAt ?? 0));
    let eq = state.startingBalanceUsd;
    let peak = eq;
    let maxDdPct = 0;
    for (const t of chrono) {
      eq += t.realizedPnlUsd ?? 0;
      if (eq > peak) peak = eq;
      const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
      if (dd > maxDdPct) maxDdPct = dd;
    }

    return {
      totalTrades: state.trades.length,
      openCount: state.trades.filter((t) => t.status === 'OPEN').length,
      closedCount: closed.length,
      winCount: wins.length,
      lossCount: losses.length,
      winRatePct: closed.length ? (wins.length / closed.length) * 100 : null,
      profitFactor: Number(profitFactor.toFixed(2)),
      realizedPnlUsd: Number(realizedPnlUsd.toFixed(2)),
      openCapitalUsd: Number(openCapitalUsd.toFixed(2)),
      cashUsd: Number(cashUsd.toFixed(2)),
      maxDdPct: Number(maxDdPct.toFixed(2)),
    };
  }, [state]);

  return {
    startingBalanceUsd: state.startingBalanceUsd,
    trades: state.trades,
    stats,
    chainValid,
    setStartingBalance,
    openTrade,
    closeTrade,
    resetLedger,
  };
}
