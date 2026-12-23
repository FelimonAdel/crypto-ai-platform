import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_RISK_CONFIG, type RiskConfig } from '../edge/risk';

const KEY = 'felo_risk_config_v1';

function loadInitial(): RiskConfig {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (p && typeof p === 'object') {
        return { ...DEFAULT_RISK_CONFIG, ...p };
      }
    }
  } catch {
    /* ignore */
  }
  return DEFAULT_RISK_CONFIG;
}

export function useRiskSettings() {
  const [config, setConfig] = useState<RiskConfig>(loadInitial);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(config));
    } catch {
      /* ignore */
    }
  }, [config]);

  const update = useCallback(<K extends keyof RiskConfig>(key: K, val: RiskConfig[K]) => {
    setConfig((prev) => ({ ...prev, [key]: val }));
  }, []);

  const reset = useCallback(() => setConfig(DEFAULT_RISK_CONFIG), []);

  return { config, update, reset };
}
