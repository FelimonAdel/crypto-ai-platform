import type { Signal, Trend } from './types';

export const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Number of decimals appropriate for a price (small coins need more). */
export function priceDecimals(p: number | null | undefined): number {
  if (!isNum(p) || p === 0) return 2;
  const a = Math.abs(p);
  if (a >= 1000) return 2;
  if (a >= 1) return 4;
  // e.g. 0.0234 -> 5 decimals, 0.00001234 -> 8
  const d = Math.ceil(-Math.log10(a)) + 3;
  return Math.min(Math.max(d, 4), 10);
}

export function fmtPrice(p: number | null | undefined): string {
  if (!isNum(p)) return '—';
  const d = priceDecimals(p);
  const a = Math.abs(p);
  return p.toLocaleString('en-US', {
    minimumFractionDigits: a >= 1000 ? 2 : Math.min(d, 2),
    maximumFractionDigits: d,
  });
}

export function fmtVolume(v: number | null | undefined): string {
  if (!isNum(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (a >= 1e3) return (v / 1e3).toFixed(1) + 'K';
  return v.toFixed(0);
}

export function fmtNum(v: number | null | undefined, digits = 2): string {
  if (!isNum(v)) return '—';
  return v.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

export function fmtPct(v: number | null | undefined, digits = 2, sign = true): string {
  if (!isNum(v)) return '—';
  return `${sign && v > 0 ? '+' : ''}${v.toFixed(digits)}%`;
}

/** 0..1 ratio -> "71%" */
export function fmtRatio(v: number | null | undefined, digits = 0): string {
  if (!isNum(v)) return '—';
  return `${(v * 100).toFixed(digits)}%`;
}

export function pnlClass(v: number | null | undefined): string {
  if (!isNum(v) || v === 0) return 'neutral';
  return v > 0 ? 'up' : 'down';
}

export function fmtTime(sec: number | null | undefined, withDate = true): string {
  if (!isNum(sec)) return '—';
  const d = new Date(sec * 1000);
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (!withDate) return time;
  const date = d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' });
  return `${date} ${time}`;
}

export function timeAgo(sec: number | null | undefined): string {
  if (!isNum(sec)) return '—';
  const diff = Math.floor(Date.now() / 1000 - sec);
  if (diff < 0) {
    const f = -diff;
    if (f < 60) return `بعد ${f} ث`;
    if (f < 3600) return `بعد ${Math.floor(f / 60)} د`;
    if (f < 86400) return `بعد ${Math.floor(f / 3600)} س`;
    return `بعد ${Math.floor(f / 86400)} يوم`;
  }
  if (diff < 60) return `من ${diff} ث`;
  if (diff < 3600) return `من ${Math.floor(diff / 60)} د`;
  if (diff < 86400) return `من ${Math.floor(diff / 3600)} س`;
  return `من ${Math.floor(diff / 86400)} يوم`;
}

export const SIGNAL_LABEL: Record<Signal, string> = {
  STRONG_BUY: 'شراء قوي',
  BUY: 'شراء',
  HOLD: 'انتظار',
  SELL: 'بيع',
  STRONG_SELL: 'بيع قوي',
};

export function signalLabel(s: string | null | undefined): string {
  if (!s) return 'جاري التحليل...';
  return (SIGNAL_LABEL as Record<string, string>)[s] ?? s;
}

export function signalClass(s: string | null | undefined): string {
  switch (s) {
    case 'STRONG_BUY':
      return 'sig-strong-buy';
    case 'BUY':
      return 'sig-buy';
    case 'SELL':
      return 'sig-sell';
    case 'STRONG_SELL':
      return 'sig-strong-sell';
    case 'HOLD':
      return 'sig-hold';
    default:
      return 'sig-none';
  }
}

export const isBuy = (s: string | null | undefined) => s === 'BUY' || s === 'STRONG_BUY';
export const isSell = (s: string | null | undefined) => s === 'SELL' || s === 'STRONG_SELL';

export const TREND_LABEL: Record<Trend, string> = { UP: 'صاعد', DOWN: 'هابط', SIDEWAYS: 'عرضي' };

export function trendLabel(t: string | null | undefined): string {
  if (!t) return '—';
  return (TREND_LABEL as Record<string, string>)[t] ?? t;
}

export function aiStatusLabel(s: string | null | undefined): string {
  switch (s) {
    case 'idle':
      return 'جاهز';
    case 'training':
      return 'بيتدرّب دلوقتي';
    case 'warming_up':
      return 'بيجهّز البيانات';
    case null:
    case undefined:
    case '':
      return 'غير معروف';
    default:
      return s;
  }
}

export function scoreColor(score: number | null | undefined): string {
  if (!isNum(score)) return 'var(--muted)';
  if (score >= 50) return 'var(--green-strong)';
  if (score >= 15) return 'var(--green)';
  if (score <= -50) return 'var(--red-strong)';
  if (score <= -15) return 'var(--red)';
  return 'var(--yellow)';
}
