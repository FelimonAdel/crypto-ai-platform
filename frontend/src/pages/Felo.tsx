import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { ExclusiveAdvisorCard } from '../components/ExclusiveAdvisorCard';
import { MarketClockCard } from '../components/MarketClockCard';
import { ErrorBox, Loading, Pct } from '../components/ui';
import { computeCoinForecasts } from '../edge/forecasts';
import { fmtPrice, isNum } from '../format';
import { usePolling } from '../hooks/usePolling';
import { usePortfolio } from '../hooks/usePortfolio';
import { useLive, useTickers } from '../live/LiveContext';
import type { AiStatus, CoinDecision, CoinRow } from '../types';

function fmtUsd(v: number | null | undefined, signed = false): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  const sign = signed ? (v > 0 ? '+' : v < 0 ? '-' : '') : v < 0 ? '-' : '';
  return `${sign}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function Felo() {
  const { conn } = useLive();
  const tickers = useTickers();
  const { budget, positions } = usePortfolio();

  const ovQ = usePolling(() => api.overview(), 30_000, []);
  const aiQ = usePolling<AiStatus>(() => api.aiStatus(), 60_000, []);

  const [showInspector, setShowInspector] = useState(false);
  const [showClock, setShowClock] = useState(false);
  const [showRejected, setShowRejected] = useState(false);

  // Merge live Binance WS prices across all 520 pairs
  const coins = useMemo(() => {
    return (ovQ.data?.coins ?? []).map((c) => {
      const t = tickers[c.symbol];
      if (!t) return c;
      return {
        ...c,
        price: isNum(t.price) ? t.price : c.price,
        change_24h: isNum(t.change_24h) ? t.change_24h : c.change_24h,
        quote_volume: isNum(t.quote_volume) ? t.quote_volume : c.quote_volume,
      };
    });
  }, [ovQ.data, tickers]);

  const coinMap = useMemo(() => {
    const m = new Map<string, CoinRow & { fc: ReturnType<typeof computeCoinForecasts> }>();
    for (const c of coins) m.set(c.symbol, { ...c, fc: computeCoinForecasts(c) });
    return m;
  }, [coins]);

  // BTC Shock & Market Regime from AI snapshot
  const regime = aiQ.data?.regime ?? null;
  const btcChange1h = regime?.btc_change_1h_pct ?? null;
  const btcShock = Boolean(regime?.btc_shock) || (typeof btcChange1h === 'number' && btcChange1h <= -1.4);

  // Deep pre-filter funnel: all Binance pairs -> high liquidity ($5M+, non-synthetic) -> up to 14 deep OR v4 checks
  const { liquidCount, scanSymbols, heldCount } = useMemo(() => {
    const held = positions.map((p) => p.symbol);
    const liquid = [...coinMap.values()].filter(
      (c) => !/B$/.test(c.base || '') && (c.quote_volume ?? 0) >= 5_000_000,
    );
    // Prioritize liquid coins by volatility-adjusted dynamic edge (no hardcoded +4%)
    const edgeScore = (c: CoinRow & { fc: ReturnType<typeof computeCoinForecasts> }) => {
      const atrPct = typeof c.atr_pct === 'number' ? c.atr_pct * 100 : 1.2;
      const buyBias = c.fc.actionGroup === 'BUY' ? 40 : c.fc.actionGroup === 'WAIT' ? 10 : -20;
      const volFit = atrPct >= 0.6 && atrPct <= 4.0 ? 20 : atrPct > 4.0 ? -15 : 0;
      return buyBias + volFit + c.fc.optimalPct * 0.5 + (c.score ?? 0) * 0.4;
    };
    const buyCands = [...liquid]
      .sort((a, b) => edgeScore(b) - edgeScore(a))
      .slice(0, 9)
      .map((c) => c.symbol);
    const sellCands = [...liquid]
      .filter((c) => c.fc.actionGroup === 'SELL')
      .sort((a, b) => b.fc.optimalPct - a.fc.optimalPct)
      .slice(0, 3)
      .map((c) => c.symbol);
    const mergedSyms = [...new Set([...held, ...buyCands, ...sellCands])].slice(0, 14);
    return { liquidCount: liquid.length, scanSymbols: mergedSyms, heldCount: held.length };
  }, [coinMap, positions]);

  const scanKey = scanSymbols.join(',');
  const [decisionsMap, setDecisionsMap] = useState<Record<string, CoinDecision>>({});
  const [scanProgress, setScanProgress] = useState<{ done: number; total: number; active: boolean }>({
    done: 0,
    total: 0,
    active: false,
  });

  // Batched deep OR v4 verification (batches of 4 to avoid rate limits while vetting up to 14 coins)
  useEffect(() => {
    if (!scanKey) return;
    let alive = true;
    const syms = scanKey.split(',').filter(Boolean);
    setScanProgress({ done: 0, total: syms.length, active: true });

    (async () => {
      let done = 0;
      for (let i = 0; i < syms.length; i += 4) {
        if (!alive) break;
        const batch = syms.slice(i, i + 4);
        const results = await Promise.allSettled(batch.map((s) => api.decision(s)));
        if (!alive) break;
        const next: Record<string, CoinDecision> = {};
        results.forEach((res, idx) => {
          if (res.status === 'fulfilled' && res.value?.or_solution) {
            next[batch[idx]] = res.value;
          }
        });
        done += batch.length;
        if (Object.keys(next).length) setDecisionsMap((prev) => ({ ...prev, ...next }));
        setScanProgress({ done, total: syms.length, active: done < syms.length });
      }
      if (alive) setScanProgress((p) => ({ ...p, active: false }));
    })();

    return () => {
      alive = false;
    };
  }, [scanKey]);

  // ONE Source of Truth: confirmed OR v4 BUY (dynamic ATR/cost-adjusted), SELL alerts, and rejected closest candidates
  const { confirmedBuys, confirmedSells, rejectedTop } = useMemo(() => {
    const buys: CoinDecision[] = [];
    const sells: CoinDecision[] = [];
    const rejected: CoinDecision[] = [];
    const heldSet = new Set(positions.map((p) => p.symbol));

    for (const dec of Object.values(decisionsMap)) {
      const orSol = dec.or_solution;
      if (!orSol) continue;
      if (orSol.optimal_action === 'BUY') {
        buys.push(dec);
      } else if (orSol.optimal_action === 'SELL') {
        sells.push(dec);
      } else if (!heldSet.has(dec.symbol)) {
        rejected.push(dec);
      }
    }
    const byQuality = (a: CoinDecision, b: CoinDecision) =>
      (b.or_solution?.signal_quality_score ?? b.or_solution?.conviction_pct ?? 0) -
        (a.or_solution?.signal_quality_score ?? a.or_solution?.conviction_pct ?? 0) ||
      (b.or_solution?.net_target_pct ?? 0) - (a.or_solution?.net_target_pct ?? 0);

    buys.sort(byQuality);
    sells.sort((a, b) => (b.or_solution?.signal_quality_score ?? 0) - (a.or_solution?.signal_quality_score ?? 0));
    rejected.sort((a, b) => (b.or_solution?.net_score ?? -999) - (a.or_solution?.net_score ?? -999));

    return {
      confirmedBuys: buys.slice(0, 4),
      confirmedSells: sells.slice(0, 3),
      rejectedTop: rejected.slice(0, 4),
    };
  }, [decisionsMap, positions]);

  // Portfolio live P&L + weakest holding strictly using OR v4
  const pf = useMemo(() => {
    const FEE_RT = 0.002;
    let invested = 0;
    let curVal = 0;
    const rows = positions.map((p) => {
      const c = coinMap.get(p.symbol);
      const dec = decisionsMap[p.symbol];
      const orSol = dec?.or_solution;
      const price = dec?.price ?? c?.price ?? p.entryPrice;
      const qty = p.entryPrice > 0 ? p.amountUsd / p.entryPrice : 0;
      const val = qty * price;
      const fee = p.amountUsd * FEE_RT;
      const pnlUsd = val - p.amountUsd - fee;
      const pnlPct = p.amountUsd > 0 ? (pnlUsd / p.amountUsd) * 100 : 0;
      const grp = orSol ? orSol.optimal_action : 'HOLD';

      invested += p.amountUsd;
      curVal += val - fee;

      return {
        ...p,
        price,
        val,
        pnlUsd,
        pnlPct,
        action: grp,
        grade: orSol?.grade ?? 'C',
        reasons: orSol?.nomination_reasons ?? [],
      };
    });
    const totalPnl = curVal - invested;
    const totalPnlPct = invested > 0 ? (totalPnl / invested) * 100 : 0;
    const cashUsd = Math.max(0, budget - invested);
    const sellRows = rows.filter((r) => r.action === 'SELL').sort((a, b) => a.pnlPct - b.pnlPct);
    const topWeak = sellRows[0]
      ? {
          base: sellRows[0].base,
          symbol: sellRows[0].symbol,
          value: sellRows[0].val,
          pnlPct: sellRows[0].pnlPct,
          actionGroup: sellRows[0].action,
          grade: sellRows[0].grade,
        }
      : null;
    return { invested, curVal, totalPnl, totalPnlPct, cashUsd, weakest: topWeak, rows };
  }, [positions, coinMap, budget, decisionsMap]);

  // Unified ONE Optimal Solution Hero (OR v4)
  const bestDec = confirmedBuys[0] ?? null;
  const bestOr = bestDec?.or_solution ?? null;
  const moveUsd = pf.weakest ? pf.weakest.value : pf.cashUsd > 0 ? pf.cashUsd : budget;

  let heroTone: 'adv-buy' | 'adv-sell' | 'adv-wait' = 'adv-wait';
  let heroBadge = scanProgress.active && !bestDec ? `فحص كمي (${scanProgress.done}/${scanProgress.total})...` : 'NO TRADE / انتظار آمن';
  let heroTitle = 'خليك في USDT — مفيش فرصة عدّت شروط OR v4 الديناميكية الآن';
  let heroDesc = 'بعد الفحص العميق (الـ 5 موديلز AI المعايَرة + الـ 5 مدارس + Ichimoku + Volume Profile + Anchored VWAP + CVD + مانع المطاردة والفخ + الأخبار + الحيتان + دفتر الأوامر + التكلفة الفعلية 0.30%)، الاحتفاظ بالسيولة هو القرار الأصح دلوقتي.';

  if (btcShock) {
    heroTone = 'adv-sell';
    heroBadge = '🚨 Safe Mode — BTC';
    heroTitle = 'السوق يهبط بعنف — احفظ فلوسك في USDT';
    heroDesc = `البيتكوين هبط بنسبة ${btcChange1h !== null ? `${btcChange1h.toFixed(2)}%` : 'عالية'} خلال ساعة. تم تفعيل Safe Mode لمنع أي شراء جديد لحد ما السوق يهدأ.`;
  } else if (pf.weakest && bestDec && bestOr) {
    heroTone = 'adv-buy';
    heroBadge = `تحويل ذكي [${bestOr.grade ?? 'B'}]`;
    heroTitle = `انقل من ${pf.weakest.base} إلى ${bestDec.base}/USDT`;
    heroDesc = `${pf.weakest.base} في وضع بيع، بينما ${bestDec.base}/USDT اجتازت فحص OR v4 بهدف ديناميكي صافي +${(bestOr.net_target_pct ?? 0).toFixed(2)}% بعد التكلفة. المبلغ المقترح: ${fmtUsd(moveUsd)}.`;
  } else if (bestDec && bestOr) {
    heroTone = 'adv-buy';
    heroBadge = `شراء مؤهل [${bestOr.grade ?? 'B'}]`;
    heroTitle = `اشتري ${bestDec.base}/USDT — صافي +${(bestOr.net_target_pct ?? 0).toFixed(2)}%`;
    heroDesc = `جودة الإشارة ${Math.round(bestOr.signal_quality_score ?? bestOr.conviction_pct ?? 0)}/100 • جودة البيانات ${Math.round(bestOr.data_quality_score ?? 0)}/100 • مخاطرة ${Math.round(bestOr.risk_score ?? 0)}/100. (${bestOr.prob_status_ar ?? 'الاحتمال غير معاير بعد'}).`;
  } else if (pf.weakest && pf.weakest.actionGroup === 'SELL') {
    heroTone = 'adv-sell';
    heroBadge = `خروج وحماية [${pf.weakest.grade ?? 'B'}]`;
    heroTitle = `اخرج من ${pf.weakest.base} إلى USDT`;
    heroDesc = `عملة ${pf.weakest.base} في وضع بيع ومفيش بديل يجتاز شروط OR v4 والأمان حالياً — الكاش USDT هو الأفضل.`;
  }

  return (
    <div className="page felo-page">
      {/* Clean Single Header */}
      <div className="felo-top-bar">
        <div>
          <h1 className="felo-brand-title">
            <span className="felo-spark">🎯</span> قراراتي — Felo
          </h1>
          <p className="muted small">
            مصدر ثقة واحد (<b>OR v4 QUANT</b>) • أهداف ديناميكية بعد الرسوم والانزلاق (0.30%)
          </p>
        </div>
        <span className={`sig-badge ${conn === 'open' ? 'sig-buy' : 'sig-hold'}`}>
          {conn === 'open' ? '● لايف' : '○ بيتحدث'}
        </span>
      </div>

      {ovQ.error && !ovQ.data && <ErrorBox error={ovQ.error} onRetry={ovQ.refresh} />}
      {ovQ.loading && !ovQ.data && <Loading text="جاري تشغيل الفحص العميق للسوق..." />}

      {/* Honest Statistical Safety Banner when live accuracy < 48% */}
      {typeof aiQ.data?.live?.combined_hit_rate === 'number' &&
        (aiQ.data?.live?.evaluated ?? 0) >= 50 &&
        aiQ.data.live.combined_hit_rate < 0.48 && (
          <div className="card felo-warn-banner">
            <div style={{ fontWeight: 900, color: '#f6465d', marginBottom: 4 }}>
              ⚠️ صمام حماية رأس المال مفعّل تلقائياً
            </div>
            <div className="small">
              الدقة الحية المدمجة حالياً{' '}
              <b className="num">{(aiQ.data.live.combined_hit_rate * 100).toFixed(1)}%</b>{' '}
              (الـ AI: <b className="num">{((aiQ.data.live.ml_hit_rate ?? 0) * 100).toFixed(1)}%</b> • الفني:{' '}
              <b className="num">{((aiQ.data.live.tech_hit_rate ?? 0) * 100).toFixed(1)}%</b>).
              الأفضل حالياً <b>متدخلش صفقات متكررة</b> لحد ما الدقة تعدّي 52% — تم تشديد شروط الشراء (أهداف ديناميكية + R/R صافي أعلى + تناقض أقل) تلقائياً.
            </div>
          </div>
        )}

      {/* Deep Scan Funnel Strip */}
      <div className="felo-funnel card">
        <div className="felo-funnel-step">
          <b className="num">{coins.length || 0}</b>
          <span className="small muted">عملة بالسوق</span>
        </div>
        <span className="felo-funnel-arrow">←</span>
        <div className="felo-funnel-step">
          <b className="num">{liquidCount}</b>
          <span className="small muted">سيولة ≥ $5M</span>
        </div>
        <span className="felo-funnel-arrow">←</span>
        <div className="felo-funnel-step">
          <b className="num">
            {scanProgress.active ? `${scanProgress.done}/${scanProgress.total}` : scanSymbols.length}
          </b>
          <span className="small muted">فحص OR v4</span>
        </div>
        <span className="felo-funnel-arrow">←</span>
        <div className="felo-funnel-step">
          <b className={`num ${confirmedBuys.length > 0 ? 'up' : ''}`}>{confirmedBuys.length}</b>
          <span className="small muted">فرصة مؤهلة</span>
        </div>
      </div>

      {/* 1. ONE Unified Action Hero */}
      <section className={`card felo-hero ${heroTone}`}>
        <div className="felo-hero-head">
          <span className="felo-step-pill">
            القرار النهائي الموحّد • {regime?.label_ar ?? 'جاري قراءة حالة السوق'}
          </span>
          <span className="sig-badge">{heroBadge}</span>
        </div>
        <h2 className="felo-hero-title">{heroTitle}</h2>
        <p className="felo-hero-desc">{heroDesc}</p>
        {bestOr?.plain_answers && (
          <div className="or-reasons-box" style={{ marginTop: 10, borderColor: 'rgba(240, 185, 11, 0.35)' }}>
            <div className="or-reasons-title">💬 إجاباتك المباشرة (بالعربي المصري):</div>
            <div className="small" style={{ display: 'grid', gap: 3, lineHeight: 1.5 }}>
              <div><b>• أشتري ولا أستنى؟</b> {bestOr.plain_answers.buy_or_wait}</div>
              <div><b>• أنهي عملة؟</b> {bestOr.plain_answers.which_coin}</div>
              {bestOr.plain_answers.entry !== null && (
                <div className="num"><b>• دخول / أقصى دخول:</b> {fmtPrice(bestOr.plain_answers.entry)} / {fmtPrice(bestOr.plain_answers.max_entry)}</div>
              )}
              <div className="num"><b>• التخصيص المقترح:</b> {bestOr.plain_answers.allocation_pct}% (حد مخاطرة 1% للحساب)</div>
              {bestOr.plain_answers.take_profit !== null && (
                <div className="num"><b>• الهدف / إلغاء القرار (SL):</b> {fmtPrice(bestOr.plain_answers.take_profit)} / {fmtPrice(bestOr.plain_answers.invalidate_at)}</div>
              )}
              <div className="num">
                <b>• ربح / خسارة صافي:</b>{' '}
                <span className="up">{bestOr.plain_answers.potential_profit_pct !== null ? `+${bestOr.plain_answers.potential_profit_pct}%` : '—'}</span> /{' '}
                <span className="down">{bestOr.plain_answers.potential_loss_pct}%</span>
              </div>
              <div><b>• إيه اللي ممكن يخليه غلط؟</b> {bestOr.plain_answers.what_could_go_wrong}</div>
            </div>
          </div>
        )}
        {bestDec && !btcShock && (
          <div className="felo-hero-actions">
            <Link to={`/coin/${bestDec.symbol}`} className="btn primary small">
              افتح جراف وخطة {bestDec.base}/USDT ←
            </Link>
          </div>
        )}
        <div className="small muted" style={{ marginTop: 8 }}>
          ملاحظة علمية صريحة: الأهداف الديناميكية مبنية على ATR والسيولة والتكلفة الفعلية (0.30% رسوم + انزلاق)، ولا يوجد نظام يضمن الربح — التزم دائماً بوقف الخسارة.
        </div>
      </section>

      {/* 2. Deeply Vetted Confirmed BUY Opportunities (Dynamic OR v4) */}
      <section className="card">
        <div className="felo-sec-head">
          <div>
            <div className="felo-step-pill">🎯 ترشيحات الشراء المؤهلة (OR v4 ديناميكي)</div>
            <h3 className="felo-sec-title">
              {scanProgress.active && !confirmedBuys.length
                ? `جاري الفحص الكمي (${scanProgress.done}/${scanProgress.total})...`
                : confirmedBuys.length > 0
                  ? `${confirmedBuys.length} فرصة اجتازت كل الفحوص الصارمة`
                  : 'لا توجد فرص شراء مؤهلة الآن (NO TRADE / WAIT)'}
            </h3>
          </div>
          {!btcShock && rejectedTop.length > 0 && (
            <button
              type="button"
              className="btn ghost small"
              onClick={() => setShowRejected((v) => !v)}
            >
              {showRejected ? 'إخفاء المرفوضات ▲' : `ليه باقي العملات اترفضت؟ (${rejectedTop.length}) ▼`}
            </button>
          )}
        </div>

        {!btcShock && confirmedBuys.length > 0 ? (
          <div className="felo-vetted-list">
            {confirmedBuys.map((dec) => {
              const orSol = dec.or_solution!;
              const tp = dec.trade_plan;
              return (
                <div key={dec.symbol} className="felo-vetted-card buy">
                  <div className="felo-vetted-head">
                    <div>
                      <b className="num" style={{ fontSize: '1.08rem' }}>{dec.base}/USDT</b>
                      <div className="small muted num">
                        السعر الحي: {fmtPrice(dec.price)} • سيولة: $
                        {((dec.quote_volume ?? 0) / 1_000_000).toFixed(1)}M • جودة بيانات: {Math.round(orSol.data_quality_score ?? 0)}/100
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <span className="sig-badge sig-buy">
                        اشتري [{orSol.grade ?? 'B'}] جودة {Math.round(orSol.signal_quality_score ?? orSol.conviction_pct ?? 0)}/100
                      </span>
                      {typeof orSol.net_target_pct === 'number' && (
                        <span className="sig-badge sig-buy num">
                          صافي +{orSol.net_target_pct.toFixed(1)}%
                        </span>
                      )}
                    </div>
                  </div>

                  {tp && (
                    <div className="felo-plan-grid num">
                      <div>
                        <span className="small muted">دخول</span>
                        <b>{fmtPrice(tp.entry)}</b>
                      </div>
                      <div>
                        <span className="small muted">وقف الخسارة</span>
                        <b className="down">{fmtPrice(tp.stop_loss)}</b>
                      </div>
                      <div>
                        <span className="small muted">هدف 1</span>
                        <b className="up">{fmtPrice(tp.take_profit_1)}</b>
                      </div>
                      <div>
                        <span className="small muted">هدف 2 (ديناميكي)</span>
                        <b className="up">{fmtPrice(tp.take_profit_2)}</b>
                      </div>
                    </div>
                  )}

                  {orSol.nomination_reasons && orSol.nomination_reasons.length > 0 && (
                    <div className="or-reasons-box" style={{ margin: '10px 0 8px' }}>
                      <div className="or-reasons-title">✅ ليه العملة دي اترشحت؟</div>
                      <ul className="or-reasons-list">
                        {orSol.nomination_reasons.map((r, i) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <Link to={`/coin/${dec.symbol}`} className="btn ghost small">
                    افتح التحليل والجراف الكامل لـ {dec.base} ←
                  </Link>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="small muted" style={{ lineHeight: 1.65, padding: '4px 0' }}>
            {btcShock
              ? '🚨 تم تفعيل Safe Mode وإيقاف ترشيحات الشراء مؤقتاً بسبب صدمة هبوط البيتكوين — حافظ على سيولتك في USDT.'
              : scanProgress.active
                ? 'بنفحص دلوقتي أقوى العملات عالية السيولة عبر الـ 5 موديلز AI المعايَرة + الـ 5 مدارس + Ichimoku/VP/AVWAP/CVD + مانع الفخ والمطاردة + دفتر الأوامر...'
                : 'مفيش أي عملة في السوق دلوقتي عدّت جميع الفحوص الديناميكية الصارمة في OR v4. الاحتفاظ بـ USDT بيحميك من الصفقات العشوائية الخاسرة.'}
          </div>
        )}

        {showRejected && rejectedTop.length > 0 && (
          <div className="felo-reject-list">
            <div className="small" style={{ fontWeight: 700, marginBottom: 6, color: '#fbbf24' }}>
              🔍 أمثلة لعملات اتفحصت عميقاً واترفضت (شفافية كاملة):
            </div>
            {rejectedTop.map((dec) => {
              const orSol = dec.or_solution!;
              return (
                <div key={dec.symbol} className="felo-reject-row">
                  <div className="felo-reject-top">
                    <b className="num">{dec.base}/USDT</b>
                    <span className={`sig-badge ${orSol.optimal_action === 'AVOID' ? 'sig-sell' : 'sig-hold'}`}>
                      {orSol.optimal_action}
                      {typeof orSol.net_target_pct === 'number' ? ` (صافي +${orSol.net_target_pct.toFixed(1)}%)` : ''}
                    </span>
                  </div>
                  <div className="small muted">
                    {(orSol.nomination_reasons ?? [])[0] ?? orSol.conflict_label}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. Confirmed SELL / Exit Warnings */}
      {confirmedSells.length > 0 && (
        <section className="card">
          <div className="felo-sec-head">
            <div>
              <div className="felo-step-pill">🔴 تحذيرات البيع والخروج المؤكدة</div>
              <h3 className="felo-sec-title">عملات اتفق المحرك على ضعفها</h3>
            </div>
          </div>
          <div className="felo-vetted-list">
            {confirmedSells.map((dec) => {
              const orSol = dec.or_solution!;
              return (
                <Link key={dec.symbol} to={`/coin/${dec.symbol}`} className="felo-vetted-card sell">
                  <div className="felo-vetted-head">
                    <b className="num">{dec.base}/USDT</b>
                    <span className="sig-badge sig-sell">
                      بيع / تجنّب [{orSol.grade ?? 'B'}] {Math.round(orSol.signal_quality_score ?? orSol.conviction_pct ?? 0)}/100
                    </span>
                  </div>
                  {orSol.nomination_reasons && orSol.nomination_reasons[0] && (
                    <div className="small muted" style={{ marginTop: 4 }}>
                      {orSol.nomination_reasons[0]}
                    </div>
                  )}
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {/* 4. Your Held Positions Snapshot (100% synced with OR v3) */}
      <section className="card felo-money-card">
        <div className="felo-sec-head">
          <div>
            <div className="felo-step-pill">💼 وضع فلوسك ({heldCount} صفقات)</div>
            <h3 className="felo-sec-title">ملخص محفظتك الموحّد</h3>
          </div>
          <Link to="/portfolio" className="btn ghost small">
            إدارة محفظتي ←
          </Link>
        </div>
        <div className="felo-money-grid">
          <div>
            <span className="small muted">المستثمر</span>
            <b className="num">{fmtUsd(pf.invested)}</b>
          </div>
          <div>
            <span className="small muted">الربح / الخسارة</span>
            <b className={`num ${pf.totalPnl >= 0 ? 'up' : 'down'}`}>
              {fmtUsd(pf.totalPnl, true)} ({pf.totalPnlPct >= 0 ? '+' : ''}
              {pf.totalPnlPct.toFixed(1)}%)
            </b>
          </div>
          <div>
            <span className="small muted">كاش USDT متاح</span>
            <b className="num">{fmtUsd(pf.cashUsd)}</b>
          </div>
        </div>
        {pf.rows.length > 0 && (
          <div className="felo-held-list">
            {pf.rows.map((p) => (
              <Link key={p.id} to={`/coin/${p.symbol}`} className="felo-held-row">
                <div>
                  <b className="num">{p.base}/USDT</b>
                  <div className="small muted num">
                    {fmtUsd(p.val)} •{' '}
                    <span className={p.pnlPct >= 0 ? 'up' : 'down'}>
                      <Pct v={p.pnlPct} />
                    </span>
                  </div>
                </div>
                <span
                  className={`sig-badge ${p.action === 'BUY' ? 'sig-buy' : p.action === 'SELL' ? 'sig-sell' : 'sig-hold'}`}
                >
                  {p.action === 'BUY' ? `احتفظ [${p.grade}]` : p.action === 'SELL' ? `اخرج [${p.grade}]` : `انتظر [${p.grade}]`}
                </span>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* 5. Collapsible Deep Coin Inspector & Market Clock (zero clutter!) */}
      <div className="felo-tools-row">
        <button type="button" className="btn ghost small" onClick={() => setShowInspector((v) => !v)}>
          {showInspector ? 'إخفاء فاحص العملات اليدوي ▲' : '🔍 افحص أي عملة أخرى يدوياً (OR v4) ▼'}
        </button>
        <button type="button" className="btn ghost small" onClick={() => setShowClock((v) => !v)}>
          {showClock ? 'إخفاء ساعة السوق ▲' : '🕒 ساعة السوق وموعد الإغلاق ▼'}
        </button>
      </div>
      {showInspector && <ExclusiveAdvisorCard coins={coins} />}
      {showClock && <MarketClockCard />}
    </div>
  );
}
