import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { CoinChart, type ChartHandle } from '../components/CoinChart';
import { ExpertPanel } from '../components/ExpertPanel';
import { ErrorBox, Loading, Pct, RatioBar, ScoreGauge, SignalBadge } from '../components/ui';
import { fmtNum, fmtPct, fmtPrice, fmtRatio, fmtVolume, isNum, pnlClass, scoreColor, signalLabel, timeAgo } from '../format';
import { usePolling } from '../hooks/usePolling';
import { useLiveKline, useTicker } from '../live/LiveContext';
import { INTERVALS, type Analysis, type Interval, type Kline } from '../types';

const INTERVAL_LABEL: Record<Interval, string> = { '15m': '15د', '1h': '1س', '4h': '4س', '1d': 'يوم' };
const HORIZONS = ['1', '3', '6', '12', '24'];

function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button className={`chip ${on ? 'active' : ''}`} onClick={onClick}>
      {children}
    </button>
  );
}

function KV({ k, v, cls }: { k: React.ReactNode; v: React.ReactNode; cls?: string }) {
  return (
    <div className="kv">
      <span className="kv-k">{k}</span>
      <span className={`kv-v num ${cls ?? ''}`}>{v}</span>
    </div>
  );
}

function ScoreCompare({ label, score, weight }: { label: string; score: number | null | undefined; weight?: number | null }) {
  const sc = isNum(score) ? Math.max(-100, Math.min(100, score)) : null;
  return (
    <div className="score-compare">
      <div className="sc-head">
        <span>{label}</span>
        <span className="num" style={{ color: scoreColor(sc) }}>
          {sc === null ? '—' : `${sc > 0 ? '+' : ''}${sc.toFixed(1)}`}
        </span>
      </div>
      <div className="score-track wide">
        <div className="score-center" />
        {sc !== null && (
          <div
            className="score-fill"
            style={{ width: `${Math.abs(sc) / 2}%`, left: sc >= 0 ? '50%' : `${50 - Math.abs(sc) / 2}%`, background: scoreColor(sc) }}
          />
        )}
      </div>
      {isNum(weight) && (
        <div className="muted small">
          الوزن: <span className="num">{(weight * 100).toFixed(0)}%</span>
        </div>
      )}
    </div>
  );
}

function SignalCard({ a, livePrice }: { a: Analysis | null; livePrice: number | null }) {
  if (!a || (!a.signal && !isNum(a.score))) {
    return (
      <div className="card side-card">
        <h3>الإشارة</h3>
        <Loading text="جاري التحليل..." />
      </div>
    );
  }
  return (
    <div className={`card side-card signal-card ${a.signal ? `glow-${a.signal.toLowerCase()}` : ''}`}>
      <div className="small muted" style={{ marginBottom: 8, textAlign: 'center' }}>
        رأي مدرسة الذكاء الاصطناعي والفني فقط — <b>القرار النهائي هو OR v2</b>
      </div>
      <div className="signal-top">
        <SignalBadge signal={a.signal} large />
        {isNum(a.model_version) && <span className="model-ver">نموذج v{a.model_version}</span>}
      </div>
      <div className="gauge-wrap">
        <ScoreGauge score={a.score} />
      </div>
      <div className="signal-stats">
        <div>
          <div className="muted small">الثقة</div>
          <RatioBar v={a.confidence} />
        </div>
        <div>
          <div className="muted small">احتمال الصعود</div>
          <RatioBar v={a.prob_up} color={isNum(a.prob_up) && a.prob_up < 0.5 ? 'var(--red)' : 'var(--green)'} />
        </div>
      </div>
      {isNum(livePrice) && isNum(a.price) && a.price !== 0 && (
        <div className="muted small">
          سعر التحليل <span className="num">{fmtPrice(a.price)}</span> • التغير من ساعتها{' '}
          <Pct v={((livePrice - a.price) / a.price) * 100} />
        </div>
      )}
    </div>
  );
}

export function CoinPage() {
  const { symbol: rawSymbol } = useParams();
  const symbol = (rawSymbol ?? '').toUpperCase();
  const [interval, setInterval_] = useState<Interval>(() => {
    const saved = localStorage.getItem('coin.interval') as Interval | null;
    return saved && INTERVALS.includes(saved) ? saved : '1h';
  });
  const [showEma, setShowEma] = useState(true);
  const [showBB, setShowBB] = useState(false);
  const [showForecast, setShowForecast] = useState(true);
  const [showLevels, setShowLevels] = useState(true);
  const [showMarkers, setShowMarkers] = useState(true);
  const chartRef = useRef<ChartHandle>(null);
  const ticker = useTicker(symbol);
  const [liveClose, setLiveClose] = useState<number | null>(null);

  useEffect(() => localStorage.setItem('coin.interval', interval), [interval]);
  useEffect(() => setLiveClose(null), [symbol, interval]);

  const klinesQ = usePolling(() => api.klines(symbol, interval, 500), 5 * 60_000, [symbol, interval]);
  const analysisQ = usePolling(() => api.analysis(symbol, interval), 60_000, [symbol, interval]);
  const decisionQ = usePolling(() => api.decision(symbol), 60_000, [symbol]);
  const a = analysisQ.data;

  const onKline = useCallback((k: Kline) => {
    chartRef.current?.updateBar(k);
    setLiveClose(k.close);
  }, []);
  useLiveKline(symbol, interval, onKline);

  const lastK = klinesQ.data?.length ? klinesQ.data[klinesQ.data.length - 1] : null;
  const price = ticker?.price ?? liveClose ?? lastK?.close ?? a?.price ?? null;
  const latest = a?.indicators?.latest ?? {};
  const tp = a?.trade_plan;
  const er = a?.expected_returns ?? {};

  useEffect(() => {
    document.title = `${isNum(price) ? fmtPrice(price) + ' | ' : ''}${symbol} – كريبتو AI`;
    return () => {
      document.title = 'منصة تحليل الكريبتو بالذكاء الاصطناعي';
    };
  }, [price, symbol]);

  const maxEr = Math.max(0.01, ...HORIZONS.map((h) => Math.abs(er[h] ?? 0)));
  const base = symbol.endsWith('USDT') ? symbol.slice(0, -4) : symbol;

  return (
    <div className="page coin-page">
      <div className="coin-head card">
        <div className="coin-title">
          <Link to="/" className="back">
            → السوق
          </Link>
          <span className="coin-avatar big">{base.slice(0, 1)}</span>
          <div>
            <h1 className="num">
              {base}
              <span className="muted">/USDT</span>
            </h1>
            <div className="muted small">
              {a?.signal ? <>الإشارة الحالية: {signalLabel(a.signal)}</> : 'جاري التحليل...'}
            </div>
          </div>
        </div>
        <div className="coin-price-block">
          <div className={`big-price num ${pnlClass(ticker?.change_24h)}`}>{fmtPrice(price)}</div>
          <Pct v={ticker?.change_24h ?? null} />
        </div>
        <div className="coin-mini-stats">
          <KV k="أعلى 24س" v={fmtPrice(ticker?.high_24h)} />
          <KV k="أقل 24س" v={fmtPrice(ticker?.low_24h)} />
          <KV k="الحجم 24س" v={fmtVolume(ticker?.quote_volume)} />
        </div>
      </div>

      <div className="coin-grid">
        <div className="coin-main">
          <div className="card chart-card">
            <div className="chart-toolbar">
              <div className="chips">
                {INTERVALS.map((iv) => (
                  <button key={iv} className={`chip ${iv === interval ? 'active' : ''}`} onClick={() => setInterval_(iv)}>
                    {INTERVAL_LABEL[iv]}
                  </button>
                ))}
              </div>
              <div className="chips">
                <Toggle on={showEma} onClick={() => setShowEma((v) => !v)}>
                  EMA
                </Toggle>
                <Toggle on={showBB} onClick={() => setShowBB((v) => !v)}>
                  بولينجر
                </Toggle>
                <Toggle on={showForecast} onClick={() => setShowForecast((v) => !v)}>
                  توقع AI
                </Toggle>
                <Toggle on={showLevels} onClick={() => setShowLevels((v) => !v)}>
                  دعم/مقاومة
                </Toggle>
                <Toggle on={showMarkers} onClick={() => setShowMarkers((v) => !v)}>
                  العلامات
                </Toggle>
              </div>
            </div>
            {klinesQ.error && !klinesQ.data && <ErrorBox error={klinesQ.error} onRetry={klinesQ.refresh} />}
            <div className="chart-holder">
              <CoinChart
                ref={chartRef}
                klines={klinesQ.data ?? []}
                analysis={a}
                showEma={showEma}
                showBB={showBB}
                showForecast={showForecast}
                showLevels={showLevels}
                showMarkers={showMarkers}
                viewKey={`${symbol}-${interval}-${klinesQ.data ? 'y' : 'n'}`}
              />
              {klinesQ.loading && !klinesQ.data && (
                <div className="chart-overlay">
                  <Loading text="بنحمّل الشارت..." />
                </div>
              )}
            </div>
          </div>

          <div className="card">
            <div className="sc-head" style={{ marginBottom: 10 }}>
              <h3 style={{ margin: 0 }}>تحليلات المتخصصين الخمسة ومراكز الحيتان</h3>
              {decisionQ.data && (
                <div className="vote-pills">
                  <span className="outcome-pill win num">{decisionQ.data.votes.buy} شراء</span>
                  <span className="pending-pill num">{decisionQ.data.votes.wait} انتظار</span>
                  <span className="outcome-pill loss num">{decisionQ.data.votes.sell} بيع</span>
                </div>
              )}
            </div>
            {decisionQ.data ? (
              <>
                <div className="verdict-advice" style={{ marginBottom: 12 }}>
                  <b>{decisionQ.data.headline}</b> — {decisionQ.data.advice}
                </div>
                <ExpertPanel decision={decisionQ.data} />
              </>
            ) : (
              <Loading text="بنجمع آراء المتخصصين الخمسة وبيانات الحيتان..." />
            )}
          </div>

          <div className="card">
            <h3>ليه الإشارة دي؟</h3>
            {a?.reasons?.length ? (
              <ul className="reasons">
                {a.reasons.map((r, i) => (
                  <li key={i} className={`reason reason-${r.impact}`}>
                    <span className="reason-dot">{r.impact === 'bullish' ? '▲' : r.impact === 'bearish' ? '▼' : '●'}</span>
                    {r.text}
                  </li>
                ))}
              </ul>
            ) : (
              <div className="muted small">{analysisQ.loading ? 'جاري التحليل...' : 'مفيش أسباب متاحة لسه'}</div>
            )}
          </div>

          <div className="two-col">
            <div className="card">
              <h3>النماذج المكتشفة</h3>
              {a?.patterns?.length ? (
                <ul className="patterns">
                  {[...a.patterns].reverse().slice(0, 12).map((p, i) => (
                    <li key={i}>
                      <span className={p.direction === 'bullish' ? 'up' : 'down'}>{p.direction === 'bullish' ? '▲' : '▼'}</span>
                      <span>{p.name}</span>
                      <span className="muted small num">{timeAgo(p.time)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="muted small">مفيش نماذج شموع ظاهرة دلوقتي</div>
              )}
            </div>
            <div className="card">
              <h3>المؤشرات</h3>
              <div className="kv-grid">
                <KV k="RSI" v={fmtNum(latest.rsi, 1)} cls={isNum(latest.rsi) ? (latest.rsi >= 70 ? 'down' : latest.rsi <= 30 ? 'up' : '') : ''} />
                <KV k="MACD" v={fmtNum(latest.macd, 6)} cls={pnlClass((latest.macd ?? 0) - (latest.macd_signal ?? 0))} />
                <KV k="MACD Signal" v={fmtNum(latest.macd_signal, 6)} />
                <KV k="ADX" v={fmtNum(latest.adx, 1)} />
                <KV k="ATR" v={fmtPrice(latest.atr)} />
                <KV k="ATR %" v={fmtPct(latest.atr_pct, 2, false)} />
                <KV k="Stoch K/D" v={`${fmtNum(latest.stoch_k, 0)} / ${fmtNum(latest.stoch_d, 0)}`} />
                <KV k="EMA20" v={fmtPrice(latest.ema20)} />
                <KV k="EMA50" v={fmtPrice(latest.ema50)} />
                <KV k="EMA200" v={fmtPrice(latest.ema200)} />
                <KV k="نسبة الحجم" v={isNum(latest.volume_ratio) ? `${latest.volume_ratio.toFixed(2)}x` : '—'} />
                <KV k="موقع البولينجر" v={fmtRatio(latest.bb_position)} />
              </div>
            </div>
          </div>
        </div>

        <aside className="coin-side">
          {analysisQ.error && !a && <ErrorBox error={analysisQ.error} onRetry={analysisQ.refresh} />}
          <SignalCard a={a} livePrice={price} />

          <div className="card side-card">
            <h3>الذكاء الاصطناعي vs التحليل الفني</h3>
            <ScoreCompare label="🧠 نموذج ML" score={a?.ml_score} weight={a?.weights?.ml} />
            <ScoreCompare label="📊 التحليل الفني" score={a?.technical_score} weight={a?.weights?.technical} />
            {a?.weights && (
              <div className="weights-bar" title="أوزان الدمج">
                <div className="w-ml" style={{ width: `${(a.weights.ml / ((a.weights.ml + a.weights.technical) || 1)) * 100}%` }}>
                  ML
                </div>
                <div className="w-tech">فني</div>
              </div>
            )}
          </div>

          <div className="card side-card">
            <h3>العائد المتوقع</h3>
            <div className="er-list">
              {HORIZONS.map((h) => {
                const v = er[h];
                return (
                  <div className="er-row" key={h}>
                    <span className="er-h">
                      بعد <span className="num">{h}</span> شمعة
                    </span>
                    <div className="er-track">
                      <div className="er-center" />
                      {isNum(v) && (
                        <div
                          className={`er-fill ${v >= 0 ? 'pos' : 'neg'}`}
                          style={{ width: `${(Math.abs(v) / maxEr) * 50}%`, left: v >= 0 ? '50%' : `${50 - (Math.abs(v) / maxEr) * 50}%` }}
                        />
                      )}
                    </div>
                    <Pct v={v ?? null} />
                  </div>
                );
              })}
            </div>
          </div>

          <div className="card side-card">
            <h3>خطة التداول</h3>
            {tp && (isNum(tp.entry) || isNum(tp.stop_loss)) ? (
              <div className="plan">
                <div className="plan-action">
                  الإجراء: <SignalBadge signal={tp.action ?? a?.signal} />
                </div>
                <KV k="الدخول" v={fmtPrice(tp.entry)} />
                <KV
                  k="وقف الخسارة"
                  v={
                    <>
                      {fmtPrice(tp.stop_loss)}{' '}
                      {isNum(tp.entry) && isNum(tp.stop_loss) && tp.entry !== 0 && (
                        <span className="small">({fmtPct(((tp.stop_loss - tp.entry) / tp.entry) * 100)})</span>
                      )}
                    </>
                  }
                  cls="down"
                />
                <KV
                  k="الهدف 1"
                  v={
                    <>
                      {fmtPrice(tp.take_profit_1)}{' '}
                      {isNum(tp.entry) && isNum(tp.take_profit_1) && tp.entry !== 0 && (
                        <span className="small">({fmtPct(((tp.take_profit_1 - tp.entry) / tp.entry) * 100)})</span>
                      )}
                    </>
                  }
                  cls="up"
                />
                <KV
                  k="الهدف 2"
                  v={
                    <>
                      {fmtPrice(tp.take_profit_2)}{' '}
                      {isNum(tp.entry) && isNum(tp.take_profit_2) && tp.entry !== 0 && (
                        <span className="small">({fmtPct(((tp.take_profit_2 - tp.entry) / tp.entry) * 100)})</span>
                      )}
                    </>
                  }
                  cls="up"
                />
                <KV k="العائد/المخاطرة" v={isNum(tp.risk_reward) ? `1 : ${tp.risk_reward.toFixed(2)}` : '—'} />
              </div>
            ) : (
              <div className="muted small">مفيش خطة تداول حالياً (الإشارة انتظار أو لسه بيتحلل)</div>
            )}
          </div>

          <div className="card side-card">
            <h3>اختبار رجعي (Backtest)</h3>
            {a?.backtest ? (
              <div className="kv-grid three">
                <div className="mini-stat">
                  <div className="muted small">الصفقات</div>
                  <div className="num big">{fmtNum(a.backtest.trades, 0)}</div>
                </div>
                <div className="mini-stat">
                  <div className="muted small">نسبة النجاح</div>
                  <div className={`num big ${isNum(a.backtest.win_rate) ? (a.backtest.win_rate >= 50 ? 'up' : 'down') : ''}`}>
                    {fmtPct(a.backtest.win_rate, 1, false)}
                  </div>
                </div>
                <div className="mini-stat">
                  <div className="muted small">العائد الكلي</div>
                  <div className="big">
                    <Pct v={a.backtest.total_return_pct} digits={1} />
                  </div>
                </div>
              </div>
            ) : (
              <div className="muted small">جاري التحليل...</div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
