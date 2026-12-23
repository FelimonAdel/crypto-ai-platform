import { useEffect, useMemo, useRef, useState } from 'react';
import { EDGE_MODE, api } from '../api';
import { ErrorBox, Loading, Pct, RatioBar } from '../components/ui';
import { aiStatusLabel, fmtNum, fmtRatio, fmtTime, isNum, timeAgo } from '../format';
import { usePolling } from '../hooks/usePolling';
import { useLive, useTickers } from '../live/LiveContext';
import { Signals } from './Signals';

const FEATURE_LABELS: Record<string, string> = {
  ret_1: 'عائد ساعة واحدة',
  ret_3: 'عائد 3 ساعات',
  ret_6: 'عائد 6 ساعات',
  ret_12: 'عائد 12 ساعة',
  ret_24: 'عائد 24 ساعة',
  ret_72: 'عائد 3 أيام',
  rsi: 'مؤشر القوة النسبية RSI (14)',
  rsi7: 'مؤشر RSI السريع (7)',
  rsi_slope: 'تسارع مؤشر RSI',
  macd_n: 'قيمة MACD النسبية',
  macd_hist_n: 'زخم MACD Histogram',
  macd_hist_slope: 'ميل MACD Histogram',
  dist_ema20: 'البعد عن متوسط EMA20',
  dist_ema50: 'البعد عن متوسط EMA50',
  dist_ema200: 'البعد عن متوسط EMA200',
  ema20_50: 'تقاطع EMA20 مع EMA50',
  ema50_200: 'تقاطع EMA50 مع EMA200',
  bb_pos: 'الموقع داخل البولينجر باند',
  bb_width: 'اتساع البولينجر (التقلب)',
  atr_pct: 'نسبة التذبذب ATR%',
  adx: 'قوة الاتجاه ADX',
  di_diff: 'فارق القوة الشرائية/البيعية DI',
  stoch_k: 'ستوكاستيك %K',
  stoch_d: 'ستوكاستيك %D',
  vol_ratio: 'سيولة الشمعة مقابل المتوسط',
  vol_ratio_5: 'متوسط السيولة (5 شمعات)',
  obv_slope: 'اتجاه السيولة التراكمية OBV',
  volatility_24: 'تقلب 24 ساعة',
  volatility_ratio: 'نسبة التقلب الحالي للتاريخي',
  range_pos_48: 'الموقع السعري في نطاق 48س',
  dist_high_168: 'البعد عن قمة أسبوع',
  dist_low_168: 'البعد عن قاع أسبوع',
  body: 'حجم جسم الشمعة',
  upper_wick: 'الذيل العلوي للشمعة',
  lower_wick: 'الذيل السفلي للشمعة',
  hour_sin: 'التوقيت اليومي (Sin)',
  hour_cos: 'التوقيت اليومي (Cos)',
  dow: 'يوم الأسبوع',
  btc_ret_1: 'حركة البيتكوين (1س)',
  btc_ret_6: 'حركة البيتكوين (6س)',
  btc_ret_24: 'حركة البيتكوين (24س)',
  btc_rsi: 'قوة البيتكوين RSI',
  rel_strength_24: 'القوة النسبية مقابل البيتكوين',
};

const META_SOURCE_LABELS: Record<string, { name: string; origin: string }> = {
  quant_ai: { name: 'الذكاء الاصطناعي والكمي', origin: '5 موديلز (LGBM + HGB + ET + MLP + LR)' },
  smc: { name: 'السيولة وهيكل السوق (SMC)', origin: 'مناطق الطلب/العرض' },
  whales: { name: 'الحيتان والسيولة الهجومية', origin: 'بيانات عقود Binance' },
  trend: { name: 'الاتجاه متعدد الفريمات', origin: '15m • 1h • 4h • 1d' },
  momentum: { name: 'مدرسة الزخم والتشبع', origin: 'RSI • MACD • Stoch' },
  news: { name: 'الأخبار العاجلة والمزاج', origin: '6 مصادر + الخوف والطمع' },
  analysts: { name: 'المحللون والتقارير العالمية', origin: 'BeInCrypto • NewsBTC • Bitcoinist • AMBCrypto' },
};

export function AiLab() {
  const { data, error, loading, refresh } = usePolling(api.aiStatus, 15_000);
  const { conn } = useLive();
  const tickers = useTickers();
  const [retraining, setRetraining] = useState(false);
  const [retrainMsg, setRetrainMsg] = useState<string | null>(null);
  const [labTab, setLabTab] = useState<'ai' | 'signals'>('ai');
  const [tickNow, setTickNow] = useState(() => Date.now());
  const prevBtcRef = useRef<number | null>(null);
  const [streamEvents, setStreamEvents] = useState<{ ts: string; tag: string; text: string }[]>([]);

  const tickerCount = useMemo(() => Object.keys(tickers).length, [tickers]);
  const btcLive = tickers.BTCUSDT?.price ?? null;
  const ethLive = tickers.ETHUSDT?.price ?? null;

  useEffect(() => {
    const id = window.setInterval(() => setTickNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (typeof btcLive !== 'number' || !Number.isFinite(btcLive)) return;
    const prev = prevBtcRef.current;
    prevBtcRef.current = btcLive;
    if (prev === null || prev === btcLive) return;
    const diff = btcLive - prev;
    const arrow = diff > 0 ? '▲' : '▼';
    const ts = new Date().toLocaleTimeString('en-GB');
    const ethTxt = typeof ethLive === 'number' ? ` • ETH $${ethLive.toFixed(1)}` : '';
    setStreamEvents((cur) => [
      {
        ts,
        tag: 'TICK',
        text: `قراءة لايف من Binance (${tickerCount} عملة): BTC ${arrow} $${btcLive.toLocaleString('en-US', { maximumFractionDigits: 2 })}${ethTxt}`,
      },
      ...cur,
    ].slice(0, 8));
  }, [btcLive, ethLive, tickerCount]);

  const triggerRetrain = async () => {
    setRetraining(true);
    setRetrainMsg(null);
    try {
      await api.retrain();
      setRetrainMsg('تم إرسال أمر إعادة التدريب — المحرك بدأ تجهيز أحدث البيانات');
      window.setTimeout(refresh, 1500);
    } catch (e) {
      setRetrainMsg(e instanceof Error ? e.message : 'حصلت مشكلة أثناء طلب التدريب');
    } finally {
      setRetraining(false);
    }
  };

  const m = data?.metrics ?? {};
  const live = data?.live ?? {};
  const weights = data?.weights ?? { ml: 0.5, technical: 0.5 };
  const totalW = (weights.ml + weights.technical) || 1;
  const mlPct = (weights.ml / totalW) * 100;
  const techPct = (weights.technical / totalW) * 100;
  const features = data?.feature_importance ?? [];
  const maxImp = Math.max(0.001, ...features.map((f) => f.importance));
  const isBusy = data?.status === 'training' || retraining;

  return (
    <div className="page ai-page">
      <div className="page-head ai-head">
        <div>
          <h1>مختبر الذكاء الاصطناعي والتعلم الذاتي</h1>
          <p className="muted small">
            مجموعة 5 موديلز ذكاء اصطناعي (LightGBM + HistGB + ExtraTrees + شبكة عصبية MLP + LogReg) بتتدرّب تلقائياً بنظام Champion / Challenger، مع متابعة أسعار لحظية كل ثانية
          </p>
        </div>
        <div className="ai-actions">
          {EDGE_MODE ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}>
              <span className="sig-badge sig-buy" style={{ fontSize: '0.88rem', padding: '7px 14px' }}>
                ● تدريب ذاتي تلقائي 24/7 نشط (بدون تدخلك)
              </span>
              <a
                href="https://github.com/FelimonAdel/crypto-ai-platform/actions"
                target="_blank"
                rel="noreferrer"
                className="muted small"
                style={{ textDecoration: 'underline' }}
              >
                شاهد دورات التعلم الذاتي الحية في السحابة ←
              </a>
            </div>
          ) : (
            <button
              id="btn-retrain-now"
              className="btn primary"
              disabled={isBusy}
              onClick={triggerRetrain}
            >
              {data?.status === 'training' ? '⏳ جاري التدريب الآن...' : '⚡ إعادة التدريب الآن'}
            </button>
          )}
        </div>
      </div>

      <div className="lab-tabs">
        <button
          type="button"
          className={`btn small ${labTab === 'ai' ? 'primary' : 'ghost'}`}
          onClick={() => setLabTab('ai')}
        >
          🧠 التعلم الذاتي الحي
        </button>
        <button
          type="button"
          className={`btn small ${labTab === 'signals' ? 'primary' : 'ghost'}`}
          onClick={() => setLabTab('signals')}
        >
          📋 سجل الإشارات والأداء
        </button>
      </div>

      {labTab === 'signals' ? (
        <Signals />
      ) : (
        <>
          {retrainMsg && <div className="info-banner">{retrainMsg}</div>}
      {data?.regime && (
        <div className="info-banner" style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <span>
            📊 نظام السوق الحالي (Market Regime): <b>{data.regime.label_ar}</b>
          </span>
          <span className="num small muted">
            BTC ADX: {data.regime.btc_adx ?? '—'} • ATR: {data.regime.btc_atr_pct ?? '—'}%
          </span>
        </div>
      )}

      {/* Live AI Brain Monitor (Second-by-second real telemetry + 5-model ensemble) */}
      <div
        className="card"
        style={{
          marginBottom: 14,
          background: 'linear-gradient(180deg, rgba(11,18,28,0.98) 0%, rgba(15,23,34,0.96) 100%)',
          border: '1px solid rgba(14, 203, 129, 0.35)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
          <div>
            <div style={{ fontWeight: 900, fontSize: '1.02rem', display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className={`status-dot ${conn === 'open' ? 'status-idle' : 'status-warming_up'}`} />
              🖥️ شاشة الـ AI الحية (بث مباشر كل ثانية)
            </div>
            <div className="small muted">
              بتقرأ أسعار Binance الحية كل ثانية ({tickerCount} عملة) • التدريب العميق للـ 5 موديلز بيتنفّذ تلقائياً كل 30 دقيقة في السحابة
            </div>
          </div>
          <span className="num sig-badge sig-buy" style={{ fontSize: '0.82rem' }}>
            {new Date(tickNow).toLocaleTimeString('en-GB')}
          </span>
        </div>

        {/* 5-Model Ensemble Bars */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8, marginBottom: 12 }}>
          {[
            { name: 'LightGBM', pct: 35, color: '#0ecb81', note: 'أشجار تعزيز' },
            { name: 'HistGB', pct: 22, color: '#22d3ee', note: 'Histogram' },
            { name: 'ExtraTrees', pct: 18, color: '#f0b90b', note: 'غابة عشوائية' },
            { name: 'MLP Neural', pct: 15, color: '#a78bfa', note: 'شبكة عصبية' },
            { name: 'LogReg', pct: 10, color: '#94a3b8', note: 'مرجع خطي' },
          ].map((mdl) => (
            <div
              key={mdl.name}
              style={{
                padding: '8px 10px',
                borderRadius: 10,
                background: 'rgba(255,255,255,0.03)',
                border: '1px solid rgba(255,255,255,0.08)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', fontWeight: 800 }}>
                <span>{mdl.name}</span>
                <span className="num" style={{ color: mdl.color }}>{mdl.pct}%</span>
              </div>
              <div className="weights-bar" style={{ height: 5, margin: '5px 0 3px' }}>
                <div style={{ width: `${mdl.pct}%`, background: mdl.color, height: '100%' }} />
              </div>
              <div className="small muted" style={{ fontSize: '0.72rem' }}>{mdl.note}</div>
            </div>
          ))}
        </div>

        {/* Real Live Console Feed */}
        <div
          style={{
            background: '#070b10',
            border: '1px solid rgba(255,255,255,0.08)',
            borderRadius: 10,
            padding: '10px 12px',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontSize: '0.78rem',
            lineHeight: 1.6,
            maxHeight: 200,
            overflowY: 'auto',
          }}
          dir="rtl"
        >
          {streamEvents.map((ev, idx) => (
            <div key={`tick-${idx}`} style={{ color: '#0ecb81' }}>
              <span className="muted num">[{ev.ts}]</span> <b>[{ev.tag}]</b> {ev.text}
            </div>
          ))}
          {data?.meta_learner && (
            <div style={{ color: '#38bdf8' }}>
              <span className="muted">[META]</span> تقييم المدارس والمحللين: <b className="num">{data.meta_learner.evaluated_votes}</b> تصويت متعلّم عبر 7 مصادر.
            </div>
          )}
          {(data?.log ?? []).slice(0, 4).map((entry, idx) => (
            <div key={`log-${idx}`} style={{ color: '#e2e8f0' }}>
              <span className="muted num">[{fmtTime(entry.time, false)}]</span> <b>[TRAIN]</b> {entry.message}
            </div>
          ))}
          {!streamEvents.length && !(data?.log?.length) && (
            <div className="muted">جاري استقبال أول نبضة سعرية حية من Binance WebSocket...</div>
          )}
        </div>
      </div>

      {/* Full AI Learning Journal: What / How / From Where / When */}
      <div className="card" style={{ marginBottom: 14 }}>
        <h3 style={{ marginTop: 0 }}>📓 دفتر تعلّم الـ AI الكامل (اتعلم إيه • إزاي • منين • إمتى)</h3>
        <div className="ai-two-col" style={{ marginTop: 10 }}>
          <div style={{ padding: 12, borderRadius: 10, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)' }}>
            <div style={{ fontWeight: 800, color: '#0ecb81', marginBottom: 4 }}>1) اتعلم إيه؟</div>
            <div className="small" style={{ lineHeight: 1.65 }}>
              درّب النموذج <b className="num">{isNum(data?.model_version) ? `v${data?.model_version}` : 'الأول'}</b> على{' '}
              <b className="num">{fmtNum(data?.training_rows, 0)}</b> شمعة، وقيّم{' '}
              <b className="num">{fmtNum(live.evaluated, 0)}</b> توقع حقيقي
              {data?.meta_learner?.evaluated_votes ? (
                <> + <b className="num">{fmtNum(data.meta_learner.evaluated_votes, 0)}</b> تصويت من المدارس والمحللين</>
              ) : null}.
              {features.length > 0 && (
                <> أهم ما يعتمد عليه الآن: <b>{FEATURE_LABELS[features[0].feature] ?? features[0].feature}</b>.</>
              )}
            </div>
          </div>

          <div style={{ padding: 12, borderRadius: 10, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)' }}>
            <div style={{ fontWeight: 800, color: '#f0b90b', marginBottom: 4 }}>2) إزاي بيتعلم ويطوّر نفسه؟</div>
            <div className="small" style={{ lineHeight: 1.65 }}>
              <b>الطبقة 1 (5 موديلز):</b> <code>LightGBM (35%)</code> + <code>HistGB (22%)</code> + <code>ExtraTrees (18%)</code> + شبكة عصبية <code>MLP (15%)</code> + <code>LogReg (10%)</code> بنظام <b>Champion vs Challenger</b>.<br />
              <b>الطبقة 2 (Meta-Learner):</b> بيراجع رأي كل مدرسة ومحلل بعد <b>4 ساعات</b> ويزوّد وزن الأدق تلقائياً.
            </div>
          </div>

          <div style={{ padding: 12, borderRadius: 10, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)' }}>
            <div style={{ fontWeight: 800, color: '#38bdf8', marginBottom: 4 }}>3) منين بيجيب علمه؟</div>
            <div className="small" style={{ lineHeight: 1.65 }}>
              • شموع Binance الحية من <b className="num">{fmtNum(data?.symbols_used, 0)}</b> عملة.<br />
              • 6 مصادر أخبار عاجلة + 4 تقارير محللين عالميين (<code>BeInCrypto / NewsBTC / Bitcoinist / AMBCrypto</code>).<br />
              • بيانات الحيتان + دفتر الأوامر + الخوف والطمع.
            </div>
          </div>

          <div style={{ padding: 12, borderRadius: 10, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)' }}>
            <div style={{ fontWeight: 800, color: '#a78bfa', marginBottom: 4 }}>4) إمتى اتعلم وآخر حفظ؟</div>
            <div className="small" style={{ lineHeight: 1.65 }}>
              • آخر تدريب: <b className="num">{data?.trained_at ? `${fmtTime(data.trained_at)} (${timeAgo(data.trained_at)})` : 'جاري التجهيز'}</b>.<br />
              • الدورة القادمة: <b className="num">{timeAgo(data?.next_training_at)}</b>.<br />
              • الحفظ الدائم: كل <b>30 دقيقة</b> تلقائي على فرع <code>ai-state</code> في GitHub.
            </div>
          </div>
        </div>

        {/* Live 7-Source Meta-Learner Table */}
        <div style={{ marginTop: 14 }}>
          <div style={{ fontWeight: 800, fontSize: '0.95rem', marginBottom: 8 }}>
            🧠 أوزان ودقة كل مدرسة ومحلل (تتعلّم تلقائياً كل 4 ساعات)
          </div>
          <div className="table-wrap">
            <table className="coins-table">
              <thead>
                <tr>
                  <th>المصدر</th>
                  <th>الدقة الحالية</th>
                  <th>التقييمات (صح/الكل)</th>
                  <th>الوزن في OR v2</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(META_SOURCE_LABELS).map(([sid, meta]) => {
                  const s = data?.meta_learner?.sources?.[sid];
                  return (
                    <tr key={sid}>
                      <td>
                        <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>{meta.name}</div>
                        <div className="muted small">{meta.origin}</div>
                      </td>
                      <td className={`num ${s && s.hit_rate_pct >= 52 ? 'up' : s && s.hit_rate_pct < 48 ? 'down' : ''}`}>
                        {s ? `${s.hit_rate_pct.toFixed(1)}%` : '50.0%'}
                      </td>
                      <td className="num muted small">
                        {s ? `${s.wins}/${s.total}` : '0/0'}
                      </td>
                      <td className="num" style={{ fontWeight: 700 }}>
                        {s ? `${s.weight_pct.toFixed(1)}%` : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {error && <ErrorBox error={error} onRetry={refresh} />}

      {loading && !data ? (
        <Loading text="بنحمّل بيانات مختبر الذكاء الاصطناعي..." />
      ) : (
        <>
          <div className="stats-grid">
            <div className="stat-card">
              <div className="stat-label">حالة المحرك</div>
              <div className="stat-value">
                <span className={`status-dot status-${data?.status ?? 'unknown'}`} />
                {aiStatusLabel(data?.status)}
              </div>
              <div className="stat-sub muted small">
                النموذج النشط:{' '}
                <b className="num">{isNum(data?.model_version) ? `v${data?.model_version}` : 'تحت التجهيز'}</b>
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-label">حجم بيانات التدريب</div>
              <div className="stat-value num">{fmtNum(data?.training_rows, 0)}</div>
              <div className="stat-sub muted small">
                شمعة من <span className="num">{fmtNum(data?.symbols_used, 0)}</span> عملة قيادية
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-label">معامل التمييز (ROC AUC)</div>
              <div className={`stat-value num ${isNum(m.auc) && m.auc >= 0.53 ? 'up' : ''}`}>
                {isNum(m.auc) ? m.auc.toFixed(3) : '—'}
              </div>
              <div className="stat-sub muted small">
                دقة الاتجاه: <span className="num">{fmtRatio(typeof m.directional_accuracy === 'number' ? m.directional_accuracy : typeof m.accuracy === 'number' ? m.accuracy : null, 1)}</span>
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-label">توقعات حية تم تقييمها</div>
              <div className="stat-value num">{fmtNum(live.evaluated, 0)}</div>
              <div className="stat-sub muted small">
                في انتظار إغلاق الـ 6 ساعات: <span className="num">{fmtNum(live.pending, 0)}</span>
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-label">دورة التدريب القادمة</div>
              <div className="stat-value">{timeAgo(data?.next_training_at)}</div>
              <div className="stat-sub muted small">
                آخر تدريب: <span className="num">{timeAgo(data?.trained_at)}</span>
              </div>
            </div>
          </div>

          <div className="ai-two-col">
            <div className="card">
              <h3>التقييم الذاتي الحي وأوزان الدمج التكيفية</h3>
              <p className="muted small card-desc">
                المنصة بتسجل توقعات كل شمعة وتقارنها بالسعر الفعلي بعد 6 ساعات، وبتزود وزن الطرف الأدق تلقائياً:
              </p>

              <div className="hit-grid">
                <div className="hit-box">
                  <div className="muted small">دقة الذكاء الاصطناعي (ML)</div>
                  <div className="hit-val num">{fmtRatio(live.ml_hit_rate, 1)}</div>
                  <RatioBar v={live.ml_hit_rate} color="var(--cyan)" />
                </div>
                <div className="hit-box">
                  <div className="muted small">دقة التحليل الفني</div>
                  <div className="hit-val num">{fmtRatio(live.tech_hit_rate, 1)}</div>
                  <RatioBar v={live.tech_hit_rate} color="var(--accent)" />
                </div>
                <div className="hit-box">
                  <div className="muted small">دقة القرار المدمج</div>
                  <div className="hit-val num up">{fmtRatio(live.combined_hit_rate, 1)}</div>
                  <RatioBar v={live.combined_hit_rate} color="var(--green)" />
                </div>
              </div>

              <div className="adaptive-block">
                <div className="sc-head">
                  <span>🧠 وزن الذكاء الاصطناعي: <b className="num">{mlPct.toFixed(1)}%</b></span>
                  <span>📊 وزن التحليل الفني: <b className="num">{techPct.toFixed(1)}%</b></span>
                </div>
                <div className="weights-bar large">
                  <div className="w-ml" style={{ width: `${mlPct}%` }}>
                    AI {mlPct.toFixed(0)}%
                  </div>
                  <div className="w-tech" style={{ width: `${techPct}%` }}>
                    فني {techPct.toFixed(0)}%
                  </div>
                </div>
              </div>

              <div className="kv-grid">
                <div className="kv">
                  <span className="kv-k">دقة إشارات الشراء القوية (Holdout)</span>
                  <span className="kv-v num up">{fmtRatio(typeof m.precision_buy === 'number' ? m.precision_buy : null, 1)}</span>
                </div>
                <div className="kv">
                  <span className="kv-k">تغطية نطاق التوقع (10%–90%)</span>
                  <span className="kv-v num">{fmtRatio(typeof m.band_coverage === 'number' ? m.band_coverage : null, 1)}</span>
                </div>
                <div className="kv">
                  <span className="kv-k">متوسط حركة السوق بعد إشارات الشراء</span>
                  <span className="kv-v num"><Pct v={live.avg_return_buy} /></span>
                </div>
                <div className="kv">
                  <span className="kv-k">متوسط حركة السوق بعد إشارات البيع</span>
                  <span className="kv-v num"><Pct v={live.avg_return_sell} /></span>
                </div>
              </div>
            </div>

            <div className="card">
              <h3>أهم المؤشرات اللي الـ AI اتعلم يعتمد عليها</h3>
              {features.length ? (
                <div className="fi-list">
                  {features.slice(0, 14).map((f) => (
                    <div key={f.feature} className="fi-row">
                      <div className="fi-name">
                        <span>{FEATURE_LABELS[f.feature] ?? f.feature}</span>
                        <span className="muted small num">{f.feature}</span>
                      </div>
                      <div className="fi-bar-wrap">
                        <div
                          className="fi-bar"
                          style={{ width: `${(f.importance / maxImp) * 100}%` }}
                        />
                      </div>
                      <span className="num small fi-pct">{(f.importance * 100).toFixed(1)}%</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="empty">جاري تدريب النموذج الأول لاستخراج أهمية المؤشرات...</div>
              )}
            </div>
          </div>

          <div className="ai-two-col">
            <div className="card table-card">
              <div className="card-pad-head">
                <h3>سجل أجيال النماذج (Champion / Challenger)</h3>
              </div>
              <div className="table-wrap">
                <table className="coins-table">
                  <thead>
                    <tr>
                      <th>الإصدار</th>
                      <th>وقت التدريب</th>
                      <th>صفوف التدريب</th>
                      <th>ROC AUC</th>
                      <th>الدقة</th>
                      <th>القرار</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data?.history ?? []).map((h) => (
                      <tr key={h.version}>
                        <td className="num">
                          <b>v{h.version}</b>
                          {h.version === data?.model_version && <span className="active-tag">النشط</span>}
                        </td>
                        <td className="num muted-2">{fmtTime(h.trained_at)}</td>
                        <td className="num">{fmtNum(h.rows, 0)}</td>
                        <td className="num">{isNum(h.auc) ? h.auc.toFixed(3) : '—'}</td>
                        <td className="num">{fmtRatio(h.accuracy, 1)}</td>
                        <td>
                          {h.promoted ? (
                            <span className="outcome-pill win">✓ تمت الترقية</span>
                          ) : (
                            <span className="outcome-pill loss">✕ مرفوض</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!(data?.history?.length) && (
                  <div className="empty">لسه أول نموذج تحت التدريب — هيظهر هنا خلال ثواني</div>
                )}
              </div>
            </div>

            <div className="card">
              <h3>سجل عمليات التعلم الذاتي المباشر</h3>
              <div className="ai-log">
                {(data?.log ?? []).map((entry, idx) => (
                  <div key={idx} className="ai-log-row">
                    <span className="num muted small">{fmtTime(entry.time, false)}</span>
                    <span>{entry.message}</span>
                  </div>
                ))}
                {!(data?.log?.length) && <div className="muted small">لا توجد رسائل بعد...</div>}
              </div>
            </div>
          </div>
        </>
      )}
        </>
      )}
    </div>
  );
}
