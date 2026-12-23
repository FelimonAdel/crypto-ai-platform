/**
 * Thin compatibility wrapper delegating directly to CentralBrain SSOT.
 * Changing any risk limit immediately increments riskConfigVersion and re-evaluates Central Decisions.
 */
import { useCentralBrain } from '../core/centralBrain';

export function useRiskSettings() {
  const b = useCentralBrain();
  return {
    config: b.riskConfig,
    version: b.riskConfigVersion,
    update: b.updateRiskConfig,
    reset: b.resetRiskConfig,
  };
}
