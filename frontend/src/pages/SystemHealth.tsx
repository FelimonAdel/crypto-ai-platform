import { useCentralBrain } from '../core/centralBrain';
import { fmtUtcLocal } from '../core/decimal';

export function SystemHealth() {
  const b = useCentralBrain();
  const h = b.health;
  const c = b.consistency;
  const en = b.lang === 'en';
  const lastUpd = fmtUtcLocal(h.lastSuccessfulUpdateSec);

  const badge = (ok: boolean, label: string, warn = false) => (
    <span className={`sig-badge ${ok ? 'sig-buy' : warn ? 'sig-hold' : 'sig-sell'}`}>{label}</span>
  );

  const items = [
    { name: en ? 'Binance REST' : 'Binance REST API', status: badge(h.binanceRest === 'OK', h.binanceRest, h.binanceRest === 'UNKNOWN') },
    { name: en ? 'Binance WebSocket' : 'بث Binance WebSocket', status: badge(h.binanceWs === 'OPEN', h.binanceWs, h.binanceWs === 'CONNECTING') },
    { name: en ? 'Central Data Store' : 'مخزن البيانات المركزي', status: badge(h.centralData === 'OK', h.centralData, h.centralData === 'STALE') },
    { name: en ? 'Central Decision Engine' : 'محرك القرارات المركزي', status: badge(h.decisionEngine === 'OK', h.decisionEngine, h.decisionEngine === 'LOADING') },
    { name: en ? 'Independent Risk Engine' : 'محرك إدارة المخاطر', status: badge(h.riskEngine === 'ACTIVE', h.riskEngine, h.riskEngine === 'VETOING') },
    { name: en ? 'Portfolio Source' : 'حالة المحفظة', status: badge(true, en ? 'Manual / CSV (Local)' : 'يدوي / CSV (محلي)', h.portfolioEngine === 'EMPTY') },
    { name: en ? 'AI Models' : 'نماذج الذكاء الاصطناعي', status: badge(h.aiModels === 'READY', h.aiModels, h.aiModels === 'UNKNOWN') },
    { name: en ? 'News Feed' : 'مصادر الأخبار', status: badge(h.newsFeed === 'OK', h.newsFeed, h.newsFeed === 'UNKNOWN') },
    { name: en ? 'Telegram Alerts' : 'تنبيهات Telegram', status: badge(h.telegram === 'CONFIGURED', h.telegram === 'CONFIGURED' ? (en ? 'CONFIGURED' : 'مربوط (Secrets)') : (en ? 'NOT SET' : 'غير مضبوط'), h.telegram !== 'CONFIGURED') },
    { name: en ? 'Browser Storage' : 'التخزين المحلي', status: badge(h.storage === 'LOCAL_OK', h.storage) },
    { name: en ? '24/7 Cloud Monitor' : 'المراقبة عند إغلاق المتصفح', status: badge(false, en ? 'GH Actions ~30m only' : 'GitHub Actions كل ~30د فقط', true) },
    { name: en ? 'USDC Peg Check' : 'سعر USDC/USDT', status: badge(h.usdcPeg === null || (h.usdcPeg >= 0.995 && h.usdcPeg <= 1.005), h.usdcPeg ? h.usdcPeg.toFixed(4) : '—', h.usdcPeg === null) },
  ];

  return (
    <div className="page felo-page">
      <div className="page-head">
        <div>
          <h1>{en ? '🩺 System Health & Consistency Center' : '🩺 مركز صحة النظام ومنع التناقضات'}</h1>
          <p className="muted small">
            {en
              ? `Last cloud sync: ${lastUpd.local} (${lastUpd.utc}) • Snapshot: ${b.snapshotId}`
              : `آخر تحديث سحابي ناجح: ${lastUpd.local} (${lastUpd.utc}) • اللقطة: ${b.snapshotId}`}
          </p>
        </div>
        <button type="button" className="btn primary small" onClick={b.reevaluateNow}>
          {en ? 'Re-evaluate Now ↻' : 'إعادة تقييم مركزي ↻'}
        </button>
      </div>

      {/* Top KPI Contradiction Strip */}
      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">{en ? 'Checks Passed' : 'اختبارات الاتساق الناجحة'}</div>
          <div className={`stat-val num ${c.unresolved === 0 ? 'up' : 'down'}`}>{c.passed}/{c.totalChecks}</div>
          <div className="small muted">{en ? 'Goal: 0 unresolved' : 'الهدف: صفر تناقضات غير محلولة'}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">{en ? 'Contradictions (Det / Res / Unres)' : 'التناقضات (مكتشف / محلول / قائم)'}</div>
          <div className="stat-val num">{h.contradictionsDetected} / {h.contradictionsResolved} / <span className={h.contradictionsUnresolved > 0 ? 'down' : 'up'}>{h.contradictionsUnresolved}</span></div>
          <div className="small muted">{en ? 'Never hidden or zeroed' : 'لا يتم إخفاء العداد أو تصفيره'}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">{en ? 'Rejected by Risk/Gate' : 'مرفوضة من المخاطر/البوابات'}</div>
          <div className="stat-val num">{h.rejectedByRiskOrGate}</div>
          <div className="small muted">{en ? `Errors: ${h.errorCount}` : `أخطاء الشبكة: ${h.errorCount}`}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">{en ? 'Safe Mode' : 'حالة Safe Mode'}</div>
          <div className={`stat-val ${h.safeModeReason ? 'down' : 'up'}`}>{h.safeModeReason ? 'ON' : 'OFF'}</div>
          <div className="small muted">{h.safeModeReason ?? (en ? 'All critical invariants clear' : 'جميع القواعد الحرجة سليمة')}</div>
        </div>
      </div>

      {/* Subsystems Grid */}
      <section className="card">
        <h3 style={{ marginTop: 0 }}>{en ? 'Subsystem Status' : 'حالة جميع وحدات النظام'}</h3>
        <div className="felo-risk-grid">
          {items.map((it) => (
            <div key={it.name} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', borderRadius: 8, background: 'rgba(255,255,255,0.03)', gap: 8 }}>
              <span className="small">{it.name}</span>
              {it.status}
            </div>
          ))}
        </div>
        <div className="small muted" style={{ marginTop: 10, lineHeight: 1.6 }}>
          ⚠️ <b>{en ? 'Honest 24/7 Limit:' : 'شفافية المراقبة المستمرة:'}</b>{' '}
          {en
            ? 'GitHub Pages itself is static and does NOT monitor markets when closed. Only GitHub Actions runs every ~30 minutes on GitHub servers (not real-time second-by-second).'
            : 'صفحة GitHub Pages وحدها لا تراقب السوق عند قفل المتصفح. المتابعة في الخلفية تتم عبر GitHub Actions كل ~30 دقيقة فقط (وليست كل ثانية).'}
        </div>
      </section>

      {/* 20 Consistency Checks */}
      <section className="card">
        <h3 style={{ marginTop: 0 }}>{en ? 'Global Consistency Validator (20 Checks)' : 'نتائج فحص منع التناقضات الآلي (20 قاعدة)'}</h3>
        <div className="or-constraints">
          {c.checks.map((chk) => (
            <div key={chk.id} className={`or-constraint ${chk.ok ? 'pass' : 'fail'}`}>
              <span>{chk.ok ? '✓' : '✕'}</span>
              <div>
                <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>
                  {chk.label} {chk.critical ? '' : <span className="small muted">(معلومة)</span>}
                </div>
                <div className="muted small num">{chk.detail}</div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Append-only Audit Trail */}
      <section className="card">
        <h3 style={{ marginTop: 0 }}>{en ? 'Decision & Execution Audit Trail (SHA-256 local chain)' : 'سجل المراجعة والتغييرات (سلسلة SHA-256 محلية)'}</h3>
        <div className="small muted" style={{ marginBottom: 8 }}>
          {en
            ? 'Stored in localStorage — detects silent corruption but cannot prevent clearing browser data.'
            : 'محفوظ محلياً في المتصفح (localStorage) — يكشف التعديل العشوائي لكن لا يمنع مسح بيانات المتصفح بالكامل.'}
        </div>
        {!b.auditTrail.length ? (
          <div className="empty">{en ? 'No events logged yet.' : 'لسه مفيش تغييرات أو تنفيذات متسجلة.'}</div>
        ) : (
          <div style={{ display: 'grid', gap: 6 }}>
            {b.auditTrail.slice(0, 20).map((a) => (
              <div key={a.id} style={{ padding: '8px 10px', borderRadius: 8, background: 'rgba(255,255,255,0.03)', fontSize: '0.82rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <b>[{a.type}] {a.summary}</b>
                  <span className="small muted num">{fmtUtcLocal(a.timestamp).local}</span>
                </div>
                <div className="small muted num" style={{ wordBreak: 'break-all' }}>hash: {a.entryHash.slice(0, 20)}… ← {a.prevHash.slice(0, 12)}…</div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
