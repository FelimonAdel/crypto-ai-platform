import { Link } from 'react-router-dom';

const TOOLS = [
  {
    to: '/paper',
    icon: '🧪',
    title: 'التداول الورقي (Paper Trading)',
    desc: 'سجل صفقات غير قابل للتعديل بأسعار Binance الحية وعمولة 0.2% وانزلاق.',
  },
  {
    to: '/risk',
    icon: '🛡️',
    title: 'مركز إدارة المخاطر',
    desc: 'حدود الخسارة القابلة للتعديل، حاسبة حجم الصفقة، Stress Test ومحاكاة مونت كارلو.',
  },
  {
    to: '/ai',
    icon: '🧠',
    title: 'مختبر الـ AI والتعلّم الذاتي',
    desc: 'شاشة البث الحي، الـ 5 موديلز، دفتر التعلّم، والـ 7 مصادر وسجل الإشارات.',
  },
  {
    to: '/heatmap',
    icon: '🌡️',
    title: 'خريطة السوق والماكرو',
    desc: 'حرارة أكبر 60 عملة على Binance + هيمنة BTC/ETH وسعر الدولار بالمصري.',
  },
  {
    to: '/news',
    icon: '📰',
    title: 'مركز الأخبار والمحللين',
    desc: '10 مصادر عالمية حية (أخبار عاجلة + تقارير محللين) مع تصنيف المشاعر.',
  },
  {
    to: '/backtest',
    icon: '🔬',
    title: 'الاختبارات وصحة النظام',
    desc: 'تقرير Walk-Forward (Sharpe / Sortino / PF / Max DD) وفحص اتصال APIs.',
  },
];

export function ToolsHub() {
  return (
    <div className="page felo-page">
      <div className="page-head">
        <div>
          <h1>🧰 أدوات FELO CRYPTO INTELLIGENCE</h1>
          <p className="muted small">
            كل وحدة هنا شغالة فعلياً ببيانات حية من غير أي أزرار شكلية أو بيانات وهمية.
          </p>
        </div>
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
        <h3 style={{ marginTop: 0 }}>🔒 الأمان والخصوصية (Spot فقط)</h3>
        <div className="small muted" style={{ lineHeight: 1.7 }}>
          • المنصة شخصية — <b>لا تطلب أبداً</b> كلمة مرور Binance أو رموز 2FA أو مفاتيح API خاصة.<br />
          • جميع الصفقات الحقيقية لا تُنفَّذ تلقائياً — التطبيق للتحليل والمحاكاة فقط.<br />
          • محافظك وتداولاتك الورقية وإعدادات المخاطر محفوظة على جهازك فقط (<code>localStorage</code>).
        </div>
      </section>
    </div>
  );
}
