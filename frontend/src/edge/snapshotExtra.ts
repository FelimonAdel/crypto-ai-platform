/**
 * Loader for extended snapshot blocks (macro global dominance, live FX rates, backtest report, news)
 * exported by GitHub Actions into ai-snapshot.json, with direct CORS-safe CoinGecko fallback.
 */
import type { BacktestReport, MacroPayload, NewsHeadline } from '../types';

export interface SnapshotExtra {
  generated_at?: number;
  macro?: MacroPayload | null;
  backtest_report?: BacktestReport | null;
  news?: {
    score?: number;
    verdict?: string;
    summary?: string;
    headlines?: NewsHeadline[];
    analysts?: {
      score?: number;
      verdict?: string;
      summary?: string;
      headlines?: NewsHeadline[];
    };
  } | null;
  telegram?: { configured?: boolean } | null;
}

const BASE = (import.meta.env.VITE_BASE_PATH as string | undefined) ?? '/';
const SNAP_URL = `${BASE.endsWith('/') ? BASE : `${BASE}/`}data/ai-snapshot.json`;

export async function fetchSnapshotExtra(): Promise<SnapshotExtra> {
  let out: SnapshotExtra = {};
  try {
    const r = await fetch(`${SNAP_URL}?t=${Math.floor(Date.now() / 60_000)}`);
    if (r.ok) {
      const json = (await r.json()) as SnapshotExtra;
      out = json;
    }
  } catch {
    /* ignore */
  }
  // If snapshot macro is missing (e.g. before next cloud cycle), fetch CoinGecko live directly
  if (!out.macro?.btc_dom) {
    try {
      const cg = await fetch('https://api.coingecko.com/api/v3/global');
      if (cg.ok) {
        const gd = ((await cg.json()) as { data?: Record<string, unknown> }).data ?? {};
        const pct = (gd.market_cap_percentage as Record<string, number> | undefined) ?? {};
        const mcapMap = (gd.total_market_cap as Record<string, number> | undefined) ?? {};
        const btcD = pct.btc ? Number(pct.btc.toFixed(2)) : null;
        out.macro = {
          btc_dom: btcD,
          eth_dom: pct.eth ? Number(pct.eth.toFixed(2)) : null,
          total_mcap_usd: mcapMap.usd ?? null,
          mcap_change_24h_pct:
            typeof gd.market_cap_change_percentage_24h_usd === 'number'
              ? Number(gd.market_cap_change_percentage_24h_usd.toFixed(2))
              : null,
          alt_season_note:
            btcD && btcD >= 56
              ? 'هيمنة بيتكوين مرتفعة (حذر في العملات البديلة)'
              : btcD && btcD <= 48
                ? 'مؤشر بداية موسم عملات بديلة (Alt Season)'
                : 'توازن نسبي بين البيتكوين والعملات البديلة',
          fx_rates: out.macro?.fx_rates ?? { USDT: 1, USDC: 1, USD: 1 },
          updated_at: Math.floor(Date.now() / 1000),
        };
      }
    } catch {
      /* ignore */
    }
  }
  return out;
}
