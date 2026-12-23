import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, ChartNoAxesCombined, Sparkles } from 'lucide-react';
import { useCentralBrain } from '../core/centralBrain';
import { computeIndicators, findLevels, trendOf } from '../edge/indicators';
import { projection, closedHours, historicalRange, horizons, type Horizon } from '../edge/scenarios';
import { fmtNum, fmtPrice, fmtTime, fmtPct, isNum } from '../format';
import type { Kline } from '../types';
import { ActionTag, Delta } from './DeskUI';
import { usable } from '../live/quotes';

const failures: Record<string, string> = {
  data_quality: 'جودة البيانات مش كافية لتأكيد الإشارة.',
  safe_mode: 'فحص المخاطر وقف الإشارة بسبب ظروف السوق أو أداء النموذج.',
  trap_guard: 'حركة السعر ممكن تكون اختراق مؤقت. استنى تأكيد الاتجاه.',
  dynamic_edge: 'العائد المتوقع بعد الرسوم أقل من المطلوب للمخاطرة دي.',
  liquidity: 'حجم التداول أقل من الحد المطلوب للدخول.',
  conflict: 'المؤشرات مختلفة على اتجاه السعر. استنى لحد ما الإشارة تبقى أوضح.',
  magnitude: 'الاتفاق بين المؤشرات لسه ضعيف.',
  veto: 'النموذج وحركة كبار المتداولين ضد الاتجاه المقترح.',
  rr_net: 'العائد المتوقع ضعيف مقارنة بالخسارة المحتملة.',
  opposition: 'أغلب المؤشرات ضد الاتجاه المقترح.',
  order_book: 'عروض البيع كبيرة مقارنة بطلبات الشراء القريبة من السعر.',
};

function Momentum({ v }: { v?: number | null }) {
  const scale = [
    '#ff6378',
    '#ff7a66',
    '#ff9e59',
    '#ffbf53',
    '#fcd66b',
    '#b8d878',
    '#7ce0a4',
    '#3fd3a0',
    '#1ccaa3',
  ];
  const angle = (x: number) => Math.PI * (1 + x / 100);
  const point = (x: number, r = 91) => [110 + r * Math.cos(angle(x)), 109 + r * Math.sin(angle(x))];
  const [x, y] = point(v ?? 50);
  return (
    <div className="momentum">
      <svg viewBox="0 0 220 123" aria-label="RSI 14">
        {scale.map((color, i) => (
          <path
            key={color}
            fill="none"
            stroke={isNum(v) ? color : '#2d3849'}
            strokeWidth="10"
            strokeLinecap="round"
            d={'M' + point(i * 11.11 + 1.9).join(' ') + ' A91 91 0 0 1 ' + point((i + 1) * 11.11 - 1.9).join(' ')}
          />
        ))}
        {isNum(v) && <circle cx={x} cy={y} r={7.8} fill="#111922" stroke="white" strokeWidth="3.6" />}
        <text x="110" y="83" textAnchor="middle" fill="#f3f6fb" fontWeight="680" fontSize="36">
          {fmtNum(v, 1)}
        </text>
        <text x="110" y="106" textAnchor="middle" fill="#91a2ba" fontWeight="550" fontSize="13">
          RSI (14)
        </text>
      </svg>
    </div>
  );
}
export function Decision({ symbol, bars, hideLink = false }: { symbol: string; bars: Kline[]; hideLink?: boolean }) {
  const b = useCentralBrain();
  const en = b.lang === 'en',
    d = b.decisions[symbol],
    p = b.prices[symbol];
  const ind = useMemo(() => computeIndicators(closedHours(bars)), [bars]);
  const last = ind[ind.length - 1];
  const levels = useMemo(() => findLevels(ind), [ind]);
  const enough = ind.length >= 50 && Date.now() / 1000 - last.time < 7500;
  const trend = enough ? trendOf(ind) : null;
  const support = enough ? levels.support.find((x) => x < p?.lastPrice) : null;
  const resistance = enough ? levels.resistance.find((x) => x > p?.lastPrice) : null;
  const issue = d?.orSolution?.constraints.find((rule) => !rule.passed);
  const reason = !usable(p)
    ? en
      ? 'Waiting for a fresh Binance quote.'
      : 'في انتظار سعر حديث من Binance قبل إصدار قرار.'
    : !d
      ? b.scanStats.activeScanning
        ? en
          ? 'Checking volume, levels and risk…'
          : 'بنفحص السيولة والمخاطر وحركة السعر…'
        : en
          ? 'Analysis unavailable. Retry from the header.'
          : 'تعذّر استكمال التحليل. جرّب التحديث من أعلى الصفحة.'
      : en
        ? d.riskVetoReason
          ? 'Risk checks blocked this setup.'
          : issue
            ? 'One or more entry checks have not passed.'
            : 'See the technical breakdown and risk checks.'
        : d.riskVetoReason ||
          (d.action === 'PARTIAL SELL'
            ? 'الربح التقديري عدى 5% مع تباطؤ الإشارة.'
            : d.action === 'BUY'
              ? 'شروط الدخول والسيولة والمخاطر متحققة حالياً.'
              : d.action === 'SELL'
                ? 'ضغط بيعي على مركز مسجّل في محفظتك.'
                : issue?.label
                  ? (failures[issue.id] ?? issue.label)
                  : d.action === 'HOLD'
                    ? 'مفيش إشارة خروج مؤكدة لمركزك حالياً.'
                    : 'الإشارات الحالية مش كفاية لفتح صفقة جديدة.');
  return (
    <section className="panel decision-panel">
      <div className="desk-between">
        <h2>
          <Sparkles />
          {en ? 'Decision summary' : 'ملخص القرار'}
        </h2>
        <span className="muted desk-tiny" dir="ltr">
          {symbol.slice(0, -4)} · 1H
        </span>
      </div>
      <Momentum v={enough ? last.rsi : null} />
      <div className="desk-group action-row">
        {d ? (
          <ActionTag d={d} en={en} />
        ) : (
          <span className="desk-action">
            {b.scanStats.activeScanning ? (en ? 'Checking' : 'قيد الفحص') : en ? 'Unavailable' : 'غير متاح'}
          </span>
        )}
        <span>
          {!trend
            ? '—'
            : trend === 'UP'
              ? en
                ? 'Uptrend'
                : 'اتجاه صاعد'
              : trend === 'DOWN'
                ? en
                  ? 'Downtrend'
                  : 'اتجاه هابط'
                : en
                  ? 'Sideways'
                  : 'اتجاه عرضي'}
        </span>
      </div>
      <p>{reason}</p>
      <div className="level-row">
        <div>
          {en ? 'Support' : 'الدعم'}
          <b className="up" dir="ltr">
            {fmtPrice(support)}
          </b>
        </div>
        <div>
          {en ? 'Resistance' : 'المقاومة'}
          <b className="down" dir="ltr">
            {fmtPrice(resistance)}
          </b>
        </div>
        <div>
          {en ? 'Volatility' : 'التذبذب'}
          <b dir="ltr">{enough ? fmtPct((last.atr / last.close) * 100, 2, false) : '—'}</b>
        </div>
      </div>
      {!hideLink && (
        <Link className="desk-primary" to={'/coin/' + symbol}>
          {en ? 'Full analysis' : 'عرض التحليل الكامل'}
          {en ? <ArrowRight /> : <ArrowLeft />}
        </Link>
      )}
    </section>
  );
}
export function Forecast({ symbol, bars }: { symbol: string; bars: Kline[] }) {
  const { coins, lang, prices, aiStatus } = useCentralBrain();
  const en = lang === 'en';
  const [hours, set] = useState<Horizon>(24);
  const coin = coins.find((c) => c.symbol === symbol);
  const p = prices[symbol];
  const history = useMemo(() => closedHours(bars), [bars]);
  const range = useMemo(() => historicalRange(history, hours), [history, hours]);
  const forecast = !aiStatus?.metrics?.drift_alert && usable(p) ? projection(coin, hours) : null;
  const enough = history.length > 0 && Date.now() / 1000 - history[history.length - 1].time < 7500;
  return (
    <section className="panel forecast-panel">
      <div className="desk-between">
        <h2>
          <ChartNoAxesCombined />
          {en ? 'Price outlook' : 'توقعات السعر'}
        </h2>
        <span className="desk-tiny muted" dir="ltr">
          {symbol.slice(0, -4)} / USDT
        </span>
      </div>
      <div className="horizon" dir="ltr">
        {horizons.map((h) => (
          <button key={h} aria-pressed={hours === h} onClick={() => set(h)}>
            {h}h
          </button>
        ))}
      </div>
      {forecast ? (
        <>
          <div className="desk-between">
            <strong dir="ltr">{fmtPrice(forecast.price)}</strong>
            <Delta value={forecast.fromNow} box />
          </div>
          <p className="muted">
            {en ? 'Compared with now · Target time' : 'الفرق عن السعر الحالي · موعد التوقع'}{' '}
            <bdi dir="ltr">{fmtTime(forecast.due)}</bdi>
          </p>
        </>
      ) : (
        <p className="muted">
          {en ? 'No fresh model projection for this horizon.' : 'مفيش توقع حديث من النموذج للمدة دي.'}
        </p>
      )}
      {range && enough && usable(p) && (
        <>
          <div className="desk-between desk-tiny">
            <span>{en ? 'Historical range' : 'نطاق الحركة التاريخية'}</span>
            <bdi>
              {range.count} {en ? 'windows' : 'فترة'}
            </bdi>
          </div>
          <div className="hist" dir="ltr">
            <i
              style={{
                left:
                  Math.max(1, Math.min(99, (100 * (range.middle - range.low)) / (range.high - range.low || 1))) +
                  '%',
              }}
            />
          </div>
          <div className="desk-between" dir="ltr">
            <Delta value={range.low} />
            <Delta value={range.middle} />
            <Delta value={range.high} />
          </div>
        </>
      )}
      <details className="desk-info">
        <summary>{en ? 'How to read this' : 'التوقع اتحسب إزاي؟'}</summary>
        {forecast && (
          <p>
            {en ? 'Model issue time' : 'وقت تحليل النموذج'} <bdi dir="ltr">{fmtTime(forecast.issued)}</bdi> ·{' '}
            {en ? 'Reference price' : 'سعر الأساس'} <bdi dir="ltr">{fmtPrice(coin?.referencePrice)}</bdi> ·{' '}
            <Delta value={forecast.pct} />
          </p>
        )}
        <p>
          {en
            ? 'LightGBM uses hourly candles. The range shows 10th, median and 90th percentiles over overlapping windows of closed hourly bars. Historical moves provide context only.'
            : 'نموذج LightGBM بيحلل شموع الساعة. النطاق بيعرض المئين 10 والوسيط والمئين 90 لعوائد فترات متداخلة بنفس المدة من شموع مكتملة. الحركة السابقة مش ضمان للي جاي.'}
        </p>
      </details>
    </section>
  );
}
