import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { ErrorBox, Loading, Pct, SignalBadge } from '../components/ui';
import { computeCoinForecasts } from '../edge/forecasts';
import { fetchSnapshotExtra } from '../edge/snapshotExtra';
import { fmtPrice, isNum } from '../format';
import { usePolling } from '../hooks/usePolling';
import { usePortfolio } from '../hooks/usePortfolio';
import { useTickers } from '../live/LiveContext';
import type { CoinRow, OrSolution } from '../types';

const NAME_ALIASES: Record<string, string> = {
  CHAINBASE: 'C',
  BITCOIN: 'BTC',
  ETHEREUM: 'ETH',
  ETHER: 'ETH',
  SOLANA: 'SOL',
  RIPPLE: 'XRP',
  CARDANO: 'ADA',
  DOGECOIN: 'DOGE',
  POLKADOT: 'DOT',
  CHAINLINK: 'LINK',
  AVALANCHE: 'AVAX',
  TONCOIN: 'TON',
  POLYGON: 'POL',
  MATIC: 'POL',
  ARBITRUM: 'ARB',
  OPTIMISM: 'OP',
  SHIBA: 'SHIB',
  WORLDCOIN: 'WLD',
  APTOS: 'APT',
  CELESTIA: 'TIA',
  FETCH: 'FET',
  JUPITER: 'JUP',
  UNISWAP: 'UNI',
  LITECOIN: 'LTC',
  BINANCE: 'BNB',
  STELLAR: 'XLM',
  HEDERA: 'HBAR',
  TRON: 'TRX',
  PEPE: 'PEPE',
  FLOKI: 'FLOKI',
  BONK: 'BONK',
  SUI: 'SUI',
};

function fmtUsd(v: number | null | undefined, signed = false): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  const sign = signed ? (v > 0 ? '+' : v < 0 ? '-' : '') : v < 0 ? '-' : '';
  return `${sign}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

import { useCentralBrain } from '../core/centralBrain';

export function Portfolio() {
  const brain = useCentralBrain();
  const { budget, positions, setBudget, addPosition, removePosition, summary: brainSummary } = usePortfolio();
  const { data, error, loading, refresh } = usePolling(api.overview, 30_000);
  const aiStatus = brain.aiStatus;
  const extraQ = usePolling(fetchSnapshotExtra, 120_000);
  const tickers = useTickers();
  const btcShock = Boolean(aiStatus?.regime?.btc_shock) || (typeof aiStatus?.regime?.btc_change_1h_pct === 'number' && aiStatus.regime.btc_change_1h_pct <= -1.4);
  const btcChange1h = aiStatus?.regime?.btc_change_1h_pct ?? null;

  const [displayCur, setDisplayCur] = useState<'USDT' | 'USDC' | 'USD' | 'EUR' | 'EGP'>('USDT');
  const usdcRate = brain.usdcPeg && brain.usdcPeg > 0 ? Number((1 / brain.usdcPeg).toFixed(5)) : 1;
  const baseFx = brain.macro?.fx_rates ?? extraQ.data?.macro?.fx_rates ?? { USDT: 1, USD: 1 };
  const fxRates: Record<string, number> = { ...baseFx, USDC: usdcRate };
  const fxRate = fxRates[displayCur] ?? 1;
  const fmtDisp = (usd: number | null | undefined, signed = false) => {
    if (typeof usd !== 'number' || !Number.isFinite(usd)) return '—';
    const v = usd * fxRate;
    const sign = signed ? (v > 0 ? '+' : v < 0 ? '-' : '') : v < 0 ? '-' : '';
    const sym = displayCur === 'EUR' ? '€' : displayCur === 'EGP' ? 'EGP ' : '$';
    return `${sign}${sym}${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };
  void brainSummary;

  const [symQuery, setSymQuery] = useState('');
  const [selectedSym, setSelectedSym] = useState('BTCUSDT');
  const [amountInput, setAmountInput] = useState('250');
  const [entryInput, setEntryInput] = useState('');
  const [budgetDraft, setBudgetDraft] = useState(String(budget));
  const [msg, setMsg] = useState<string | null>(null);
  const [orMap, setOrMap] = useState<Record<string, OrSolution>>({});

  const handleCsvImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const lines = String(reader.result ?? '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      let imported = 0;
      for (const line of lines) {
        const parts = line.split(',').map((s) => s.trim());
        if (parts.length < 3 || parts[0].toLowerCase().includes('symbol')) continue;
        const symRaw = parts[0].toUpperCase();
        const fullSym = symRaw.endsWith('USDT') ? symRaw : `${symRaw}USDT`;
        const amt = Number(parts[1]);
        const ep = Number(parts[2]);
        if (Number.isFinite(amt) && amt > 0 && Number.isFinite(ep) && ep > 0) {
          addPosition({ symbol: fullSym, base: fullSym.replace(/USDT$/, ''), amountUsd: amt, entryPrice: ep });
          imported++;
        }
      }
      setMsg(imported > 0 ? `تم استيراد ${imported} عملة من CSV بنجاح ✓` : 'صيغة الملف المطلوبة: symbol,amount_usd,entry_price');
      window.setTimeout(() => setMsg(null), 4000);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  // Sync every held coin with the ONE true live OR v2 verdict (eliminates any mismatch with Felo / Market)
  const heldKey = useMemo(
    () => [...new Set(positions.map((p) => p.symbol))].sort().join(','),
    [positions],
  );
  useEffect(() => {
    if (!heldKey) return;
    let alive = true;
    const syms = heldKey.split(',').filter(Boolean).slice(0, 8);
    Promise.allSettled(syms.map((s) => api.decision(s))).then((results) => {
      if (!alive) return;
      const next: Record<string, OrSolution> = {};
      results.forEach((res, i) => {
        if (res.status === 'fulfilled' && res.value?.or_solution) {
          next[syms[i]] = res.value.or_solution;
        }
      });
      if (Object.keys(next).length) setOrMap((prev) => ({ ...prev, ...next }));
    });
    return () => {
      alive = false;
    };
  }, [heldKey]);

  // Merge live Binance WS tickers into coin list
  const coins = useMemo(() => {
    const base = data?.coins ?? [];
    return base.map((c) => {
      const t = tickers[c.symbol];
      if (!t) return c;
      return {
        ...c,
        price: isNum(t.price) ? t.price : c.price,
        change_24h: isNum(t.change_24h) ? t.change_24h : c.change_24h,
        quote_volume: isNum(t.quote_volume) ? t.quote_volume : c.quote_volume,
      };
    });
  }, [data, tickers]);

  const coinMap = useMemo(() => {
    const m = new Map<string, CoinRow & { fc: ReturnType<typeof computeCoinForecasts> }>();
    for (const c of coins) m.set(c.symbol, { ...c, fc: computeCoinForecasts(c) });
    return m;
  }, [coins]);

  // Quality high-liquidity BUY targets with >= 4% swing upside (otherwise stay in USDT cash)
  const topRotationTargets = useMemo(() => {
    const heldSet = new Set(positions.map((p) => p.symbol));
    const pool = [...coinMap.values()].filter((c) => {
      const atrTargetPct = typeof c.atr_pct === 'number' ? c.atr_pct * 350 : 0;
      const has4Pct = c.fc.d1.pct >= 4.0 || atrTargetPct >= 4.0;
      return (
        c.fc.actionGroup === 'BUY' &&
        !heldSet.has(c.symbol) &&
        c.fc.h1.pct > 0 &&
        c.fc.d1.pct > 0 &&
        has4Pct &&
        (c.quote_volume ?? 0) >= 5_000_000 &&
        !/B$/.test(c.base || '') // skip synthetic equity-like tickers ending in B
      );
    });
    return pool.sort((a, b) => b.fc.optimalPct - a.fc.optimalPct).slice(0, 3);
  }, [coinMap, positions]);

  const bestRotation = topRotationTargets[0] ?? null;

  type SplitRow = {
    key: string;
    symbol: string | null;
    base: string;
    isCash: boolean;
    pct: number;
    amountUsd: number;
    optimalPct: number | null;
    est24hUsd: number;
    slLossUsd: number;
    d1Pct: number;
    color: string;
  };

  const buildAllocationSplit = (totalUsd: number): SplitRow[] => {
    const amt = Math.max(0, totalUsd);
    const colors = ['#0ecb81', '#22d3ee', '#f0b90b'];
    if (topRotationTargets.length === 0) {
      return [
        {
          key: 'USDT',
          symbol: null,
          base: 'USDT',
          isCash: true,
          pct: 100,
          amountUsd: amt,
          optimalPct: null,
          est24hUsd: 0,
          slLossUsd: 0,
          d1Pct: 0,
          color: '#64748b',
        },
      ];
    }
    const cryptoShare = topRotationTargets.length >= 3 ? 80 : topRotationTargets.length === 2 ? 70 : 50;
    const cashPct = 100 - cryptoShare;
    const weightSum = topRotationTargets.reduce((s, c) => s + Math.max(10, c.fc.optimalPct), 0);

    let usedPct = 0;
    const rows: SplitRow[] = topRotationTargets.map((c, idx) => {
      const pct =
        idx === topRotationTargets.length - 1
          ? Math.max(0, cryptoShare - usedPct)
          : Math.round((Math.max(10, c.fc.optimalPct) / weightSum) * cryptoShare);
      usedPct += pct;
      const usd = (amt * pct) / 100;
      return {
        key: c.symbol,
        symbol: c.symbol,
        base: c.base,
        isCash: false,
        pct,
        amountUsd: usd,
        optimalPct: c.fc.optimalPct,
        est24hUsd: (usd * c.fc.d1.pct) / 100,
        slLossUsd: usd * 0.035,
        d1Pct: c.fc.d1.pct,
        color: colors[idx % colors.length],
      };
    });

    if (cashPct > 0) {
      rows.push({
        key: 'USDT',
        symbol: null,
        base: 'USDT (كاش أمان)',
        isCash: true,
        pct: cashPct,
        amountUsd: (amt * cashPct) / 100,
        optimalPct: null,
        est24hUsd: 0,
        slLossUsd: 0,
        d1Pct: 0,
        color: '#64748b',
      });
    }
    return rows;
  };

  const filteredChoices = useMemo(() => {
    const raw = symQuery.trim().toUpperCase();
    if (!raw) return coins.slice(0, 30);
    const alias = NAME_ALIASES[raw];
    const exact = alias ? coins.filter((c) => c.base === alias || c.symbol === `${alias}USDT`) : [];
    const partial = coins.filter(
      (c) =>
        (alias && (c.base === alias || c.symbol === `${alias}USDT`)) ||
        c.symbol.includes(raw) ||
        (c.base ?? '').toUpperCase().includes(raw),
    );
    return (exact.length ? exact : partial).slice(0, 20);
  }, [coins, symQuery]);

  // Aggregate live P&L across all positions
  const summary = useMemo(() => {
    let invested = 0;
    let currentValue = 0;
    let est1hUsd = 0;
    let est24hUsd = 0;
    let riskSlUsd = 0;
    const FEE_ROUND_TRIP = 0.002; // Binance Spot 0.1% buy + 0.1% sell
    const enriched = positions.map((p) => {
      const c = coinMap.get(p.symbol);
      const livePrice = c?.price ?? p.entryPrice;
      const qty = p.entryPrice > 0 ? p.amountUsd / p.entryPrice : 0;
      const value = qty * livePrice;
      const feeUsd = p.amountUsd * FEE_ROUND_TRIP;
      const pnlUsd = value - p.amountUsd - feeUsd;
      const pnlPct = p.amountUsd > 0 ? (pnlUsd / p.amountUsd) * 100 : 0;
      const fc = c?.fc;
      const est1h = fc ? (value * fc.h1.pct) / 100 : 0;
      const est24h = fc ? (value * fc.d1.pct) / 100 : 0;
      // Dynamic ATR-based stop loss (clamped between 1.8% and 7.5% based on coin volatility)
      const rawAtrPct = typeof c?.atr_pct === 'number' && c.atr_pct > 0 ? c.atr_pct * 100 : null;
      const slPct = rawAtrPct !== null ? Math.min(7.5, Math.max(1.8, Number((rawAtrPct * 2.2).toFixed(1)))) : 3.5;
      const slLoss = (value * slPct) / 100;

      invested += p.amountUsd;
      currentValue += value - feeUsd;
      est1hUsd += est1h;
      est24hUsd += est24h;
      riskSlUsd += slLoss;

      // ONE source of truth: prefer live OR v4 decision for this coin when loaded
      const liveOr = orMap[p.symbol];
      const group: 'BUY' | 'SELL' | 'WAIT' = liveOr
        ? liveOr.optimal_action === 'BUY'
          ? 'BUY'
          : liveOr.optimal_action === 'SELL'
            ? 'SELL'
            : 'WAIT'
        : (fc?.actionGroup ?? 'WAIT');
      const gTag = liveOr?.grade ? ` [${liveOr.grade}]` : '';
      let verdict: { action: 'EXIT' | 'HOLD' | 'STAY'; label: string; cls: string; advice: string };
      if (group === 'SELL') {
        const dest = bestRotation
          ? `قرار OR v4 المعتمد${gTag}: الأفضل تخرج وتحوّل لـ ${bestRotation.base}/USDT (توقع 24س ${bestRotation.fc.d1.pct >= 0 ? '+' : ''}${bestRotation.fc.d1.pct.toFixed(1)}%) أو تريح في USDT كاش.`
          : `قرار OR v4 المعتمد${gTag}: السوق ضعيف — الأفضل تخرج وتقعد في USDT (كاش) لحماية رأس مالك.`;
        verdict = { action: 'EXIT', label: `اخرج بسرعة${gTag} 🔴`, cls: 'sig-sell', advice: dest };
      } else if (group === 'BUY') {
        verdict = {
          action: 'STAY',
          label: `كمّل واحتفظ${gTag} 🟢`,
          cls: 'sig-buy',
          advice: liveOr
            ? `قرار OR v2 المعتمد${gTag}: إجماع ${liveOr.agree_count ?? '—'}/${liveOr.total_sources ?? 6} مصادر — خليك ماسكها مع وقف ديناميكي -${slPct}%.`
            : `العملة لسه في مسار إيجابي (${fc ? `${fc.optimalPct.toFixed(0)}%` : '—'}) — خليك ماسكها مع وقف ديناميكي -${slPct}%.`,
        };
      } else {
        verdict = {
          action: 'HOLD',
          label: `انتظر وراقب${gTag} 🟡`,
          cls: 'sig-hold',
          advice: liveOr
            ? `قرار OR v2 المعتمد${gTag}: ${liveOr.conflict_label} — استنى إشارة أوضح قبل ما تزود أو تخرج${pnlPct <= -slPct ? ' (العملة قربت من الوقف الديناميكي)' : ''}.`
            : `الزخم متوازن دلوقتي — استنى إشارة أوضح قبل ما تزود أو تخرج${pnlPct <= -slPct ? ' (العملة قربت من الوقف الديناميكي)' : ''}.`,
        };
      }

      return { ...p, c, livePrice, qty, value, feeUsd, pnlUsd, pnlPct, est1h, est24h, slPct, slLoss, verdict };
    });

    // SSOT: Always return exact CentralBrain Decimal portfolio totals (zero drift vs Felo/Assistant)
    return {
      invested: brainSummary.investedUsd,
      currentValue: brainSummary.currentCryptoValUsd,
      totalPnl: brainSummary.totalPnlUsd,
      totalPnlPct: brainSummary.totalPnlPct,
      cashUsd: brainSummary.cashUsd,
      est1hUsd,
      est24hUsd,
      riskSlUsd,
      enriched,
    };
  }, [positions, coinMap, budget, bestRotation, orMap, brainSummary]);

  const handleSaveBudget = () => {
    const val = Number(budgetDraft);
    if (!Number.isFinite(val) || val < 0) return;
    setBudget(val);
    setMsg(`تم حفظ ميزانيتك: ${fmtUsd(val)}`);
    window.setTimeout(() => setMsg(null), 2500);
  };

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(amountInput);
    if (!Number.isFinite(amt) || amt <= 0) {
      setMsg('اكتب مبلغ صحيح بالدولار أكبر من 0.');
      return;
    }
    const c = coinMap.get(selectedSym);
    const liveP = c?.price ?? 0;
    const parsedEntry = entryInput.trim() ? Number(entryInput) : liveP;
    if (!Number.isFinite(parsedEntry) || parsedEntry <= 0) {
      setMsg('استنى تحميل السعر الحي أو اكتب سعر الشراء يدوياً.');
      return;
    }
    addPosition({
      symbol: selectedSym,
      base: c?.base || selectedSym.replace(/USDT$/, ''),
      amountUsd: amt,
      entryPrice: parsedEntry,
    });
    setEntryInput('');
    setMsg(`تمت إضافة ${c?.base || selectedSym} بمبلغ ${fmtUsd(amt)} ✓`);
    window.setTimeout(() => setMsg(null), 3000);
  };

  const chosenCoin = coinMap.get(selectedSym);
  const rotationBudget = summary.cashUsd > 0 ? summary.cashUsd : budget;

  return (
    <div className="page pf-page">
      <div className="page-head">
        <div>
          <h1>محفظتي ومستشار التنقّل الذكي</h1>
          <p className="muted small">
            محفوظة على موبايلك فقط بخصوصية كاملة — بتحسبلك ربحك وخسارتك لايف من Binance وتقولك: تخرج ولا تستنى، وتروح لـ USDT ولا عملة تانية بتجري!
          </p>
        </div>
      </div>

      {error && !data && <ErrorBox error={error} onRetry={refresh} />}
      {loading && !data && <Loading text="بنحمّل الأسعار الحية من Binance..." />}

      {/* Budget input + Multi-currency display + CSV import */}
      <div className="card pf-budget-card">
        <div className="pf-budget-row">
          <div>
            <div className="small muted">إجمالي ميزانيتك ({displayCur})</div>
            <div className="pf-budget-val num">{fmtDisp(budget)}</div>
            {displayCur !== 'USDT' && fxRate === 1 && (
              <div className="small muted">جاري تحديث سعر الصرف الحي...</div>
            )}
          </div>
          <div className="pf-budget-edit" style={{ flexWrap: 'wrap' }}>
            <select
              className="search"
              value={displayCur}
              onChange={(e) => setDisplayCur(e.target.value as typeof displayCur)}
              aria-label="عملة العرض"
              style={{ maxWidth: 96 }}
            >
              <option value="USDT">USDT</option>
              <option value="USDC">USDC</option>
              <option value="USD">USD</option>
              <option value="EUR">EUR</option>
              <option value="EGP">EGP</option>
            </select>
            <input
              type="number"
              min="0"
              step="50"
              value={budgetDraft}
              onChange={(e) => setBudgetDraft(e.target.value)}
              className="search num"
              aria-label="الميزانية بالدولار"
            />
            <button type="button" className="btn primary small" onClick={handleSaveBudget}>
              حفظ
            </button>
            <label className="btn ghost small" style={{ cursor: 'pointer' }}>
              ⬆️ CSV
              <input type="file" accept=".csv,text/csv" hidden onChange={handleCsvImport} />
            </label>
          </div>
        </div>
        {displayCur !== 'USDT' && fxRate !== 1 && (
          <div className="small muted" style={{ marginTop: 6 }}>
            الربح/الخسارة الحالي: <b className={`num ${summary.totalPnl >= 0 ? 'up' : 'down'}`}>{fmtDisp(summary.totalPnl, true)}</b> •
            القيمة الحالية: <b className="num">{fmtDisp(summary.currentValue + summary.cashUsd)}</b> (سعر التحويل: {fxRate})
          </div>
        )}
      </div>

      {/* Optimal 2h Action & BTC Shock Guard Hero */}
      {(() => {
        const worstExit = summary.enriched
          .filter((p) => p.verdict.action === 'EXIT')
          .sort((a, b) => a.pnlPct - b.pnlPct)[0] ?? null;
        const weakHold = !worstExit
          ? summary.enriched
              .filter((p) => p.verdict.action === 'HOLD' && p.est1h < 0)
              .sort((a, b) => a.est1h - b.est1h)[0] ?? null
          : null;
        const srcPos = worstExit ?? weakHold;
        const target = bestRotation;
        const est2hPctRaw = target ? Math.max(-6, Math.min(6, target.fc.h1.pct * 1.45)) : 0;
        const est2hNetPct = target ? Math.max(-6, est2hPctRaw - 0.2) : 0;
        const baseUsd = srcPos ? srcPos.value : Math.max(0, summary.cashUsd > 0 ? summary.cashUsd : budget);
        const est2hNetUsd = (baseUsd * est2hNetPct) / 100;

        if (btcShock) {
          return (
            <section className="card pf-rotation adv-sell" style={{ marginBottom: 14 }}>
              <div className="pf-rot-eyebrow">🚨 حارس صدمات البيتكوين مفعّل</div>
              <h2 className="pf-rot-title">السوق وحش دلوقتي — ارجع احفظ فلوسك في USDT</h2>
              <p className="pf-pos-advice" style={{ margin: '6px 0 0' }}>
                البيتكوين هبط فجأة بنسبة{' '}
                <b className="num down">{btcChange1h !== null ? `${btcChange1h.toFixed(2)}%` : 'عالية'}</b> خلال ساعة واحدة.
                القرار الأمثل دلوقتي: أوقف أي شراء جديد، وخليك حامي سيولتك في <b>USDT</b> لحد ما السوق يهدأ.
              </p>
            </section>
          );
        }

        if (srcPos && target && est2hNetPct > 0.15) {
          return (
            <section className="card pf-rotation adv-buy" style={{ marginBottom: 14 }}>
              <div className="pf-rot-eyebrow">🎯 القرار الأمثل دلوقتي (تحليل AI + المدارس + الأخبار)</div>
              <h2 className="pf-rot-title">
                أنت داخل في {srcPos.base} — انقل لـ {target.base}/USDT دلوقتي
              </h2>
              <p className="pf-pos-advice" style={{ margin: '6px 0 0' }}>
                لو نقلت <b className="num">{fmtUsd(baseUsd)}</b> من <b>{srcPos.base}</b> إلى <b>{target.base}/USDT</b>،
                المتوقع الإحصائي خلال <b>ساعتين</b> حوالي{' '}
                <b className="num up">+{est2hNetPct.toFixed(2)}% ({fmtUsd(est2hNetUsd, true)})</b>{' '}
                بعد خصم عمولة Binance (0.2%).
              </p>
              <div className="small muted" style={{ marginTop: 6 }}>
                ملاحظة علمية: ده تقدير إحصائي مبني على الـ AI والزخم والأخبار — مش ربح مضمون 100%.
              </div>
            </section>
          );
        }

        if (target && est2hNetPct > 0.15) {
          return (
            <section className="card pf-rotation adv-buy" style={{ marginBottom: 14 }}>
              <div className="pf-rot-eyebrow">🎯 أقوى فرصة حالياً (خلال ساعتين)</div>
              <h2 className="pf-rot-title">
                {target.base}/USDT — الأعلى إجماعاً ({target.fc.optimalPct.toFixed(0)}%)
              </h2>
              <p className="pf-pos-advice" style={{ margin: '6px 0 0' }}>
                لو دخلت بكاشك المتاح <b className="num">{fmtUsd(baseUsd)}</b>، المتوقع خلال <b>ساعتين</b> حوالي{' '}
                <b className="num up">+{est2hNetPct.toFixed(2)}% ({fmtUsd(est2hNetUsd, true)})</b> بعد عمولة Binance (0.2%).
              </p>
              <div className="small muted" style={{ marginTop: 6 }}>
                ملاحظة علمية: تقدير إحصائي غير مضمون 100% — التزم بوقف الخسارة.
              </div>
            </section>
          );
        }

        return (
          <section className="card pf-rotation adv-wait" style={{ marginBottom: 14 }}>
            <div className="pf-rot-eyebrow">🎯 القرار الأمثل دلوقتي</div>
            <h2 className="pf-rot-title">مفيش فرصة سريعة مضمونة — خليك في USDT وانتظر</h2>
            <p className="pf-pos-advice" style={{ margin: '6px 0 0' }}>
              السوق حالياً متذبذب أو بدون زخم ساعتين واضح بعد خصم العمولة (0.2%). حفظ رأس المال في <b>USDT</b> هو الحل الأمثل دلوقتي.
            </p>
          </section>
        );
      })()}

      {/* Live P&L Summary Strip */}
      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">المستثمر الآن</div>
          <div className="stat-val num">{fmtUsd(summary.invested)}</div>
          <div className="small muted">كاش متاح: <b className="num">{fmtUsd(summary.cashUsd)}</b></div>
        </div>
        <div className="stat-card">
          <div className="stat-label">الربح / الخسارة الآن</div>
          <div className={`stat-val num ${summary.totalPnl >= 0 ? 'up' : 'down'}`}>
            {fmtUsd(summary.totalPnl, true)}
          </div>
          <div className="small">
            <Pct v={summary.totalPnlPct} />
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">متوقع خلال 24س</div>
          <div className={`stat-val num ${summary.est24hUsd >= 0 ? 'up' : 'down'}`}>
            {fmtUsd(summary.est24hUsd, true)}
          </div>
          <div className="small muted">خلال 1س: <b className="num">{fmtUsd(summary.est1hUsd, true)}</b></div>
        </div>
        <div className="stat-card">
          <div className="stat-label">أقصى خسارة بالوقف</div>
          <div className="stat-val num down">{fmtUsd(-summary.riskSlUsd, true)}</div>
          <div className="small muted">عند وقف -3.5%</div>
        </div>
      </div>

      {/* Smart Rotation Advisor — exact multi-destination dollar split */}
      <section className={`card pf-rotation ${topRotationTargets.length ? 'adv-buy' : 'adv-wait'}`}>
        <div className="pf-rot-eyebrow">🧭 خطة توزيع فلوسك الذكية الآن ({fmtUsd(rotationBudget)})</div>
        {topRotationTargets.length > 0 ? (
          (() => {
            const split = buildAllocationSplit(rotationBudget);
            const totalEst24 = split.reduce((s, r) => s + r.est24hUsd, 0);
            const totalSl = split.reduce((s, r) => s + r.slLossUsd, 0);
            return (
              <>
                <h2 className="pf-rot-title">
                  {topRotationTargets.length > 1
                    ? `وزّع مبلغك على ${topRotationTargets.length} عملات قوية + كاش أمان USDT`
                    : `ادخل جزئياً في ${topRotationTargets[0].base}/USDT وخلي الباقي USDT كاش`}
                </h2>
                <div className="weights-bar" style={{ height: 12, margin: '10px 0 8px' }}>
                  {split.map((r) => (
                    <div
                      key={r.key}
                      style={{ width: `${r.pct}%`, background: r.color, height: '100%' }}
                      title={`${r.base}: ${r.pct}%`}
                    />
                  ))}
                </div>
                <div className="pf-split-list">
                  {split.map((r) => (
                    <div key={r.key} className="pf-split-row">
                      <div className="pf-split-main">
                        <span className="pf-split-dot" style={{ background: r.color }} />
                        <div>
                          <div className="pf-split-name num">
                            {r.isCash ? r.base : `${r.base}/USDT`}
                            {r.optimalPct !== null && (
                              <span className="sig-badge sig-buy" style={{ fontSize: '0.7rem', padding: '2px 7px' }}>
                                شراء {r.optimalPct.toFixed(0)}%
                              </span>
                            )}
                          </div>
                          <div className="small muted num">
                            {r.isCash
                              ? 'حماية من الهبوط (خسارة 0%)'
                              : `متوقع 24س: ${fmtUsd(r.est24hUsd, true)} (${r.d1Pct >= 0 ? '+' : ''}${r.d1Pct.toFixed(1)}%) • وقف: ${fmtUsd(-r.slLossUsd, true)}`}
                          </div>
                        </div>
                      </div>
                      <div className="pf-split-amt">
                        <b className="num">{fmtUsd(r.amountUsd)}</b>
                        <span className="small muted num">{r.pct}%</span>
                      </div>
                      {!r.isCash && r.symbol && (
                        <div className="pf-split-btns">
                          <Link to={`/coin/${r.symbol}`} className="btn ghost small">
                            الجراف ←
                          </Link>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
                <div className="pf-split-summary small">
                  <span>
                    إجمالي المتوقع (24س):{' '}
                    <b className={`num ${totalEst24 >= 0 ? 'up' : 'down'}`}>{fmtUsd(totalEst24, true)}</b>
                  </span>
                  <span>
                    أقصى مخاطرة لو كلهم ضربوا الوقف:{' '}
                    <b className="num down">{fmtUsd(-totalSl, true)}</b>
                  </span>
                </div>
              </>
            );
          })()
        ) : (
          <>
            <h2 className="pf-rot-title">القرار الأذكى الآن: حوّل <span className="num">100% ({fmtUsd(rotationBudget)})</span> إلى <span className="num">USDT</span> (كاش)</h2>
            <p className="muted small" style={{ margin: '6px 0 0' }}>
              مفيش عملة عالية السيولة حالياً بتحقق توافق شراء قوي عبر المدارس والـ AI؛ الاحتفاظ بفلوسك كـ USDT بيحميك من الهبوط (خسارة 0%).
            </p>
          </>
        )}
      </section>

      {/* Add Position Form */}
      <section className="card">
        <h3 style={{ marginBottom: 10 }}>➕ ضيف عملة انت حاطت فيها فلوسك</h3>
        <form onSubmit={handleAdd} className="pf-form">
          <div className="pf-form-grid">
            <label>
              <span className="small muted">ابحث عن العملة (بالرمز أو الاسم)</span>
              <input
                className="search"
                placeholder="BTC / SOL / Chainbase / C..."
                value={symQuery}
                onChange={(e) => {
                  const val = e.target.value;
                  setSymQuery(val);
                  const raw = val.trim().toUpperCase();
                  if (raw) {
                    const alias = NAME_ALIASES[raw];
                    const hit = coins.find(
                      (c) =>
                        (alias && (c.base === alias || c.symbol === `${alias}USDT`)) ||
                        c.base === raw ||
                        c.symbol === raw ||
                        c.symbol.includes(raw),
                    );
                    if (hit) setSelectedSym(hit.symbol);
                  }
                }}
              />
            </label>
            <label>
              <span className="small muted">العملة المختارة</span>
              <select
                className="search"
                style={{ color: 'var(--text)', background: 'var(--bg-input)' }}
                value={selectedSym}
                onChange={(e) => setSelectedSym(e.target.value)}
              >
                {!filteredChoices.some((c) => c.symbol === selectedSym) && (
                  <option value={selectedSym}>
                    {selectedSym.replace(/USDT$/, '')}/USDT
                  </option>
                )}
                {filteredChoices.map((c) => (
                  <option key={c.symbol} value={c.symbol}>
                    {c.base}/USDT — {fmtPrice(c.price)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="small muted">حطّيت كام دولار ($)</span>
              <input
                type="number"
                min="1"
                step="any"
                className="search num"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                required
              />
            </label>
            <label>
              <span className="small muted">سعر الشراء (اختياري)</span>
              <input
                type="number"
                min="0"
                step="any"
                className="search num"
                placeholder={chosenCoin?.price ? `الحي: ${fmtPrice(chosenCoin.price)}` : 'السعر الحي'}
                value={entryInput}
                onChange={(e) => setEntryInput(e.target.value)}
              />
            </label>
          </div>
          <div className="chips" style={{ marginTop: 10 }}>
            {filteredChoices.length === 0 ? (
              <span className="small muted">
                مفيش عملة مطابقة لـ «{symQuery}» — جرّب رمز Binance زي <b className="num">C</b> (Chainbase) أو <b className="num">BTC</b> أو <b className="num">SOL</b>.
              </span>
            ) : (
              filteredChoices.slice(0, 8).map((c) => (
                <button
                  key={c.symbol}
                  type="button"
                  className={`chip ${selectedSym === c.symbol ? 'active' : ''}`}
                  onClick={() => {
                    setSelectedSym(c.symbol);
                    setEntryInput('');
                  }}
                >
                  <b className="num">{c.base}</b>{' '}
                  <span className="num muted small">{fmtPrice(c.price)}</span>
                </button>
              ))
            )}
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 10, flexWrap: 'wrap' }}>
            <button type="submit" className="btn primary small">
              + إضافة لمحفظتي
            </button>
            {msg && <span className="small up">{msg}</span>}
          </div>
        </form>
      </section>

      {/* Positions List */}
      <section className="pf-list">
        <h3>📋 عملاتك الحالية ({summary.enriched.length})</h3>
        {summary.enriched.length === 0 ? (
          <div className="card empty">
            لسه ما ضفتش عملات — ضيف أي عملة حاطت فيها فلوسك فوق، وهقولك لايف تخرج بسرعة ولا تستنى، وتكسب/تخسر كام!
          </div>
        ) : (
          <div className="pf-cards">
            {summary.enriched.map((p) => (
              <div key={p.id} className="card pf-pos-card">
                <div className="pf-pos-head">
                  <div>
                    <div className="pf-pos-sym num">
                      {p.base}/USDT{' '}
                      {p.c?.signal && <SignalBadge signal={p.c.signal} />}
                    </div>
                    <div className="small muted num">
                      دخول {fmtPrice(p.entryPrice)} → الحي {fmtPrice(p.livePrice)} • الكمية{' '}
                      {p.qty.toFixed(p.qty >= 1 ? 3 : 5)}
                    </div>
                  </div>
                  <span className={`sig-badge ${p.verdict.cls}`} style={{ fontSize: '0.88rem', padding: '6px 12px' }}>
                    {p.verdict.label}
                  </span>
                </div>

                <div className="pf-pos-stats">
                  <div>
                    <span className="small muted">حطّيت / القيمة الآن</span>
                    <b className="num">
                      {fmtUsd(p.amountUsd)} → {fmtUsd(p.value)}
                    </b>
                  </div>
                  <div>
                    <span className="small muted">ربحك/خسارتك الآن</span>
                    <b className={`num ${p.pnlUsd >= 0 ? 'up' : 'down'}`}>
                      {fmtUsd(p.pnlUsd, true)} ({p.pnlPct >= 0 ? '+' : ''}
                      {p.pnlPct.toFixed(2)}%)
                    </b>
                  </div>
                  <div>
                    <span className="small muted">متوقع 1س / 24س</span>
                    <b className="num small">
                      <span className={p.est1h >= 0 ? 'up' : 'down'}>{fmtUsd(p.est1h, true)}</span>
                      {' / '}
                      <span className={p.est24h >= 0 ? 'up' : 'down'}>{fmtUsd(p.est24h, true)}</span>
                    </b>
                  </div>
                  <div>
                    <span className="small muted">الوقف الديناميكي (-{p.slPct}%)</span>
                    <b className="num down">{fmtUsd(-p.slLoss, true)}</b>
                  </div>
                </div>

                {p.pnlPct >= 5 ? (
                  <div
                    className="small"
                    style={{
                      marginBottom: 8,
                      padding: '6px 10px',
                      borderRadius: 8,
                      background: 'rgba(240, 185, 11, 0.14)',
                      color: '#f0b90b',
                      border: '1px solid rgba(240, 185, 11, 0.35)',
                    }}
                  >
                    🚀 أرباح قوية (+{p.pnlPct.toFixed(1)}%) — فعّل <b>Trailing Stop</b> عند <b>-2.5%</b> من أعلى سعر لحماية مكسبك.
                  </div>
                ) : p.pnlPct >= 2 ? (
                  <div
                    className="small"
                    style={{
                      marginBottom: 8,
                      padding: '6px 10px',
                      borderRadius: 8,
                      background: 'rgba(14, 203, 129, 0.12)',
                      color: '#0ecb81',
                      border: '1px solid rgba(14, 203, 129, 0.32)',
                    }}
                  >
                    🛡️ أمّن ربحك: ارفع وقف الخسارة لسعر دخولك (<b className="num">{fmtPrice(p.entryPrice)}</b>) — الصفقة بقت بدون مخاطرة.
                  </div>
                ) : null}

                {p.verdict.action === 'EXIT' ? (
                  <div className="pf-exit-box">
                    <div className="pf-exit-title">
                      لو خرجت من <b className="num">{fmtUsd(p.value)}</b> دلوقتي — وزّعهم كالآتي:
                    </div>
                    <div className="pf-exit-rows">
                      {buildAllocationSplit(p.value).map((r) => (
                        <div key={r.key} className="pf-exit-row">
                          <span className="num">
                            <span className="pf-split-dot" style={{ background: r.color, marginInlineEnd: 6 }} />
                            {r.isCash ? 'USDT (كاش أمان)' : `${r.base}/USDT`}
                          </span>
                          <span className="num">
                            <b>{fmtUsd(r.amountUsd)}</b>{' '}
                            <span className="muted small">({r.pct}%)</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="pf-pos-advice">{p.verdict.advice}</p>
                )}

                <div className="pf-pos-actions">
                  <Link to={`/coin/${p.symbol}`} className="btn ghost small">
                    افتح الجراف ←
                  </Link>
                  <button
                    type="button"
                    className="btn ghost small down"
                    onClick={() => removePosition(p.id)}
                  >
                    حذف
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
