import { useEffect, useMemo, useState } from 'react';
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

  // Candidate symbols to verify live via OR v2 (held coins + top high-liq BUY + top high-liq SELL)
  const candidateSymbols = useMemo(() => {
    const held = positions.map((p) => p.symbol);
    const all = [...coinMap.values()].filter((c) => !/B$/.test(c.base || '') && (c.quote_volume ?? 0) >= 2_000_000);
    const buyCands = all
      .filter((c) => c.fc.actionGroup === 'BUY')
      .sort((a, b) => b.fc.optimalPct - a.fc.optimalPct)
      .slice(0, 3)
      .map((c) => c.symbol);
    const sellCands = all
      .filter((c) => c.fc.actionGroup === 'SELL')
      .sort((a, b) => b.fc.optimalPct - a.fc.optimalPct)
      .slice(0, 2)
      .map((c) => c.symbol);
    return [...new Set([...held, ...buyCands, ...sellCands])].slice(0, 8);
  }, [coinMap, positions]);

  const candKey = candidateSymbols.join(',');
  const [decisionsMap, setDecisionsMap] = useState<Record<string, CoinDecision>>({});
  const [verifyingOr, setVerifyingOr] = useState(false);

  useEffect(() => {
    if (!candKey) return;
    let alive = true;
    const syms = candKey.split(',').filter(Boolean);
    setVerifyingOr(true);
    Promise.allSettled(syms.map((s) => api.decision(s))).then((results) => {
      if (!alive) return;
      const next: Record<string, CoinDecision> = {};
      results.forEach((res, i) => {
        if (res.status === 'fulfilled' && res.value?.or_solution) {
          next[syms[i]] = res.value;
        }
      });
      if (Object.keys(next).length) setDecisionsMap((prev) => ({ ...prev, ...next }));
      setVerifyingOr(false);
    });
    return () => {
      alive = false;
    };
  }, [candKey]);

  // ONE Source of Truth: confirmed OR v2 BUY & SELL lists
  const { confirmedBuys, confirmedSells } = useMemo(() => {
    const buys: CoinDecision[] = [];
    const sells: CoinDecision[] = [];
    for (const dec of Object.values(decisionsMap)) {
      const orSol = dec.or_solution;
      if (!orSol) continue;
      if (orSol.optimal_action === 'BUY') buys.push(dec);
      else if (orSol.optimal_action === 'SELL') sells.push(dec);
    }
    const byConv = (a: CoinDecision, b: CoinDecision) =>
      (b.or_solution?.conviction_pct ?? 0) - (a.or_solution?.conviction_pct ?? 0);
    buys.sort(byConv);
    sells.sort(byConv);
    return { confirmedBuys: buys.slice(0, 3), confirmedSells: sells.slice(0, 3) };
  }, [decisionsMap]);

  // Portfolio live P&L + weakest holding strictly using OR v2
  const pf = useMemo(() => {
    const FEE_RT = 0.002;
    let invested = 0;
    let curVal = 0;
    let weakest: { base: string; symbol: string; value: number; pnlPct: number; actionGroup: string; grade?: string } | null = null;
    let bestHold: { base: string; pnlPct: number } | null = null;

    for (const p of positions) {
      const c = coinMap.get(p.symbol);
      const dec = decisionsMap[p.symbol];
      const orSol = dec?.or_solution;
      const price = dec?.price ?? c?.price ?? p.entryPrice;
      const qty = p.entryPrice > 0 ? p.amountUsd / p.entryPrice : 0;
      const val = qty * price;
      const fee = p.amountUsd * FEE_RT;
      const pnlUsd = val - p.amountUsd - fee;
      const pnlPct = p.amountUsd > 0 ? (pnlUsd / p.amountUsd) * 100 : 0;
      const grp = orSol ? orSol.optimal_action : 'WAIT';

      invested += p.amountUsd;
      curVal += val - fee;

      if (grp === 'SELL' && (!weakest || weakest.actionGroup !== 'SELL' || pnlPct < weakest.pnlPct)) {
        weakest = { base: p.base, symbol: p.symbol, value: val, pnlPct, actionGroup: grp, grade: orSol?.grade };
      }
      if (!bestHold || pnlPct > bestHold.pnlPct) {
        bestHold = { base: p.base, pnlPct };
      }
    }

    const totalPnl = curVal - invested;
    const totalPnlPct = invested > 0 ? (totalPnl / invested) * 100 : 0;
    const cashUsd = Math.max(0, budget - invested);
    return { invested, curVal, totalPnl, totalPnlPct, cashUsd, weakest, bestHold };
  }, [positions, coinMap, budget, decisionsMap]);

  // Unified ONE Optimal Solution Hero (driven 100% by OR v2 + BTC Shock Guard)
  const bestDec = confirmedBuys[0] ?? null;
  const bestOr = bestDec?.or_solution ?? null;
  const bestRow = bestDec ? coinMap.get(bestDec.symbol) ?? null : null;
  const moveUsd = pf.weakest ? pf.weakest.value : pf.cashUsd > 0 ? pf.cashUsd : budget;

  let heroTone: 'adv-buy' | 'adv-sell' | 'adv-wait' = 'adv-wait';
  let heroBadge = verifyingOr && !bestDec ? 'جاري التحقق (OR v2)...' : 'انتظار آمن [C]';
  let heroTitle = 'مفيش عملة عدّت شروط OR v2 الصارمة — خليك في USDT';
  let heroDesc = 'بعد فحص الـ 5 موديلز AI + المدارس + الأخبار + المحللين + الحيتان + دفتر الأوامر، مفيش صفقة صافية بدون تناقض دلوقتي. حفظ فلوسك في USDT هو الحل الأمثل.';

  if (btcShock) {
    heroTone = 'adv-sell';
    heroBadge = '🚨 طوارئ BTC';
    heroTitle = 'السوق وحش دلوقتي — ارجع احفظ فلوسك في USDT';
    heroDesc = `البيتكوين هبط فجأة بنسبة ${btcChange1h !== null ? `${btcChange1h.toFixed(2)}%` : 'عالية'} خلال ساعة. أوقف أي شراء جديد فوراً وخليك حامي فلوسك في USDT لحد ما السوق يهدأ.`;
  } else if (pf.weakest && bestDec && bestOr) {
    heroTone = 'adv-buy';
    heroBadge = `تحويل ذكي [${bestOr.grade ?? 'B'}]`;
    heroTitle = `انقل من ${pf.weakest.base} إلى ${bestDec.base}/USDT دلوقتي`;
    heroDesc = `قرار OR v2 الموحّد: ${pf.weakest.base} ضعيفة، بينما ${bestDec.base}/USDT متفقة بنسبة ${Math.round(bestOr.conviction_pct ?? 0)}% (${bestOr.agree_count ?? '—'}/${bestOr.total_sources ?? 7} مصادر). المبلغ المقترح تحويله: ${fmtUsd(moveUsd)}.`;
  } else if (bestDec && bestOr) {
    heroTone = 'adv-buy';
    heroBadge = `أفضل شراء [${bestOr.grade ?? 'B'}]`;
    heroTitle = `ادخل في ${bestDec.base}/USDT — إجماع ${Math.round(bestOr.conviction_pct ?? 0)}%`;
    heroDesc = `قرار OR v2 الموحّد: ${bestOr.agree_count ?? '—'}/${bestOr.total_sources ?? 7} مصادر متفقة بدون فيتو أمان. ادخل بخطة محسوبة على كاش ${fmtUsd(moveUsd)}.`;
  } else if (pf.weakest && pf.weakest.actionGroup === 'SELL') {
    heroTone = 'adv-sell';
    heroBadge = `حماية [${pf.weakest.grade ?? 'B'}] 🔴`;
    heroTitle = `اخرج من ${pf.weakest.base} وحوّل لـ USDT`;
    heroDesc = `قرار OR v2 الموحّد: عملة ${pf.weakest.base} في اتجاه بيع ومفيش بديل مؤكد يعوّض المخاطرة — الكاش USDT هو الأمان.`;
  }
  const best = bestRow ? { ...bestRow, symbol: bestDec!.symbol, base: bestDec!.base } : (bestDec ? { symbol: bestDec.symbol, base: bestDec.base } : null);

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

      {/* Honest Statistical Safety Banner when live accuracy < 48% */}
      {typeof aiQ.data?.live?.combined_hit_rate === 'number' &&
        (aiQ.data?.live?.evaluated ?? 0) >= 50 &&
        aiQ.data.live.combined_hit_rate < 0.48 && (
          <div
            className="card"
            style={{
              border: '1px solid rgba(246, 70, 93, 0.55)',
              background: 'rgba(246, 70, 93, 0.12)',
              padding: '12px 14px',
              lineHeight: 1.6,
            }}
          >
            <div style={{ fontWeight: 900, color: '#f6465d', marginBottom: 4 }}>
              ⚠️ تنبيه صريح: وضع حماية رأس المال مفعّل تلقائياً
            </div>
            <div className="small">
              الدقة الحية المدمجة حالياً{' '}
              <b className="num">{(aiQ.data.live.combined_hit_rate * 100).toFixed(1)}%</b>{' '}
              (الـ AI: <b className="num">{((aiQ.data.live.ml_hit_rate ?? 0) * 100).toFixed(1)}%</b> • الفني:{' '}
              <b className="num">{((aiQ.data.live.tech_hit_rate ?? 0) * 100).toFixed(1)}%</b>).
              الأفضل حالياً <b>متدخلش صفقات حقيقية متكررة</b> لحد ما الدقة تعدّي 52% — تم رفع شروط الشراء تلقائياً لمنع الخسائر.
            </div>
          </div>
        )}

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

      {/* 4. Unified Confirmed OR v2 Picks (BUY & SELL — ZERO contradiction) */}
      <section className="card">
        <div className="felo-sec-head">
          <div>
            <div className="felo-step-pill">الخطوة 3 • الترشيحات النهائية الموحّدة (OR v2)</div>
            <h3 className="felo-sec-title">
              {verifyingOr && !confirmedBuys.length && !confirmedSells.length
                ? 'جاري فحص أقوى العملات لايف...'
                : 'قرارات الشراء والبيع المعتمدة فقط'}
            </h3>
          </div>
          <Link to="/market" className="btn ghost small">
            كل الـ 520 عملة ←
          </Link>
        </div>

        {!btcShock && (confirmedBuys.length > 0 || confirmedSells.length > 0) ? (
          <div className="felo-picks-grid">
            {confirmedBuys.map((dec) => {
              const orSol = dec.or_solution!;
              return (
                <Link key={dec.symbol} to={`/coin/${dec.symbol}`} className="felo-pick-tile">
                  <div className="felo-pick-top">
                    <span className="num felo-pick-name">{dec.base}/USDT</span>
                    <span className="sig-badge sig-buy">
                      اشتري [{orSol.grade ?? 'B'}] {Math.round(orSol.conviction_pct ?? 0)}%
                    </span>
                  </div>
                  <div className="small muted num">
                    إجماع {orSol.agree_count ?? '—'}/{orSol.total_sources ?? 7} مصادر
                    {dec.trade_plan?.stop_loss ? ` • وقف ${dec.trade_plan.stop_loss.toPrecision(4)}` : ''}
                  </div>
                </Link>
              );
            })}
            {confirmedSells.map((dec) => {
              const orSol = dec.or_solution!;
              return (
                <Link key={dec.symbol} to={`/coin/${dec.symbol}`} className="felo-pick-tile">
                  <div className="felo-pick-top">
                    <span className="num felo-pick-name">{dec.base}/USDT</span>
                    <span className="sig-badge sig-sell">
                      بيع [{orSol.grade ?? 'B'}] {Math.round(orSol.conviction_pct ?? 0)}%
                    </span>
                  </div>
                  <div className="small muted num">
                    إجماع {orSol.agree_count ?? '—'}/{orSol.total_sources ?? 7} مصادر
                  </div>
                </Link>
              );
            })}
          </div>
        ) : (
          <div className="small muted" style={{ padding: '6px 0', lineHeight: 1.6 }}>
            {btcShock
              ? '🚨 تم إيقاف ترشيحات الشراء مؤقتاً بسبب صدمة هبوط البيتكوين — احفظ فلوسك في USDT.'
              : verifyingOr
                ? 'بنفحص دلوقتي أقوى العملات عبر الـ 5 موديلز AI + المدارس + المحللين + الحيتان + دفتر الأوامر...'
                : 'مفيش أي عملة عدّت جميع قيود الأمان في OR v2 دلوقتي — ده معناه إن الانتظار في USDT هو القرار الأذكى حالياً.'}
          </div>
        )}
      </section>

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
