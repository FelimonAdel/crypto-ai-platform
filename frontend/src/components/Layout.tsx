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

import { useCentralBrain } from '../core/centralBrain';

export function Header() {
  const { conn, aiStatus, aiMessage } = useLive();
  const { lang, setLang } = useCentralBrain();
  const en = lang === 'en';
  const [refreshing, setRefreshing] = useState(false);

  const handleHardRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update().catch(() => undefined)));
      }
    } catch {
      // ignore cache errors and still reload
    }
    window.location.reload();
  };

  return (
    <header className="header">
      <div className="header-inner">
        <Link to="/" className="brand">
          <span className="brand-logo">◆</span>
          <span className="brand-text">
            FELO <b>CRYPTO</b>
          </span>
        </Link>
        <nav className="nav">
          <NavLink to="/" end>
            {en ? '🎯 Decisions' : '🎯 قراراتي'}
          </NavLink>
          <NavLink to="/market">{en ? 'Market' : 'السوق'}</NavLink>
          <NavLink to="/portfolio">{en ? 'Money' : 'فلوسي'}</NavLink>
          <NavLink to="/tools">{en ? 'Tools' : 'الأدوات'}</NavLink>
        </nav>
        <div className="header-right">
          <button
            type="button"
            onClick={() => setLang(en ? 'ar' : 'en')}
            className="btn ghost small"
            title={en ? 'Switch to Arabic' : 'Switch to English'}
            style={{ padding: '4px 7px', minWidth: 0, fontSize: '0.72rem', borderRadius: 999 }}
          >
            {en ? 'AR' : 'EN'}
          </button>
          <button
            type="button"
            onClick={handleHardRefresh}
            className="btn ghost small"
            title={en ? 'Hard refresh app' : 'تحديث التطبيق لآخر نسخة'}
            aria-label="تحديث التطبيق"
            style={{
              padding: '4px 9px',
              minWidth: 0,
              fontSize: '1rem',
              lineHeight: 1,
              borderRadius: 999,
            }}
          >
            {refreshing ? '…' : '↻'}
          </button>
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
      ⚠️ FELO CRYPTO INTELLIGENCE — تحليلات ومحاكاة Spot فقط وليست نصيحة مالية
    </footer>
  );
}

export function BottomNav() {
  const { lang } = useCentralBrain();
  const en = lang === 'en';
  return (
    <nav className="bottom-nav" aria-label="التنقل الرئيسي">
      <NavLink to="/" end className="bottom-nav-item">
        <span className="bn-icon">🎯</span>
        <span>{en ? 'Decisions' : 'قراراتي'}</span>
      </NavLink>
      <NavLink to="/market" className="bottom-nav-item">
        <span className="bn-icon">📊</span>
        <span>{en ? 'Market' : 'السوق'}</span>
      </NavLink>
      <NavLink to="/portfolio" className="bottom-nav-item">
        <span className="bn-icon">💼</span>
        <span>{en ? 'Money' : 'فلوسي'}</span>
      </NavLink>
      <NavLink to="/tools" className="bottom-nav-item">
        <span className="bn-icon">🧰</span>
        <span>{en ? 'Tools' : 'الأدوات'}</span>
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
