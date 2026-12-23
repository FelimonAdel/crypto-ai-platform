import { Link } from 'react-router-dom';
import { useCentralBrain } from '../core/centralBrain';

export function ToolsHub() {
  const b = useCentralBrain();
  const en = b.lang === 'en';
  const TOOLS = [
    {
      to: '/health',
      icon: '🩺',
      title: en ? 'System Health & Consistency' : 'مركز صحة النظام ومنع التناقضات',
      desc: en
        ? `${b.consistency.passed}/${b.consistency.totalChecks} checks passed • Unresolved: ${b.consistency.unresolved}`
        : `${b.consistency.passed}/${b.consistency.totalChecks} فحص اتساق ناجح • غير محلول: ${b.consistency.unresolved}`,
    },
    {
      to: '/paper',
      icon: '🧪',
      title: en ? 'Paper Trading (SHA-256)' : 'التداول الورقي (Paper Trading)',
      desc: en
        ? 'Append-only simulated Spot ledger with 0.30% RT cost & SHA-256 chain.'
        : 'سجل صفقات محلي ببصمة SHA-256 وأسعار Binance الحية وعمولة 0.2% وانزلاق 0.1%.',
    },
    {
      to: '/risk',
      icon: '🛡️',
      title: en ? 'Risk Center' : 'مركز إدارة المخاطر',
      desc: en
        ? 'Editable limits synced with Central Decision Gate, Stress Test & Monte Carlo.'
        : 'حدود الخسارة المربوطة مباشرة بمحرك القرارات، Stress Test ومونت كارلو.',
    },
    {
      to: '/ai',
      icon: '🧠',
      title: en ? 'AI Lab & Self-Learning' : 'مختبر الـ AI والتعلّم الذاتي',
      desc: en
        ? 'Live stream console, 5-model ensemble, learning journal & Meta-Learner.'
        : 'شاشة البث الحي، الـ 5 موديلز، دفتر التعلّم، والـ 7 مصادر وسجل الإشارات.',
    },
    {
      to: '/heatmap',
      icon: '🌡️',
      title: en ? 'Market Heatmap & Macro' : 'خريطة السوق والماكرو',
      desc: en
        ? 'Top 60 Binance pairs heatmap + BTC/ETH dominance + live FX.'
        : 'حرارة أكبر 60 عملة على Binance + هيمنة BTC/ETH وسعر الدولار بالمصري.',
    },
    {
      to: '/news',
      icon: '📰',
      title: en ? 'News & Analysts Center' : 'مركز الأخبار والمحللين',
      desc: en
        ? '10 live global free RSS sources with sentiment scoring.'
        : '10 مصادر عالمية حية (أخبار عاجلة + تقارير محللين) مع تصنيف المشاعر.',
    },
    {
      to: '/backtest',
      icon: '🔬',
      title: en ? 'Backtesting Lab' : 'مختبر الاختبارات (Backtest)',
      desc: en
        ? 'Walk-Forward report (Sharpe / Sortino / PF / Max DD) & API checks.'
        : 'تقرير Walk-Forward (Sharpe / Sortino / PF / Max DD) وفحص اتصال APIs.',
    },
  ];

  return (
    <div className="page felo-page">
      <div className="page-head">
        <div>
          <h1>{en ? '🧰 FELO Tools & Diagnostics' : '🧰 أدوات FELO CRYPTO INTELLIGENCE'}</h1>
          <p className="muted small">
            {en
              ? 'All tools read strictly from the unified Central Brain (Single Source of Truth).'
              : 'كل الأدوات هنا مربوطة مباشرة بنفس العقل المركزي بدون أي بيانات منفصلة أو أزرار شكلية.'}
          </p>
        </div>
        <button type="button" className="btn ghost small" onClick={() => b.setLang(en ? 'ar' : 'en')}>
          {en ? '🇪🇬 عربي مصري' : '🇬🇧 English'}
        </button>
      </div>

      <div className="felo-shortcuts">
        {TOOLS.map((t) => (
          <Link key={t.to} to={t.to} className="felo-shortcut-card">
            <span className="felo-sc-icon">{t.icon}</span>
            <div>
              <b>{t.title}</b>
              <span className="small muted">{t.desc}</span>
            </div>
          </Link>
        ))}
      </div>

      <section className="card">
        <h3 style={{ marginTop: 0 }}>{en ? '🔒 Security & Privacy (Spot Only)' : '🔒 الأمان والخصوصية (Spot فقط)'}</h3>
        <div className="small muted" style={{ lineHeight: 1.7 }}>
          • {en ? 'Never asks for Binance password, 2FA, or private API keys.' : 'المنصة شخصية — لا تطلب أبداً كلمة مرور Binance أو رموز 2FA أو مفاتيح API خاصة.'}<br />
          • {en ? 'Zero automated live execution — manual confirmation only.' : 'لا يوجد أي تنفيذ تلقائي لصفقات حقيقية — كل صفقة تتأكد يدوياً.'}<br />
          • {en ? 'Portfolio & paper trades stay on your device (localStorage).' : 'بيانات المحفظة والتداول الورقي وإعدادات المخاطر محفوظة على جهازك فقط (localStorage) ولا تُرفع إلى GitHub.'}
        </div>
      </section>
    </div>
  );
}
