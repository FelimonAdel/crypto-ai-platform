import { useEffect, useState } from 'react';
import { Link, NavLink, useNavigate, useLocation } from 'react-router-dom';
import { LayoutDashboard, Wallet, ChartNoAxesCombined, Blocks, RefreshCw, Search, Activity } from 'lucide-react';
import { fmtPct, fmtPrice, signalClass, signalLabel } from '../format';
import { useLive } from '../live/LiveContext';
import { useCentralBrain } from '../core/centralBrain';
import { SearchPairs } from './DeskUI';
import { usable } from '../live/quotes';

function Navigation({ mobile = false }: { mobile?: boolean }) {
  const en = useCentralBrain().lang === 'en';
  const links = [
    { to: '/', icon: LayoutDashboard, label: en ? 'Overview' : 'الرئيسية' },
    { to: '/market', icon: ChartNoAxesCombined, label: en ? 'Market' : 'السوق' },
    { to: '/portfolio', icon: Wallet, label: en ? 'Portfolio' : 'محفظتي' },
    { to: '/tools', icon: Blocks, label: en ? 'Tools' : 'الأدوات' },
  ];
  return (
    <nav className={mobile ? 'desk-bottom' : 'desk-nav'} aria-label={en ? 'Navigation' : 'التنقل'}>
      {links.map(({ to, icon: Icon, label }) => (
        <NavLink key={to} to={to} end={to === '/'}>
          <Icon size={mobile ? 21 : 18} />
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

export function Header() {
  const { lang, setLang, prices, reevaluateNow, scanStats } = useCentralBrain();
  const { conn } = useLive();
  const en = lang === 'en';
  const [open, setOpen] = useState(false);
  const [rotating, rotate] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
    setOpen(false);
  }, [pathname]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((v) => !v);
      }
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  const stream = conn === 'open';
  const fresh = Object.values(prices).some(usable);
  return (
    <header className="desk-head">
      <div className="desk-shell">
        <Link to="/" className="wordmark" dir="ltr" aria-label="FELO Crypto">
          <svg width="35" height="35" viewBox="0 0 36 36" fill="currentColor">
            <path d="M3 4h32l-6 7H3zM3 15h23l-6 7H3zM3 26h13L3 36z" />
          </svg>
          <span>
            FELO<span>CRYPTO</span>
          </span>
        </Link>
        <Navigation />
        <div className="desk-controls">
          <Link
            to="/health"
            className={'feed ' + (fresh ? 'good' : 'late')}
            title={en ? 'Data status' : 'حالة البيانات'}
          >
            <i />
            <span>
              {stream
                ? en
                  ? 'Live'
                  : 'مباشر'
                : fresh
                  ? en
                    ? 'Periodic'
                    : 'تحديث دوري'
                  : conn === 'connecting'
                    ? en
                      ? 'Connecting'
                      : 'اتصال'
                    : en
                      ? 'Offline'
                      : 'غير متصل'}
            </span>
            <Activity size={17} />
          </Link>
          <button
            className="desk-icon"
            aria-label={en ? 'Search coins' : 'ابحث عن عملة'}
            title="Ctrl + K"
            onClick={() => setOpen(true)}
          >
            <Search size={19} />
          </button>
          <button
            className="desk-icon refresh"
            aria-label={en ? 'Refresh' : 'تحديث التحليل'}
            onClick={() => {
              reevaluateNow();
              rotate(true);
              window.setTimeout(() => rotate(false), 1350);
            }}
            disabled={rotating}
          >
            <RefreshCw size={17} className={rotating || scanStats.activeScanning ? 'rotating' : ''} />
          </button>
          <button className="desk-icon language" onClick={() => setLang(en ? 'ar' : 'en')}>
            {en ? 'عربي' : 'EN'}
          </button>
        </div>
        {open && <SearchPairs close={() => setOpen(false)} />}
      </div>
    </header>
  );
}

export function Footer() {
  const en = useCentralBrain().lang === 'en';
  return (
    <footer className="footer">
      {en
        ? 'Binance Spot data · Analysis and simulation only · No guaranteed returns or automatic trading'
        : 'بيانات Binance Spot  ·  التحليل والمحاكاة فقط  ·  مفيش تنفيذ تلقائي أو أرباح مضمونة'}
      <span> · </span>
      <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">
        Charts by TradingView
      </a>
    </footer>
  );
}
export function BottomNav() {
  return <Navigation mobile />;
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
            <span className="toast-title">تغيّر في إشارة النموذج</span>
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
