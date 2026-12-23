import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { CoinChart, type ChartHandle } from '../components/CoinChart';
import { ExpertPanel } from '../components/ExpertPanel';
import { ErrorBox, Loading } from '../components/ui';
import { fmtNum, fmtPct, fmtPrice, fmtRatio, fmtVolume, isNum, pnlClass, scoreColor, timeAgo } from '../format';
import { usePolling } from '../hooks/usePolling';
import { useLiveKline } from '../live/LiveContext';
import { INTERVALS, type Interval, type Kline } from '../types';

const INTERVAL_LABEL: Record<Interval, string> = { '15m': '15د', '1h': '1س', '4h': '4س', '1d': 'يوم' };
import { useCentralBrain } from '../core/centralBrain';
import { CoinMark, Delta, Favorite, Fresh, PairName, SearchPairs } from '../components/DeskUI';
import { Decision, Forecast } from '../components/Outlook';
import { useHistory } from '../components/SpotChart';
import { ExecutionCard } from '../components/ExecutionCard';
import { ChevronDown, ExternalLink, ListChecks } from 'lucide-react';
import { usable } from '../live/quotes';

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

export function CoinPage() {
  const { symbol: rawSymbol } = useParams();
  const symbol = (rawSymbol ?? '').toUpperCase();
  return /^[\p{L}\p{N}]+USDT$/u.test(symbol) ? <CoinDetail key={symbol} symbol={symbol}/> : <Link to="/market">العودة للسوق</Link>;
}

function CoinDetail({symbol}:{symbol:string}) {
  const b=useCentralBrain(), en=b.lang==='en', p=b.prices[symbol];
  const d=b.decisions[symbol], raw=d?.rawDecision, book=raw?.book;
  const hourly=useHistory(symbol);
  const [search,show]=useState(false);
  const [interval, setInterval_] = useState<Interval>(() => {
    const saved = localStorage.getItem('coin.interval') as Interval | null;
    return saved && INTERVALS.includes(saved) ? saved : '1h';
  });
  const [showEma, setShowEma] = useState(true);
  const [showBB, setShowBB] = useState(false);
  const [showForecast, setShowForecast] = useState(false);
  const [showLevels, setShowLevels] = useState(false);
  const [showMarkers, setShowMarkers] = useState(false);
  const chartRef = useRef<ChartHandle>(null);
  useEffect(() => { try { localStorage.setItem('coin.interval', interval); } catch { /* optional */ } }, [interval]);
  const klinesQ = usePolling(() => api.klines(symbol, interval, 500), 45_000, [symbol, interval]);
  const analysisQ = usePolling(() => api.analysis(symbol, interval), 60_000, [symbol, interval]);
  const a = analysisQ.data?.interval === interval ? analysisQ.data : null;

  const onKline = useCallback((k: Kline) => {
    chartRef.current?.updateBar(k);
  }, []);
  useLiveKline(symbol, interval, onKline);

  const price = p?.lastPrice;
  useEffect(()=>{
    const bars=klinesQ.data;
    const tail=bars?.[bars.length-1];
    if(!tail||!price||!usable(p)||tail.time+({'15m':900,'1h':3600,'4h':14400,'1d':86400})[interval]<=Date.now()/1000)return;
    chartRef.current?.updateBar({...tail,close:price,high:Math.max(price,tail.high),low:Math.min(price,tail.low)});
  },[p,price,interval,klinesQ.data]);
  const latest = a?.indicators?.latest ?? {};

  useEffect(() => {
    document.title = `${isNum(price) ? fmtPrice(price) + ' | ' : ''}${symbol} – كريبتو AI`;
    return () => {
      document.title = 'FELO Crypto | تحليلات Binance Spot';
    };
  }, [price, symbol]);

  const base = symbol.slice(0,-4);
  return (
    <div className="page coin-page">
      <div className="desk-between detail-head">
        <div className="desk-group">
          <button className="desk-pick" onClick={()=>show(true)}><CoinMark base={base} size={36}/><PairName base={base}/><ChevronDown size={16}/></button>
          <Favorite symbol={symbol}/>
        </div>
        <div className="desk-group"><strong dir="ltr">{fmtPrice(price)}</strong><Delta value={p?.change24h} box/></div>
        <Fresh p={p} en={en}/>
        <a className="btn ghost" href={`https://www.binance.com/en/trade/${encodeURIComponent(base)}_USDT?type=spot`} target="_blank" rel="noreferrer">Binance Spot <ExternalLink size={16}/></a>
      </div>
      {search&&<SearchPairs detail close={()=>show(false)}/>}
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
                  توقع النموذج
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
            {showForecast && (!a?.forecast || a.forecast.length<2 || !usable(p) || b.aiStatus?.metrics?.drift_alert) &&
              <p className="muted">مفيش توقع حديث للفاصل الحالي.</p>}
            <div className="chart-holder" dir="ltr">
              <CoinChart
                ref={chartRef}
                klines={klinesQ.data ?? []}
                analysis={a}
                showEma={showEma}
                showBB={showBB}
                showForecast={showForecast && usable(p) && !b.aiStatus?.metrics?.drift_alert}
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

          {d && <section className="panel breakdown">
            <h2><ListChecks/> {en?'Decision checks':'أسباب القرار وشروط الدخول'}</h2>
            <p>{d.riskVetoReason ?? (d.action==='PARTIAL SELL'||d.action==='AVOID'?d.reasons[0]:d.orSolution?.why)}</p>
            <div className="personal-grid">
              <div>جودة الإشارة<b>{fmtNum(d.orSolution?.signal_quality_score,0)} / 100</b></div>
              <div>جودة البيانات<b>{fmtNum(d.orSolution?.data_quality_score,0)} / 100</b></div>
              <div>المخاطر<b>{fmtNum(d.orSolution?.risk_score,0)} / 100</b></div>
              <div>الحجم اليومي<b>{fmtVolume(p?.quoteVolume)}</b></div>
            </div>
            {d.action==='BUY'&&<div className="personal-grid">
              <div>الحد الأقصى للدخول<b>{fmtPrice(d.maxEntryPrice)}</b></div>
              <div>الكمية المقترحة<b>{d.recommendedQty}</b></div>
              <div>صافي الهدف الثاني<b>{fmtNum(d.potentialProfitUsd)} USDT</b></div>
              <div>عند وقف الخسارة<b>{fmtNum(d.potentialLossUsd)} USDT</b></div>
            </div>}
            {d.orSolution?.constraints.map(c=><details key={c.id}><summary><span className={c.passed?'up':'down'}>{c.passed?'✓':'×'}</span> {c.label}</summary><p className="muted">{c.detail}</p></details>)}
          </section>}
          {d && d.action!=='SAFE MODE' && <ExecutionCard key={d.signalId} decision={d}/>}
          {raw&&<details className="panel desk-info">
            <summary>قراءات النماذج الفرعية ومراكز كبار المتداولين</summary>
            <p>كل قراءة بتوضح عامل من عوامل التحليل. القرار بعد فحص المخاطر ظاهر في ملخص القرار.</p>
            <ExpertPanel decision={raw}/>
          </details>}
          <div className="card">
            <h3>قراءة المؤشرات على الفاصل المختار</h3>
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
          <Decision symbol={symbol} bars={hourly.bars} hideLink/>
          <Forecast symbol={symbol} bars={hourly.bars}/>
          <div className="card side-card">
            <h3>عمق السوق · 20 مستوى</h3>
            {book?.available?<><div className="kv-grid">
              <KV k="طلبات الشراء" v={fmtVolume(book.bidUsd)} cls="up"/>
              <KV k="عروض البيع" v={fmtVolume(book.askUsd)} cls="down"/>
              <KV k="فرق السعر" v={fmtPct(book.spreadPct,3,false)}/>
              <KV k="حصة الطلب" v={fmtRatio(book.imbalance)}/>
            </div><div className="depth-bar" dir="ltr"><i style={{width:book.imbalance*100+'%'}}/></div>
            <p className="muted">{book.labelAr}</p></>:<p className="muted">دفتر الأوامر غير متاح حالياً.</p>}
          </div>
          {raw&&<div className="card side-card">
            <h3>اتجاه الفترات الزمنية</h3>
            {INTERVALS.map(iv=><div key={iv} className="desk-between frame-row">
              <bdi>{iv}</bdi><span>RSI {fmtNum(raw.timeframes[iv].rsi,1)}</span>
              <b>{raw.timeframes[iv].trend==='UP'?'صاعد':raw.timeframes[iv].trend==='DOWN'?'هابط':'عرضي'}</b>
            </div>)}
          </div>}

          <div className="card side-card">
            <h3>الذكاء الاصطناعي vs التحليل الفني</h3>
            <ScoreCompare label="نموذج ML" score={a?.ml_score} weight={a?.weights?.ml} />
            <ScoreCompare label="التحليل الفني" score={a?.technical_score} weight={a?.weights?.technical} />
            {a?.weights && (
              <div className="weights-bar" title="أوزان الدمج">
                <div className="w-ml" style={{ width: `${(a.weights.ml / ((a.weights.ml + a.weights.technical) || 1)) * 100}%` }}>
                  ML
                </div>
                <div className="w-tech">فني</div>
              </div>
            )}
          </div>

          <Link className="btn ghost" to="/backtest">نتائج الاختبارات التاريخية</Link>
        </aside>
      </div>
    </div>
  );
}
