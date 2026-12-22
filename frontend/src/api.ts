import type {
  AdvisorDecision,
  AdvisorHistoryResponse,
  AiStatus,
  Analysis,
  CoinDecision,
  Interval,
  Kline,
  MarketPulse,
  OptimalResponse,
  Overview,
  SignalRow,
  TelegramStatus,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { Accept: 'application/json' }, ...init });
  if (!res.ok) {
    let detail = '';
    try {
      const body = await res.json();
      detail = body?.detail ? String(body.detail) : '';
    } catch {
      /* ignore */
    }
    throw new Error(`HTTP ${res.status}${detail ? ` – ${detail}` : ''}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  overview: () => request<Overview>('/api/overview'),
  optimal: () => request<OptimalResponse>('/api/optimal'),
  advisor: () => request<AdvisorDecision>('/api/advisor'),
  advisorHistory: (limit = 50) => request<AdvisorHistoryResponse>(`/api/advisor/history?limit=${limit}`),
  telegramStatus: () => request<TelegramStatus>('/api/telegram/status'),
  telegramTest: () => request<{ ok: boolean; message: string }>('/api/telegram/test', { method: 'POST' }),
  marketPulse: () => request<MarketPulse>('/api/market-pulse'),
  decision: (symbol: string) => request<CoinDecision>(`/api/decision/${encodeURIComponent(symbol)}`),
  klines: (symbol: string, interval: Interval, limit = 500) =>
    request<Kline[]>(`/api/klines/${encodeURIComponent(symbol)}?interval=${interval}&limit=${limit}`),
  analysis: (symbol: string, interval: Interval) =>
    request<Analysis>(`/api/analysis/${encodeURIComponent(symbol)}?interval=${interval}`),
  signals: (limit = 100) => request<SignalRow[]>(`/api/signals?limit=${limit}`),
  aiStatus: () => request<AiStatus>('/api/ai/status'),
  retrain: () => request<{ ok: boolean }>('/api/ai/retrain', { method: 'POST' }),
};

export function wsUrl(path = '/ws/live'): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${path}`;
}
