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
}

interface PaperState {
  startingBalanceUsd: number;
  trades: PaperTrade[];
}

const KEY = 'felo_paper_trading_v1';
const FEE_SIDE = 0.001; // 0.1% Binance Spot per side
const SLIP_SIDE = 0.0005; // 0.05% conservative slippage per side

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

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* ignore */
    }
  }, [state]);

  const setStartingBalance = useCallback((v: number) => {
    if (!Number.isFinite(v) || v <= 0) return;
    setState((prev) => ({ ...prev, startingBalanceUsd: v }));
  }, []);

  const openTrade = useCallback(
    (input: {
      symbol: string;
      base: string;
      amountUsd: number;
      entryPrice: number;
      stopLoss?: number | null;
      takeProfit?: number | null;
      note?: string;
    }) => {
      const effEntry = input.entryPrice * (1 + SLIP_SIDE);
      const buyFee = input.amountUsd * FEE_SIDE;
      const trade: PaperTrade = {
        id: `pt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        symbol: input.symbol.toUpperCase(),
        base: input.base.toUpperCase(),
        status: 'OPEN',
        openedAt: Math.floor(Date.now() / 1000),
        closedAt: null,
        amountUsd: input.amountUsd,
        entryPrice: Number(effEntry.toFixed(8)),
        stopLoss: input.stopLoss ?? null,
        takeProfit: input.takeProfit ?? null,
        exitPrice: null,
        feeUsd: Number(buyFee.toFixed(4)),
        realizedPnlUsd: null,
        realizedPnlPct: null,
        note: (input.note ?? '').trim(),
      };
      // Immutable prepend (existing closed trades cannot be tampered with)
      setState((prev) => ({ ...prev, trades: [trade, ...prev.trades] }));
      return trade;
    },
    [],
  );

  const closeTrade = useCallback((id: string, livePrice: number) => {
    if (!Number.isFinite(livePrice) || livePrice <= 0) return;
    setState((prev) => ({
      ...prev,
      trades: prev.trades.map((t) => {
        if (t.id !== id || t.status !== 'OPEN') return t;
        const effExit = livePrice * (1 - SLIP_SIDE);
        const qty = t.amountUsd / t.entryPrice;
        const grossValue = qty * effExit;
        const sellFee = grossValue * FEE_SIDE;
        const totalFee = t.feeUsd + sellFee;
        const netPnl = grossValue - t.amountUsd - totalFee;
        const netPct = (netPnl / t.amountUsd) * 100;
        return {
          ...t,
          status: 'CLOSED',
          closedAt: Math.floor(Date.now() / 1000),
          exitPrice: Number(effExit.toFixed(8)),
          feeUsd: Number(totalFee.toFixed(4)),
          realizedPnlUsd: Number(netPnl.toFixed(2)),
          realizedPnlPct: Number(netPct.toFixed(2)),
        };
      }),
    }));
  }, []);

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
    const cashUsd = Math.max(0, state.startingBalanceUsd + realizedPnlUsd - openCapitalUsd);
    const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 9.99 : 0;

    // Max drawdown across chronological closed trades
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
    setStartingBalance,
    openTrade,
    closeTrade,
    resetLedger,
  };
}
