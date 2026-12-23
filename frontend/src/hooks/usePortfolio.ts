/**
 * Thin compatibility wrapper delegating directly to CentralBrain SSOT.
 * Guarantees ZERO isolated portfolio copies or divergent P&L math across pages.
 */
import { useCentralBrain } from '../core/centralBrain';
import type { PortfolioPosition } from '../core/types';

export type { PortfolioPosition };

export function usePortfolio() {
  const b = useCentralBrain();
  return {
    version: b.portfolio.version,
    budget: b.portfolio.budget,
    depositsUsd: b.portfolio.depositsUsd,
    withdrawalsUsd: b.portfolio.withdrawalsUsd,
    positions: b.portfolio.positions,
    executions: b.portfolio.executions,
    summary: b.portfolioSummary,
    setBudget: b.setBudget,
    recordDeposit: b.recordDeposit,
    recordWithdrawal: b.recordWithdrawal,
    addPosition: b.addPosition,
    executePartialSell: b.executePartialSell,
    removePosition: b.removePosition,
    clearAll: b.clearAllPositions,
  };
}
