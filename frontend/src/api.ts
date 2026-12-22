import {
  edgeAdvisor,
  edgeAdvisorHistory,
  edgeAiStatus,
  edgeAnalysis,
  edgeDecision,
  edgeKlines,
  edgeMarketPulse,
  edgeOptimal,
  edgeOverview,
  edgeSignals,
  edgeTelegramStatus,
} from './edge/engine';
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

export const EDGE_MODE =
  (import.meta as { env?: Record<string, string> }).env?.VITE_EDGE_MODE === '1';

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

export const api = EDGE_MODE
  ? {
      overview: edgeOverview,
      optimal: edgeOptimal,
      advisor: edgeAdvisor,
      advisorHistory: () => edgeAdvisorHistory(),
      telegramStatus: edgeTelegramStatus,
      telegramTest: async () => ({
        ok: false,
        message:
          'في وضع GitHub Pages السحابي، رسائل تليجرام بتتبعت تلقائياً من GitHub Actions عند إضافة Secrets (TELEGRAM_BOT_TOKEN وTELEGRAM_CHAT_ID).',
      }),
      marketPulse: edgeMarketPulse,
      decision: edgeDecision,
      klines: edgeKlines,
      analysis: edgeAnalysis,
      signals: edgeSignals,
      aiStatus: edgeAiStatus,
      retrain: async () => {
        throw new Error(
          'الذكاء الاصطناعي في وضع السحابة يتدرب تلقائياً عبر GitHub Actions كل 30 دقيقة (أو يمكنك تشغيله يدوياً من تبويب Actions على GitHub).',
        );
      },
    }
  : {
      overview: () => request<Overview>('/api/overview'),
      optimal: () => request<OptimalResponse>('/api/optimal'),
      advisor: () => request<AdvisorDecision>('/api/advisor'),
      advisorHistory: (limit = 50) =>
        request<AdvisorHistoryResponse>(`/api/advisor/history?limit=${limit}`),
      telegramStatus: () => request<TelegramStatus>('/api/telegram/status'),
      telegramTest: () =>
        request<{ ok: boolean; message: string }>('/api/telegram/test', { method: 'POST' }),
      marketPulse: () => request<MarketPulse>('/api/market-pulse'),
      decision: (symbol: string) =>
        request<CoinDecision>(`/api/decision/${encodeURIComponent(symbol)}`),
      klines: (symbol: string, interval: Interval, limit = 500) =>
        request<Kline[]>(
          `/api/klines/${encodeURIComponent(symbol)}?interval=${interval}&limit=${limit}`,
        ),
      analysis: (symbol: string, interval: Interval) =>
        request<Analysis>(`/api/analysis/${encodeURIComponent(symbol)}?interval=${interval}`),
      signals: (limit = 100) => request<SignalRow[]>(`/api/signals?limit=${limit}`),
      aiStatus: () => request<AiStatus>('/api/ai/status'),
      retrain: () => request<{ ok: boolean }>('/api/ai/retrain', { method: 'POST' }),
    };

export function wsUrl(path: string): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${path}`;
}
