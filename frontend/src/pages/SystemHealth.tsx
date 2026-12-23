import { useCentralBrain } from '../core/centralBrain';
import { fmtUtcLocal } from '../core/decimal';

export function SystemHealth() {
  const b = useCentralBrain();
  const h = b.health;
  const c = b.consistency;
  const en = b.lang === 'en';
  const lastUpd = fmtUtcLocal(h.lastSuccessfulUpdateSec);

  const badge = (ok: boolean, label: string, warn = false) => (
    <span className={`sig-badge ${ok ? 'sig-buy' : warn ? 'sig-hold' : 'sig-sell'}`} style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>
      {label}
    </span>
  );

  const items = [
    { name: en ? 'Binance REST' : 'Binance REST API', status: badge(h.binanceRest === 'OK', h.binanceRest, h.binanceRest === 'UNKNOWN') },
    { name: en ? 'Binance WebSocket' : 'بث Binance WebSocket', status: badge(h.binanceWs === 'OPEN', h.binanceWs, h.binanceWs === 'CONNECTING') },
    { name: en ? 'Central Data Store' : 'مخزن البيانات المركزي', status: badge(h.centralData === 'OK', h.centralData, h.centralData === 'STALE') },
    { name: en ? 'Central Decision Engine' : 'محرك القرارات المركزي', status: badge(h.decisionEngine === 'OK', h.decisionEngine, h.decisionEngine === 'LOADING') },
    { name: en ? 'Independent Risk Engine' : 'محرك إدارة المخاطر', status: badge(h.riskEngine === 'ACTIVE', h.riskEngine, h.riskEngine === 'VETOING') },
    {
      name: en ? 'Portfolio Source' : 'حالة المحفظة',
      status: badge(
        true,
        h.portfolioEngine === 'BINANCE_READ_ONLY_LOCAL'
          ? en
            ? 'Binance Local (Read-Only)'
            : 'Binance محلي (قراءة فقط)'
          : en
            ? 'Manual / CSV (Local)'
            : 'يدوي / CSV (محلي)',
        h.portfolioEngine === 'EMPTY',
      ),
    },
    { name: en ? 'AI Models' : 'نماذج الذكاء الاصطناعي', status: badge(h.aiModels === 'READY', h.aiModels, h.aiModels === 'UNKNOWN') },
    { name: en ? 'News Feed' : 'مصادر الأخبار', status: badge(h.newsFeed === 'OK', h.newsFeed, h.newsFeed === 'UNKNOWN') },
    { name: en ? 'Telegram Alerts' : 'تنبيهات Telegram', status: badge(h.telegram === 'CONFIGURED', h.telegram === 'CONFIGURED' ? (en ? 'CONFIGURED' : 'مربوط (Secrets)') : (en ? 'NOT SET' : 'غير مضبوط'), h.telegram !== 'CONFIGURED') },
    { name: en ? 'Browser Storage' : 'التخزين المحلي', status: badge(h.storage === 'LOCAL_OK', h.storage) },
    { name: en ? '24/7 Cloud Monitor' : 'المراقبة عند قفل المتصفح', status: badge(false, en ? 'GH Actions ~30m' : 'GH Actions كل ~30د', true) },
    { name: en ? 'USDC Peg Check' : 'سعر USDC/USDT', status: badge(h.usdcPeg === null || (h.usdcPeg >= 0.995 && h.usdcPeg <= 1.005), h.usdcPeg ? h.usdcPeg.toFixed(4) : '—', h.usdcPeg === null) },
  ];

  return (
    <div className="desk-page">
      <div className="desk-between desk-title" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h1>{en ? 'System Health & Consistency' : 'حالة النظام ومنع التناقضات'}</h1>
          <p className="muted" style={{ fontSize: 13 }}>
            {en ? 'Last cloud sync: ' : 'آخر تحديث سحابي: '}
            <bdi dir="ltr">{lastUpd.local}</bdi> · <bdi dir="ltr">{lastUpd.utc}</bdi> ·{' '}
            <bdi dir="ltr">{b.snapshotId}</bdi>
          </p>
        </div>
        <button type="button" className="desk-primary" onClick={b.reevaluateNow}>
          {en ? 'Re-evaluate Now ↻' : 'إعادة تقييم مركزي ↻'}
        </button>
      </div>

      {/* Responsive KPI strip matching new desk UI (zero clipping on 390px mobile) */}
      <section className="panel">
        <div className="personal-grid">
          <div>
            {en ? 'Consistency checks' : 'اختبارات الاتساق'}
            <b dir="ltr" className={c.unresolved === 0 ? 'up' : 'down'}>
              {c.passed}/{c.totalChecks}
            </b>
          </div>
          <div>
            {en ? 'Det / Res / Unres' : 'مكتشف / محلول / قائم'}
            <b dir="ltr">
              {h.contradictionsDetected} / {h.contradictionsResolved} /{' '}
              <span className={h.contradictionsUnresolved > 0 ? 'down' : 'up'}>{h.contradictionsUnresolved}</span>
            </b>
          </div>
          <div>
            {en ? 'Rejected by Risk/Gate' : 'مرفوضة من المخاطر'}
            <b dir="ltr">{h.rejectedByRiskOrGate}</b>
          </div>
          <div>
            {en ? 'Safe Mode' : 'وضع الأمان'}
            <b dir="ltr" className={h.safeModeReason ? 'down' : 'up'}>
              {h.safeModeReason ? 'ON' : 'OFF'}
            </b>
          </div>
        </div>
        {h.safeModeReason && (
          <p className="down" style={{ fontSize: 13, marginTop: 10 }}>
            {h.safeModeReason}
          </p>
        )}
      </section>

      {/* Subsystems Grid — auto-fit single column on narrow mobile (zero vertical text squeeze!) */}
      <section className="panel">
        <h2 style={{ marginBottom: 12 }}>{en ? 'Subsystem Status' : 'حالة جميع وحدات النظام'}</h2>
        <div className="health-grid">
          {items.map((it) => (
            <div key={it.name} className="health-row">
              <span className="health-name">{it.name}</span>
              {it.status}
            </div>
          ))}
        </div>
        <p className="muted" style={{ marginTop: 12, fontSize: 13, lineHeight: 1.65 }}>
          ⚠️ <b>{en ? 'Honest 24/7 Limit:' : 'شفافية المراقبة المستمرة:'}</b>{' '}
          {en
            ? 'GitHub Pages itself is static and does NOT monitor markets when closed. GitHub Actions runs every ~30 minutes (sending Telegram heartbeats every ~2h even on WAIT).'
            : 'صفحة GitHub Pages وحدها لا تراقب السوق عند قفل المتصفح. المتابعة في الخلفية تتم عبر GitHub Actions كل ~30 دقيقة (مع نبض Telegram كل ساعتين حتى في وضع الانتظار).'}
        </p>
      </section>

      {/* 20 Consistency Checks */}
      <section className="panel">
        <h2 style={{ marginBottom: 12 }}>{en ? 'Global Consistency Validator (20 Checks)' : 'نتائج فحص منع التناقضات الآلي (20 قاعدة)'}</h2>
        <div className="or-constraints">
          {c.checks.map((chk) => (
            <div key={chk.id} className={`or-constraint ${chk.ok ? 'pass' : 'fail'}`}>
              <span>{chk.ok ? '✓' : '✕'}</span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>
                  {chk.label} {chk.critical ? '' : <span className="small muted">{en ? '(info)' : '(معلومة)'}</span>}
                </div>
                <div className="muted small" dir="ltr" style={{ textAlign: en ? 'left' : 'right', wordBreak: 'break-word' }}>
                  {chk.detail}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Append-only Audit Trail */}
      <section className="panel">
        <h2 style={{ marginBottom: 8 }}>{en ? 'Decision & Execution Audit Trail (SHA-256 local)' : 'سجل المراجعة والتغييرات (SHA-256 محلي)'}</h2>
        <p className="muted small" style={{ marginBottom: 10 }}>
          {en
            ? 'Stored in localStorage — detects silent corruption but cannot prevent clearing browser data.'
            : 'محفوظ محلياً في المتصفح (localStorage) — يكشف التعديل العشوائي لكن لا يمنع مسح بيانات المتصفح بالكامل.'}
        </p>
        {!b.auditTrail.length ? (
          <div className="desk-empty">{en ? 'No events logged yet.' : 'لسه مفيش تغييرات أو تنفيذات متسجلة.'}</div>
        ) : (
          <div style={{ display: 'grid', gap: 8 }}>
            {b.auditTrail.slice(0, 20).map((a) => (
              <div key={a.id} style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.03)', fontSize: '0.82rem' }}>
                <div className="desk-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <b>[{a.type}] {a.summary}</b>
                  <bdi dir="ltr" className="small muted">{fmtUtcLocal(a.timestamp).local}</bdi>
                </div>
                <div className="small muted" dir="ltr" style={{ textAlign: 'left', wordBreak: 'break-all' }}>
                  hash: {a.entryHash.slice(0, 20)}… ← {a.prevHash.slice(0, 12)}…
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
