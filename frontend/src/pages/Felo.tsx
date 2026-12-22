import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { ExclusiveAdvisorCard } from '../components/ExclusiveAdvisorCard';
import { MarketClockCard } from '../components/MarketClockCard';
import { ErrorBox, Loading, Pct } from '../components/ui';
import { computeCoinForecasts } from '../edge/forecasts';
import { isNum, timeAgo } from '../format';
import { usePolling } from '../hooks/usePolling';
import { usePortfolio } from '../hooks/usePortfolio';
import { useLive, useTickers } from '../live/LiveContext';
import type { AiStatus, CoinRow } from '../types';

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

  // Live merged Binance prices across all 520 pairs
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

  // Market breadth counts
  const breadth = useMemo(() => {
    let buy = 0;
    let sell = 0;
    let wait = 0;
    for (const c of coinMap.values()) {
      if (c.fc.actionGroup === 'BUY') buy++;
      else if (c.fc.actionGroup === 'SELL') sell++;
      else wait++;
    }
    return { buy, sell, wait, total: buy + sell + wait };
  }, [coinMap]);

  // Top 3 high-liquidity BUY opportunities (excluding coins user already holds)
  const topTargets = useMemo(() => {
    const heldSet = new Set(positions.map((p) => p.symbol));
    const pool = [...coinMap.values()].filter(
      (c) =>
        c.fc.actionGroup === 'BUY' &&
        !heldSet.has(c.symbol) &&
        c.fc.h1.pct > 0 &&
        c.fc.d1.pct > 0 &&
        !/B$/.test(c.base || ''),
    );
    const highLiq = pool
      .filter((c) => (c.quote_volume ?? 0) >= 5_000_000)
      .sort((a, b) => b.fc.optimalPct - a.fc.optimalPct);
    if (highLiq.length) return highLiq.slice(0, 3);
    const medLiq = pool
      .filter((c) => (c.quote_volume ?? 0) >= 1_000_000)
      .sort((a, b) => b.fc.optimalPct - a.fc.optimalPct);
    if (medLiq.length) return medLiq.slice(0, 3);
    return pool.sort((a, b) => b.fc.optimalPct - a.fc.optimalPct).slice(0, 3);
  }, [coinMap, positions]);

  // Portfolio live P&L + weakest holding check
  const pf = useMemo(() => {
    const FEE_RT = 0.002;
    let invested = 0;
    let curVal = 0;
    let weakest: { base: string; symbol: string; value: number; pnlPct: number; actionGroup: string } | null = null;
    let bestHold: { base: string; pnlPct: number } | null = null;

    for (const p of positions) {
      const c = coinMap.get(p.symbol);
      const price = c?.price ?? p.entryPrice;
      const qty = p.entryPrice > 0 ? p.amountUsd / p.entryPrice : 0;
      const val = qty * price;
      const fee = p.amountUsd * FEE_RT;
      const pnlUsd = val - p.amountUsd - fee;
      const pnlPct = p.amountUsd > 0 ? (pnlUsd / p.amountUsd) * 100 : 0;
      const grp = c?.fc.actionGroup ?? 'WAIT';

      invested += p.amountUsd;
      curVal += val - fee;

      if (
        grp === 'SELL' &&
        (!weakest || weakest.actionGroup !== 'SELL' || pnlPct < weakest.pnlPct)
      ) {
        weakest = { base: p.base, symbol: p.symbol, value: val, pnlPct, actionGroup: grp };
      } else if (!weakest && grp === 'WAIT' && (c?.fc.h1.pct ?? 0) < 0) {
        weakest = { base: p.base, symbol: p.symbol, value: val, pnlPct, actionGroup: grp };
      }
      if (!bestHold || pnlPct > bestHold.pnlPct) {
        bestHold = { base: p.base, pnlPct };
      }
    }

    const totalPnl = curVal - invested;
    const totalPnlPct = invested > 0 ? (totalPnl / invested) * 100 : 0;
    const cashUsd = Math.max(0, budget - invested);
    return { invested, curVal, totalPnl, totalPnlPct, cashUsd, weakest, bestHold };
  }, [positions, coinMap, budget]);

  // Unified ONE Optimal Action (combines BTC Shock + Portfolio + 2h forecast + OR)
  const best = topTargets[0] ?? null;
  const est2hRaw = best ? Math.max(-6, Math.min(6, best.fc.h1.pct * 1.45)) : 0;
  const est2hNetPct = best ? Math.max(-6, est2hRaw - 0.2) : 0;
  const moveUsd = pf.weakest ? pf.weakest.value : pf.cashUsd > 0 ? pf.cashUsd : budget;
  const est2hUsd = (moveUsd * est2hNetPct) / 100;

  let heroTone: 'adv-buy' | 'adv-sell' | 'adv-wait' = 'adv-wait';
  let heroBadge = 'انتظار آمن';
  let heroTitle = 'خليك في USDT دلوقتي وانتظر فرصة أقوى';
  let heroDesc = 'السوق حالياً متذبذب أو بدون عائد ساعتين واضح بعد عمولة Binance (0.2%). حماية رأس مالك هي القرار الأمثل.';

  if (btcShock) {
    heroTone = 'adv-sell';
    heroBadge = '🚨 طوارئ BTC';
    heroTitle = 'السوق وحش دلوقتي — ارجع احفظ فلوسك في USDT';
    heroDesc = `البيتكوين هبط فجأة بنسبة ${btcChange1h !== null ? `${btcChange1h.toFixed(2)}%` : 'عالية'} خلال ساعة. أوقف أي شراء جديد فوراً وخليك حامي فلوسك في USDT لحد ما السوق يهدأ.`;
  } else if (pf.weakest && best && est2hNetPct > 0.15) {
    heroTone = 'adv-buy';
    heroBadge = 'تحويل ذكي 🔁';
    heroTitle = `انقل من ${pf.weakest.base} إلى ${best.base}/USDT دلوقتي`;
    heroDesc = `لو نقلت ${fmtUsd(moveUsd)} من ${pf.weakest.base} إلى ${best.base}/USDT، المتوقع الإحصائي خلال ساعتين حوالي +${est2hNetPct.toFixed(2)}% (${fmtUsd(est2hUsd, true)}) بعد عمولة Binance.`;
  } else if (best && est2hNetPct > 0.15) {
    heroTone = 'adv-buy';
    heroBadge = 'أفضل فرصة الآن 🟢';
    heroTitle = `ادخل في ${best.base}/USDT (الأعلى إجماعاً ${best.fc.optimalPct.toFixed(0)}%)`;
    heroDesc = `لو دخلت بكاشك المتاح ${fmtUsd(moveUsd)}، المتوقع الإحصائي خلال ساعتين حوالي +${est2hNetPct.toFixed(2)}% (${fmtUsd(est2hUsd, true)}) بعد عمولة Binance (0.2%).`;
  } else if (pf.weakest && pf.weakest.actionGroup === 'SELL') {
    heroTone = 'adv-sell';
    heroBadge = 'حماية رأس المال 🔴';
    heroTitle = `اخرج من ${pf.weakest.base} وحوّل لـ USDT`;
    heroDesc = `عملة ${pf.weakest.base} ضعيفة حالياً ومفيش بديل قوي كفاية يعوّض المخاطرة والعمولة — الكاش USDT هو الأمان.`;
  }

  return (
    <div className="page felo-page">
      {/* Unified Command Header */}
      <div className="felo-top-bar">
        <div>
          <h1 className="felo-brand-title">
            <span className="felo-spark">⚡</span> Felo — مركز قرارك الواحد
          </h1>
          <p className="muted small">
            كل حاجة متحللة مع بعض في مكان واحد: السوق + الـ AI + المدارس + الأخبار + فلوسك.
          </p>
        </div>
        <span className={`sig-badge ${conn === 'open' ? 'sig-buy' : 'sig-hold'}`}>
          {conn === 'open' ? '● لايف' : '○ بيتحدث'}
        </span>
      </div>

      {ovQ.error && !ovQ.data && <ErrorBox error={ovQ.error} onRetry={ovQ.refresh} />}
      {ovQ.loading && !ovQ.data && <Loading text="Felo بيجمعلك تحليل السوق وفلوسك..." />}

      {/* 1. ONE Unified Action Hero */}
      <section className={`card felo-hero ${heroTone}`}>
        <div className="felo-hero-head">
          <span className="felo-step-pill">الخطوة 1 • اعمل إيه دلوقتي؟</span>
          <span className="sig-badge">{heroBadge}</span>
        </div>
        <h2 className="felo-hero-title">{heroTitle}</h2>
        <p className="felo-hero-desc">{heroDesc}</p>
        <div className="felo-hero-actions">
          {best && !btcShock && (
            <Link to={`/coin/${best.symbol}`} className="btn primary small">
              افتح تحليل {best.base}/USDT ←
            </Link>
          )}
          <Link to="/portfolio" className="btn ghost small">
            💼 افتح محفظتي ({positions.length})
          </Link>
        </div>
        <div className="small muted" style={{ marginTop: 8 }}>
          ملاحظة علمية: كل التوقعات إحصائية بحد أقصى 95% — لا يوجد ربح مضمون 100% في أسواق المال.
        </div>
      </section>

      {/* 2. Quick Market & AI Pulse Strip */}
      <section className="felo-pulse-grid">
        <div className="stat-card felo-mini-card">
          <div className="stat-label">حالة السوق (BTC)</div>
          <div className="felo-mini-val">{regime?.label_ar ?? 'جاري القراءة...'}</div>
          {typeof btcChange1h === 'number' && (
            <div className="small num">
              تغيّر ساعة: <Pct v={btcChange1h} />
            </div>
          )}
        </div>
        <div className="stat-card felo-mini-card">
          <div className="stat-label">مزاج الـ 520 عملة</div>
          <div className="felo-mini-val num">
            <span className="up">{breadth.buy} شراء</span> •{' '}
            <span className="muted">{breadth.wait} انتظار</span> •{' '}
            <span className="down">{breadth.sell} بيع</span>
          </div>
          <div className="small muted">مباشر من Binance</div>
        </div>
        <div className="stat-card felo-mini-card">
          <div className="stat-label">العقل الذكي (AI)</div>
          <div className="felo-mini-val">
            {aiQ.data?.model_version ? `إصدار v${aiQ.data.model_version}` : 'تدريب 24/7'}
          </div>
          <div className="small muted">
            {aiQ.data?.trained_at ? `آخر تحديث ${timeAgo(aiQ.data.trained_at)}` : 'يعمل تلقائياً'}
          </div>
        </div>
      </section>

      {/* 3. Your Money Snapshot (1-glance) */}
      <section className="card felo-money-card">
        <div className="felo-sec-head">
          <div>
            <div className="felo-step-pill">الخطوة 2 • وضع فلوسك الآن</div>
            <h3 className="felo-sec-title">ملخص محفظتك لايف</h3>
          </div>
          <Link to="/portfolio" className="btn ghost small">
            تعديل / إضافة عملة ←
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
        {pf.bestHold && pf.bestHold.pnlPct >= 2 && (
          <div className="felo-tip-bar">
            🛡️ عندك <b>{pf.bestHold.base}</b> كسبانة <b className="num">+{pf.bestHold.pnlPct.toFixed(1)}%</b> — افتح محفظتي لتأمين ربحك بالوقف المتحرك.
          </div>
        )}
      </section>

      {/* 4. Top 3 High-Liquidity Picks */}
      {topTargets.length > 0 && !btcShock && (
        <section className="card">
          <div className="felo-sec-head">
            <div>
              <div className="felo-step-pill">الخطوة 3 • أقوى 3 بدائل الآن</div>
              <h3 className="felo-sec-title">أعلى فرص شراء سيولة عالية</h3>
            </div>
            <Link to="/market" className="btn ghost small">
              كل الـ 520 عملة ←
            </Link>
          </div>
          <div className="felo-picks-grid">
            {topTargets.map((c, idx) => (
              <Link key={c.symbol} to={`/coin/${c.symbol}`} className="felo-pick-tile">
                <div className="felo-pick-top">
                  <span className="num felo-pick-name">
                    #{idx + 1} {c.base}/USDT
                  </span>
                  <span className="sig-badge sig-buy">{c.fc.optimalPct.toFixed(0)}%</span>
                </div>
                <div className="small muted num">
                  1س: <Pct v={c.fc.h1.pct} /> • 24س: <Pct v={c.fc.d1.pct} />
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* 5. Deep Coin Checker (OR v2 + 5 Schools + Order Book + Veto) */}
      <div className="felo-sec-label">الخطوة 4 • افحص أي عملة بنفسك (OR v2 + فيتو الأمان + دفتر الأوامر)</div>
      <ExclusiveAdvisorCard />

      {/* 6. Market Clock */}
      <MarketClockCard />

      {/* 7. Simple 1-tap Directory to Everything */}
      <section className="card">
        <div className="felo-sec-title" style={{ marginBottom: 10 }}>
          🧭 وصول سريع لكل أقسام المنصة
        </div>
        <div className="felo-shortcuts">
          <Link to="/market" className="felo-shortcut-card">
            <span className="felo-sc-icon">📊</span>
            <div>
              <b>السوق الكامل</b>
              <span className="small muted">كل الـ 520 عملة + الفلاتر والتوقعات</span>
            </div>
          </Link>
          <Link to="/portfolio" className="felo-shortcut-card">
            <span className="felo-sc-icon">💼</span>
            <div>
              <b>فلوسي ومحفظتي</b>
              <span className="small muted">أضف عملاتك وتوزيع المبالغ والوقف</span>
            </div>
          </Link>
          <Link to="/signals" className="felo-shortcut-card">
            <span className="felo-sc-icon">🔔</span>
            <div>
              <b>سجل الإشارات</b>
              <span className="small muted">تقييم الصفقات السابقة ونتائجها</span>
            </div>
          </Link>
          <Link to="/ai" className="felo-shortcut-card">
            <span className="felo-sc-icon">🧠</span>
            <div>
              <b>مختبر الـ AI</b>
              <span className="small muted">التدريب الذاتي 24/7 ودقة النماذج</span>
            </div>
          </Link>
        </div>
      </section>
    </div>
  );
}
