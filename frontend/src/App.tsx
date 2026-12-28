import { useEffect, useState } from 'react';
import {
  Eye,
  EyeOff,
  Moon,
  Sun,
  Layers,
  ChartNoAxesCombined,
  WalletCards,
  BrainCircuit,
  ScanLine,
  Settings2,
  Bell,
  ShieldCheck,
  Globe2,
} from 'lucide-react';
import { useStation } from './station/store';
import { Home, Market, TVBoard, action } from './station/views';
import { Wallet } from './station/wallet';
import { Brain, Advanced, Settings } from './station/lab';

const routes = ['home', 'market', 'portfolio', 'brain', 'advanced', 'settings', 'tv'];
function route() {
  const key = location.hash.replace(/^#\/?/, '').split('?')[0];
  return Math.max(
    0,
    routes.indexOf(
      (
        {
          ai: 'brain',
          health: 'settings',
          news: 'advanced',
          risk: 'settings',
          heatmap: 'market',
          tools: 'advanced',
          paper: 'portfolio',
          backtest: 'brain',
        } as Record<string, string>
      )[key] ?? key,
    ),
  );
}
export default function App() {
  const [tab, nav] = useState(route);
  const s = useStation(),
    { feed: f, tr: t } = s;
  useEffect(() => {
    const on = () => {
      nav(route());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const names = [
    t('قراراتي', 'Decisions'),
    t('السوق المباشر', 'Markets'),
    t('فلوسي', 'Portfolio'),
    t('المختبر والسجل', 'Lab & journal'),
    t('التحليل والأبحاث', 'Research'),
    t('الإعدادات والتنبيهات', 'Settings'),
    t('ترشيحات TradingView', 'TradingView shortlist'),
  ];
  const short = s.ar
    ? ['قراري', 'السوق', 'فلوسي', 'المختبر', 'الأبحاث', 'الضبط']
    : ['Now', 'Markets', 'Wallet', 'Lab', 'Analysis', 'Settings'];
  const icons = [Layers, ChartNoAxesCombined, WalletCards, BrainCircuit, ScanLine, Settings2];
  const Page = [Home, Market, Wallet, Brain, Advanced, Settings, TVBoard][tab];
  const fresh =
    f.research?.generated && f.clock
      ? Math.max(0, Math.round((f.clock / 1000 - f.research.generated) / 60))
      : null;
  const brand = (
    <a className="brand" dir="ltr" href="#home">
      <svg viewBox="0 0 42 42" width="38" height="38" fill="currentColor">
        <path d="M3 4H40L33 12H3ZM3 17H30L23 25H3ZM3 30H18L10 38H3Z" />
      </svg>
      <strong>
        FELO<small>CRYPTO INTELLIGENCE</small>
      </strong>
    </a>
  );
  return (
    <div className="shell">
      <aside>
        {brand}
        <nav>
          {icons.map((Icon, i) => (
            <a
              key={i}
              href={'#' + routes[i]}
              className={tab === i ? 'current' : ''}
              aria-current={tab === i ? 'page' : undefined}
            >
              <Icon />
              <span>{names[i]}</span>
              <em>{short[i]}</em>
            </a>
          ))}
        </nav>
        <div className="safety">
          <ShieldCheck />
          <b>Binance Spot</b>
          <small>{t('تحليل فقط • بدون تنفيذ', 'Analysis only • No execution')}</small>
        </div>
      </aside>
      <main>
        <header>
          <div className="status">
            <i className={f.connected ? 'lit' : ''} />
            {f.connected
              ? f.streaming
                ? t('بث مباشر', 'Live stream')
                : t('تحديث دوري', 'REST updates')
              : navigator.onLine
                ? t('في انتظار البيانات', 'Awaiting data')
                : t('غير متصل', 'Offline')}
            <small dir="ltr">
              {Math.max(f.ws, f.rest) ? new Date(Math.max(f.ws, f.rest)).toLocaleTimeString('en-GB') : '—'}
            </small>
            <a
              className={'fresh' + (fresh != null && fresh > 90 ? ' stale' : '')}
              href="#brain"
              title={t('وقت توليد ملف التحليل', 'When the research file was generated')}
            >
              {fresh == null ? (
                t('مفيش ملف تحليل', 'No research file')
              ) : (
                <>
                  <span className="freshWord">{t('تحليل ', 'research ')}</span>
                  {fresh}
                  <span className="freshWord">{t(' د', ' min')}</span>
                </>
              )}
            </a>
          </div>
          <div className="mobile">{brand}</div>
          <div className="actions">
            <button
              className="iconBtn"
              aria-label={t('إخفاء الأرصدة', 'Hide balances')}
              aria-pressed={s.hidden}
              onClick={() => s.hide(!s.hidden)}
            >
              {s.hidden ? <EyeOff /> : <Eye />}
            </button>
            <button
              className="iconBtn"
              aria-label={t('تبديل المظهر', 'Toggle theme')}
              onClick={() => s.theme(!s.light)}
            >
              {s.light ? <Moon /> : <Sun />}
            </button>
            <button aria-label={t('EN · English', 'عربي · Arabic')} onClick={s.language}>
              <Globe2 />
              {s.ar ? 'EN' : 'عربي'}
            </button>
            <a aria-label="Alerts" href="#settings">
              <Bell />
              {s.notices.length > 0 && <i className="lit" />}
            </a>
          </div>
        </header>
        <article>
          <div className="line title">
            <h2>
              {tab === 0
                ? new Date(f.clock).getHours() < 12
                  ? t('صباح الخير يا فيلو', 'Good morning, FELO')
                  : t('مساء الخير يا فيلو', 'Good evening, FELO')
                : names[tab]}
            </h2>
            {tab === 0 ? (
              <button className="small mode" aria-pressed={s.pro} onClick={() => s.professional(!s.pro)}>
                {s.pro ? t('عرض متقدم', 'Pro mode') : t('عرض مبسّط', 'Simple mode')}
              </button>
            ) : (
              <a hidden={s.hidden} data-decision={s.decision.action} href="#home">
                {action(s, s.decision)}
              </a>
            )}
          </div>
          {tab === 6 ? (
            <a href="#market">← {t('رجوع للسوق', 'Back to markets')}</a>
          ) : (tab === 0 || tab === 1) && (
            <a href="#tv" className="box line" style={{display:'flex',color:'#46d6b7',padding:'14px 16px',fontWeight:700}}>
              <ChartNoAxesCombined /> {t('ترشيحات TradingView والأخبار','TradingView shortlist & news')} <span>↗</span>
            </a>
          )}
          {s.error && (
            <p role="alert" className="down">
              {t(
                'تعذر قراءة أو حفظ بيانات الجهاز. التوصيات متوقفة.',
                'Device storage error. Recommendations suspended.',
              )}
            </p>
          )}
          {s.bridge && (
            <button onClick={() => void s.connection.disconnect()}>
              {t('افصل القراءة المحلية وارجع للدفتر', 'Disconnect local view')}
            </button>
          )}
          {s.hidden && (
            <button className="box" onClick={() => s.hide(false)}>
              <EyeOff />
              {t('بياناتك مخفية. اضغط للعرض', 'Private view. Tap to show.')}
            </button>
          )}
          {(!s.hidden || tab === 1 || tab === 6) && (
            <Page key={tab === 2 ? (s.bridge ? 'live' : s.wallet.name || 'FELO') + s.quote : tab} s={s} />
          )}
          <footer>
            {t(
              'تحليل للمساعدة في القرار فقط. الأسعار ممكن تتحرك بسرعة والخسارة ممكن تتجاوز تقدير الوقف.',
              'Decision support only. Prices can move rapidly and losses can exceed estimated stops.',
            )}
          </footer>
        </article>
      </main>
      {!s.hidden && s.message && (
        <div className="toast" role="status">
          {s.message}
        </div>
      )}
    </div>
  );
}
