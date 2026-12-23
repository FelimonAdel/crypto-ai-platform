import { Link } from 'react-router-dom';
import {
  Activity,
  BrainCircuit,
  ChartCandlestick,
  FlaskConical,
  Grid2X2,
  History,
  Newspaper,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';
import { useCentralBrain } from '../core/centralBrain';
import { InstallAppBanner } from '../components/InstallAppBanner';

export function ToolsHub() {
  const b = useCentralBrain(),
    en = b.lang === 'en';
  const tools: [string, LucideIcon, string, string][] = [
    [
      '/risk',
      ShieldCheck,
      en ? 'Risk settings' : 'إدارة المخاطر',
      en ? 'Position sizes, exposure limits and stress tests' : 'حجم الصفقة وحدود المخاطرة واختبارات هبوط السوق',
    ],
    [
      '/paper',
      FlaskConical,
      en ? 'Paper trading' : 'التداول التجريبي',
      en ? 'Simulate Spot trades with fees and slippage' : 'جرّب صفقة بسعر Binance مع تقدير الرسوم والانزلاق',
    ],
    [
      '/heatmap',
      Grid2X2,
      en ? 'Heatmap' : 'خريطة السوق',
      en ? 'Top 60 pairs by volume and market dominance' : 'أكبر 60 زوج حسب حجم التداول وهيمنة العملات الرئيسية',
    ],
    [
      '/signals',
      History,
      en ? 'Signal history' : 'سجل الإشارات',
      en ? 'Review past predictions and actual results' : 'قارن إشارات النموذج السابقة بالحركة الفعلية',
    ],
    [
      '/news',
      Newspaper,
      en ? 'Market news' : 'أخبار السوق',
      en ? 'Headlines, market sentiment and sources' : 'العناوين المؤثرة ومزاج السوق وروابط المصادر',
    ],
    [
      '/backtest',
      ChartCandlestick,
      en ? 'Backtests' : 'الاختبارات التاريخية',
      en ? 'Past performance and drawdown' : 'راجع أداء الاستراتيجية وحجم الخسائر السابقة',
    ],
    [
      '/ai',
      BrainCircuit,
      en ? 'Model lab' : 'مختبر النموذج',
      en ? 'Training history and performance measurements' : 'تاريخ التدريب وقياس أداء النماذج',
    ],
    [
      '/health',
      Activity,
      en ? 'System status' : 'حالة النظام',
      en
        ? `${b.consistency.passed} of ${b.consistency.totalChecks} checks passed`
        : `نجح ${b.consistency.passed} من ${b.consistency.totalChecks} فحص للبيانات والقرارات`,
    ],
  ];
  return (
    <div className="desk-page">
      <div className="desk-title">
        <h1>{en ? 'Analysis tools' : 'أدوات التحليل'}</h1>
      </div>
      <div className="felo-shortcuts">
        {tools.map(([to, Icon, title, desc]) => (
          <Link className="felo-shortcut-card" key={to} to={to}>
            <span className="felo-sc-icon">
              <Icon />
            </span>
            <div>
              <b>{title}</b>
              <span className="muted small">{desc}</span>
            </div>
          </Link>
        ))}
      </div>
      <InstallAppBanner />
      <p className="muted">
        {en
          ? 'Your portfolio and trades stay in this browser. FELO uses public prices without private API keys.'
          : 'المحفظة والصفقات محفوظة في المتصفح على جهازك. الأسعار من بيانات Binance العامة من غير مفاتيح خاصة أو صلاحيات تداول.'}
      </p>
    </div>
  );
}
