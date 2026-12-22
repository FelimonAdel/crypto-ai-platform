import { useEffect, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { aiStatusLabel, fmtPct, fmtPrice, signalClass, signalLabel } from '../format';
import { useLive } from '../live/LiveContext';

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);
  return (
    <span className="clock num" title="الوقت المحلي">
      {now.toLocaleTimeString('en-GB')}
    </span>
  );
}

const CONN_LABEL = { open: 'متصل لايف', connecting: 'بيتصل...', closed: 'غير متصل' } as const;

export function Header() {
  const { conn, aiStatus, aiMessage } = useLive();
  return (
    <header className="header">
      <div className="header-inner">
        <Link to="/" className="brand">
          <span className="brand-logo">◆</span>
          <span className="brand-text">
            كريبتو <b>AI</b>
          </span>
        </Link>
        <nav className="nav">
          <NavLink to="/" end>
            الخلاصة
          </NavLink>
          <NavLink to="/market">السوق</NavLink>
          <NavLink to="/portfolio">محفظتي</NavLink>
          <NavLink to="/signals">الإشارات</NavLink>
          <NavLink to="/ai">الـ AI</NavLink>
        </nav>
        <div className="header-right">
          <Link to="/ai" className={`ai-badge ai-${aiStatus ?? 'unknown'}`} title={aiMessage ?? ''}>
            <span className="ai-icon">🧠</span>
            <span>{aiStatusLabel(aiStatus)}</span>
          </Link>
          <span className={`conn conn-${conn}`} title={CONN_LABEL[conn]}>
            <span className="dot" />
            <span className="conn-label">{CONN_LABEL[conn]}</span>
          </span>
          <Clock />
        </div>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="footer">
      ⚠️ تحليلات وتوقعات بالذكاء الاصطناعي وليست نصيحة مالية
    </footer>
  );
}

export function BottomNav() {
  return (
    <nav className="bottom-nav" aria-label="التنقل السريع">
      <NavLink to="/" end className="bottom-nav-item">
        <span className="bn-icon">⚡</span>
        <span>الخلاصة</span>
      </NavLink>
      <NavLink to="/market" className="bottom-nav-item">
        <span className="bn-icon">📊</span>
        <span>السوق</span>
      </NavLink>
      <NavLink to="/portfolio" className="bottom-nav-item">
        <span className="bn-icon">💼</span>
        <span>محفظتي</span>
      </NavLink>
      <NavLink to="/signals" className="bottom-nav-item">
        <span className="bn-icon">🔔</span>
        <span>السجل</span>
      </NavLink>
      <NavLink to="/ai" className="bottom-nav-item">
        <span className="bn-icon">🧠</span>
        <span>الـ AI</span>
      </NavLink>
    </nav>
  );
}

export function Toasts() {
  const { toasts, dismissToast } = useLive();
  const navigate = useNavigate();
  return (
    <div className="toasts">
      {toasts.map(({ id, signal }) => (
        <div
          key={id}
          className={`toast ${signalClass(signal.signal)}-border`}
          onClick={() => {
            dismissToast(id);
            navigate(`/coin/${signal.symbol}`);
          }}
        >
          <div className="toast-head">
            <span className="toast-title">🔔 إشارة جديدة</span>
            <button
              className="toast-close"
              onClick={(e) => {
                e.stopPropagation();
                dismissToast(id);
              }}
              aria-label="إغلاق"
            >
              ×
            </button>
          </div>
          <div className="toast-body">
            <b className="num">{signal.symbol}</b>
            <span className={`sig-badge ${signalClass(signal.signal)}`}>{signalLabel(signal.signal)}</span>
            <span className="num muted">@ {fmtPrice(signal.price)}</span>
            {typeof signal.score === 'number' && (
              <span className="num small muted">النتيجة {fmtPct(signal.score, 0).replace('%', '')}</span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
