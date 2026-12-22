import { useCallback, useEffect, useState } from 'react';

export interface PortfolioPosition {
  id: string;
  symbol: string;
  base: string;
  amountUsd: number;
  entryPrice: number;
  addedAt: number;
}

interface PortfolioState {
  budget: number;
  positions: PortfolioPosition[];
}

const KEY = 'crypto_ai_portfolio_v1';

function loadInitial(): PortfolioState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return {
          budget: typeof parsed.budget === 'number' && parsed.budget >= 0 ? parsed.budget : 1000,
          positions: Array.isArray(parsed.positions) ? parsed.positions : [],
        };
      }
    }
  } catch {
    /* ignore */
  }
  return { budget: 1000, positions: [] };
}

export function usePortfolio() {
  const [state, setState] = useState<PortfolioState>(loadInitial);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* ignore */
    }
  }, [state]);

  const setBudget = useCallback((budget: number) => {
    setState((prev) => ({ ...prev, budget: Math.max(0, Number.isFinite(budget) ? budget : 0) }));
  }, []);

  const addPosition = useCallback(
    (pos: Omit<PortfolioPosition, 'id' | 'addedAt'>) => {
      const entry: PortfolioPosition = {
        ...pos,
        id: `${pos.symbol}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        addedAt: Math.floor(Date.now() / 1000),
      };
      setState((prev) => ({ ...prev, positions: [entry, ...prev.positions] }));
    },
    [],
  );

  const removePosition = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      positions: prev.positions.filter((p) => p.id !== id),
    }));
  }, []);

  const clearAll = useCallback(() => {
    setState((prev) => ({ ...prev, positions: [] }));
  }, []);

  return {
    budget: state.budget,
    positions: state.positions,
    setBudget,
    addPosition,
    removePosition,
    clearAll,
  };
}
