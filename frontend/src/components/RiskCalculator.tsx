import { useState } from 'react';
import { fmtPrice, isNum } from '../format';

interface Props {
  entry?: number | null;
  stopLoss?: number | null;
  tp1?: number | null;
  tp2?: number | null;
  symbol?: string | null;
}

export function RiskCalculator({ entry, stopLoss, tp1, tp2, symbol }: Props) {
  const [open, setOpen] = useState(false);
  const [capital, setCapital] = useState('1000');
  const [riskPct, setRiskPct] = useState('2');

  if (!isNum(entry) || !isNum(stopLoss) || entry <= 0 || stopLoss <= 0 || stopLoss === entry) {
    return null;
  }

  const cap = Math.max(0, Number(capital) || 0);
  const rp = Math.max(0.1, Math.min(100, Number(riskPct) || 0));
  const riskUsd = (cap * rp) / 100;
  const distPct = Math.abs(entry - stopLoss) / entry;
  const positionUsd = distPct > 0 ? Math.min(cap, riskUsd / distPct) : 0;
  const qty = positionUsd / entry;
  const actualLoss = positionUsd * distPct;
  const gainTp1 = isNum(tp1) ? qty * Math.abs(tp1 - entry) : null;
  const gainTp2 = isNum(tp2) ? qty * Math.abs(tp2 - entry) : null;
  const rr1 = actualLoss > 0 && gainTp1 !== null ? gainTp1 / actualLoss : null;

  return (
    <div className="risk-calc">
      <button
        type="button"
        className="btn ghost small risk-calc-toggle"
        onClick={() => setOpen((v) => !v)}
      >
        🧮 {open ? 'إخفاء حاسبة المخاطرة وحجم الصفقة' : 'حاسبة المخاطرة وحجم الصفقة'}
      </button>

      {open && (
        <div className="risk-calc-body">
          <div className="risk-inputs">
            <label>
              <span className="small muted">رأس مالك (USDT)</span>
              <input
                type="number"
                min="10"
                step="50"
                value={capital}
                onChange={(e) => setCapital(e.target.value)}
                className="search num"
              />
            </label>
            <label>
              <span className="small muted">نسبة المخاطرة (%)</span>
              <input
                type="number"
                min="0.1"
                max="20"
                step="0.5"
                value={riskPct}
                onChange={(e) => setRiskPct(e.target.value)}
                className="search num"
              />
            </label>
          </div>

          <div className="risk-results">
            <div>
              <span className="small muted">حجم الدخول المقترح</span>
              <b className="num">${positionUsd.toFixed(2)}</b>
              <span className="small muted num">
                ({qty.toFixed(qty >= 1 ? 3 : 5)} {symbol ?? ''})
              </span>
            </div>
            <div>
              <span className="small muted">أقصى خسارة عند SL</span>
              <b className="num down">-${actualLoss.toFixed(2)}</b>
              <span className="small muted num">({fmtPrice(stopLoss)})</span>
            </div>
            {gainTp1 !== null && (
              <div>
                <span className="small muted">الربح عند الهدف الأول</span>
                <b className="num up">+${gainTp1.toFixed(2)}</b>
                {rr1 !== null && <span className="small muted num">R/R 1:{rr1.toFixed(1)}</span>}
              </div>
            )}
            {gainTp2 !== null && (
              <div>
                <span className="small muted">الربح عند الهدف الثاني</span>
                <b className="num up">+${gainTp2.toFixed(2)}</b>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
