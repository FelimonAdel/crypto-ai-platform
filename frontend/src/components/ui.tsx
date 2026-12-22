import { memo } from 'react';
import { fmtPct, fmtPrice, isNum, scoreColor, signalClass, signalLabel } from '../format';

export const SignalBadge = memo(function SignalBadge({ signal, large }: { signal: string | null | undefined; large?: boolean }) {
  return <span className={`sig-badge ${signalClass(signal)}${large ? ' large' : ''}`}>{signalLabel(signal)}</span>;
});

/** Horizontal score bar for -100..100 centered at 0 */
export const ScoreBar = memo(function ScoreBar({ score }: { score: number | null | undefined }) {
  if (!isNum(score)) return <span className="muted small">—</span>;
  const s = Math.max(-100, Math.min(100, score));
  const w = Math.abs(s) / 2; // percent of full width (half bar = 50%)
  const color = scoreColor(s);
  return (
    <div className="score-bar" title={`النتيجة ${s.toFixed(1)}`}>
      <div className="score-track">
        <div className="score-center" />
        <div
          className="score-fill"
          style={{
            width: `${w}%`,
            background: color,
            // track is LTR: negatives grow to the left of center, positives to the right
            left: s >= 0 ? '50%' : `${50 - w}%`,
          }}
        />
      </div>
      <span className="num score-val" style={{ color }}>
        {s > 0 ? '+' : ''}
        {s.toFixed(0)}
      </span>
    </div>
  );
});

/** Semi-circular gauge for -100..100 */
export function ScoreGauge({ score, size = 180 }: { score: number | null | undefined; size?: number }) {
  const s = isNum(score) ? Math.max(-100, Math.min(100, score)) : 0;
  const angle = (s / 100) * 90; // -90..90 deg
  const color = scoreColor(isNum(score) ? s : null);
  const r = 70;
  const cx = 90;
  const cy = 88;
  const arc = (from: number, to: number) => {
    const a1 = ((from - 90) * Math.PI) / 180;
    const a2 = ((to - 90) * Math.PI) / 180;
    const x1 = cx + r * Math.cos(a1);
    const y1 = cy + r * Math.sin(a1);
    const x2 = cx + r * Math.cos(a2);
    const y2 = cy + r * Math.sin(a2);
    return `M ${x1} ${y1} A ${r} ${r} 0 0 1 ${x2} ${y2}`;
  };
  const rad = ((angle - 90) * Math.PI) / 180;
  const nx = cx + (r - 12) * Math.cos(rad);
  const ny = cy + (r - 12) * Math.sin(rad);
  return (
    <svg width={size} height={size * 0.6} viewBox="0 0 180 108" className="gauge" style={{ direction: 'ltr' }}>
      <path d={arc(-90, -45)} stroke="var(--red-strong)" strokeWidth="12" fill="none" />
      <path d={arc(-45, -9)} stroke="var(--red)" strokeWidth="12" fill="none" />
      <path d={arc(-9, 9)} stroke="var(--yellow)" strokeWidth="12" fill="none" />
      <path d={arc(9, 45)} stroke="var(--green)" strokeWidth="12" fill="none" />
      <path d={arc(45, 90)} stroke="var(--green-strong)" strokeWidth="12" fill="none" />
      {isNum(score) && (
        <>
          <line x1={cx} y1={cy} x2={nx} y2={ny} stroke="var(--text)" strokeWidth="3" strokeLinecap="round" />
          <circle cx={cx} cy={cy} r="5" fill="var(--text)" />
        </>
      )}
      <text x={cx} y={cy - 22} textAnchor="middle" fill={color} fontSize="22" fontWeight="800">
        {isNum(score) ? `${s > 0 ? '+' : ''}${s.toFixed(0)}` : '—'}
      </text>
    </svg>
  );
}

export function Pct({ v, digits = 2 }: { v: number | null | undefined; digits?: number }) {
  const cls = !isNum(v) || v === 0 ? 'neutral' : v > 0 ? 'up' : 'down';
  return <span className={`num ${cls}`}>{fmtPct(v, digits)}</span>;
}

export function Price({ v }: { v: number | null | undefined }) {
  return <span className="num">{fmtPrice(v)}</span>;
}

export function Loading({ text = 'جاري التحميل...' }: { text?: string }) {
  return (
    <div className="loading">
      <div className="spinner" />
      <span>{text}</span>
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: string; onRetry?: () => void }) {
  return (
    <div className="error-box">
      <span>⚠️ مش قادرين نوصل للسيرفر: <span className="num">{error}</span></span>
      {onRetry && (
        <button className="btn small" onClick={onRetry}>
          حاول تاني
        </button>
      )}
    </div>
  );
}

/** Small horizontal progress bar for 0..1 values */
export function RatioBar({ v, color }: { v: number | null | undefined; color?: string }) {
  if (!isNum(v)) return <span className="muted small">—</span>;
  const p = Math.max(0, Math.min(1, v)) * 100;
  return (
    <div className="ratio-bar">
      <div className="ratio-track">
        <div className="ratio-fill" style={{ width: `${p}%`, background: color ?? 'var(--accent)' }} />
      </div>
      <span className="num small">{p.toFixed(0)}%</span>
    </div>
  );
}
