import { useState } from 'react';
import { useCentralBrain } from '../core/centralBrain';
import { answerFeloQuestion } from '../core/feloAssistant';

interface Msg {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  refSignalId?: string | null;
}

const QUICK_AR = [
  'أعمل إيه بفلوسي دلوقتي؟',
  'أنا كسبان كام؟',
  'أبيع العملة اللي معايا؟',
  'ليه القرار اتغير؟',
  'إيه صحة النظام؟',
  'أعد التقييم الآن',
];

const QUICK_EN = [
  'What should I do now?',
  'What is my P&L and cash?',
  'Should I sell my holdings?',
  'Why did the decision change?',
  'Check system health',
  'Re-evaluate now',
];

export function FeloAssistant() {
  const b = useCentralBrain();
  const en = b.lang === 'en';
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [msgs, setMsgs] = useState<Msg[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: en
        ? 'I am FELO AI — connected directly to the Central Decision Engine, live prices, portfolio, and Risk Gate. Ask me anything (zero contradictory advice).'
        : 'أهلاً بيك في مساعد FELO AI — مربوط مباشرةً بالمحرك المركزي، والأسعار الحية، ومحفظتك، وبوابة المخاطر. اسألني أي سؤال بالعامية المصرية (ممنوع أصدر رأي مختلف عن الشاشة الرئيسية).',
    },
  ]);

  const ask = (q: string) => {
    const clean = q.trim();
    if (!clean) return;
    const reply = answerFeloQuestion(clean, {
      lang: b.lang,
      prices: b.prices,
      portfolio: b.portfolio,
      totalEquityUsd: b.portfolioSummary.totalEquityUsd,
      cashUsd: b.portfolioSummary.cashUsd,
      investedUsd: b.portfolioSummary.investedUsd,
      totalPnlUsd: b.portfolioSummary.totalPnlUsd,
      totalPnlPct: b.portfolioSummary.totalPnlPct,
      primaryDecision: b.primaryDecision,
      decisions: b.decisions,
      consistency: b.consistency,
      health: b.health,
      auditTrail: b.auditTrail,
      newsSummary: b.newsSummary,
      regimeLabel: b.aiStatus?.regime?.label_ar ?? null,
      fxEgp: b.macro?.fx_rates?.EGP ?? null,
    });
    if (reply.shouldReevaluate) b.reevaluateNow();
    setMsgs((prev) => [
      ...prev.slice(-14),
      { id: `u_${Date.now()}`, role: 'user', text: clean },
      { id: `a_${Date.now() + 1}`, role: 'assistant', text: reply.text, refSignalId: reply.refSignalId },
    ]);
    setInput('');
  };

  return (
    <section className="card">
      <div className="felo-sec-head" style={{ cursor: 'pointer' }} onClick={() => setOpen((v) => !v)}>
        <div>
          <div className="felo-step-pill">{en ? '🤖 Personal Assistant (SSOT)' : '🤖 مساعد FELO AI الشخصي'}</div>
          <h3 className="felo-sec-title" style={{ margin: '4px 0 0' }}>
            {en ? 'Ask about your money, coins, or decisions' : 'اسألني عن فلوسك أو أي عملة أو سبب القرار'}
          </h3>
        </div>
        <button type="button" className="btn ghost small">
          {open ? (en ? 'Hide ▲' : 'إخفاء ▲') : (en ? 'Open Chat ▼' : 'افتح المحادثة ▼')}
        </button>
      </div>

      {open && (
        <div style={{ marginTop: 10 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
            {(en ? QUICK_EN : QUICK_AR).map((q) => (
              <button key={q} type="button" className="btn ghost small" onClick={() => ask(q)}>
                {q}
              </button>
            ))}
          </div>

          <div
            style={{
              maxHeight: 280,
              overflowY: 'auto',
              display: 'grid',
              gap: 8,
              padding: 10,
              borderRadius: 10,
              background: 'rgba(11,14,17,0.65)',
              border: '1px solid rgba(255,255,255,0.08)',
              marginBottom: 10,
            }}
          >
            {msgs.map((m) => (
              <div
                key={m.id}
                style={{
                  justifySelf: m.role === 'user' ? 'start' : 'stretch',
                  background: m.role === 'user' ? 'rgba(240,185,11,0.16)' : 'rgba(255,255,255,0.05)',
                  borderRadius: 10,
                  padding: '8px 12px',
                  whiteSpace: 'pre-line',
                  fontSize: '0.88rem',
                  lineHeight: 1.55,
                }}
              >
                <b className="small muted">{m.role === 'user' ? (en ? 'You' : 'أنت') : 'FELO AI'}:</b>
                <div>{m.text}</div>
                {m.refSignalId && <div className="small muted num" style={{ marginTop: 4 }}>Ref: {m.refSignalId}</div>}
              </div>
            ))}
          </div>

          <form
            style={{ display: 'flex', gap: 8 }}
            onSubmit={(e) => {
              e.preventDefault();
              ask(input);
            }}
          >
            <input
              className="search"
              style={{ flex: 1 }}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={en ? 'Ask e.g. Should I sell BTC?' : 'اكتب سؤالك مثلاً: أشتري SOL ولا أستنى؟'}
            />
            <button type="submit" className="btn primary small">
              {en ? 'Send' : 'إرسال'}
            </button>
          </form>
          <div className="small muted" style={{ marginTop: 6 }}>
            {en
              ? 'Deterministic local engine bound to CentralBrain — never uses an unverified external LLM.'
              : 'ملاحظة: المساعد محلي ومرتبط مباشرةً بالمحرك المركزي (لا يستخدم LLM خارجي ولا يختلف عن القرار المعتمد).'}
          </div>
        </div>
      )}
    </section>
  );
}
