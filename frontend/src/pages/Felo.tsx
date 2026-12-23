import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Clock3, Focus, Wallet } from 'lucide-react';
import { ActionTag, CoinMark, Delta, PairName } from '../components/DeskUI';
import { Decision, Forecast } from '../components/Outlook';
import { Spark, SpotChart, useHistory } from '../components/SpotChart';
import { useCentralBrain } from '../core/centralBrain';
import { fmtNum, fmtPrice, fmtTime } from '../format';
import { MarketClockCard } from '../components/MarketClockCard';
import { FeloAssistant } from '../components/FeloAssistant';
import { ExecutionCard } from '../components/ExecutionCard';
import { MarketTable } from './Market';

function Focused({ symbol }: { symbol: string }) {
  const bars = useHistory(symbol);
  return (
    <div className="desk-grid">
      <SpotChart symbol={symbol} hourly={bars} />
      <Decision symbol={symbol} bars={bars.bars} />
      <MarketTable compact />
      <Forecast symbol={symbol} bars={bars.bars} />
    </div>
  );
}

export function Personal() {
  const b = useCentralBrain(),
    en = b.lang === 'en',
    total = b.portfolioSummary,
    d = b.primaryDecision;
  return (
    <section className="panel personal">
      <div className="desk-between">
        <h2>
          <Focus />
          {en ? 'Portfolio review' : 'قراري حسب محفظتي'}
        </h2>
        <Link to="/portfolio" className="desk-text-link">
          <Wallet size={16} />
          {en ? 'Manual portfolio' : 'المحفظة اليدوية'}
        </Link>
      </div>
      <div className="personal-grid">
        <div>
          {en ? 'Net value' : 'صافي القيمة'}
          <b dir="ltr">{fmtPrice(total.totalEquityUsd)} USDT</b>
        </div>
        <div>
          {en ? 'Available' : 'السيولة'}
          <b dir="ltr">{fmtNum(total.cashUsd)} USDT</b>
        </div>
        <div>
          {en ? 'Net P&L' : 'صافي الربح والخسارة'}
          <b dir="ltr">
            {fmtPrice(total.totalPnlUsd)} USDT <Delta value={total.totalPnlPct} />
          </b>
        </div>
        <div>
          {en ? 'Pairs checked in depth' : 'أزواج اتفحصت بالتفصيل'}
          <b dir="ltr">
            {b.scanStats.deepScanned} / {b.scanStats.scanTotal}
          </b>
        </div>
      </div>
      {d ? (
        <Link className="desk-between" to={'/coin/' + d.symbol}>
          <div className="desk-group">
            <CoinMark base={d.base} />
            <PairName base={d.base} />
            <ActionTag d={d} en={en} />
          </div>
          <span className="desk-text-link">
            {en ? 'View reasons' : 'راجع الأسباب'}
            {en ? <ArrowRight size={17} /> : <ArrowLeft size={17} />}
          </span>
        </Link>
      ) : (
        <span className="muted">
          {b.scanStats.activeScanning
            ? en
              ? 'Reviewing the market…'
              : 'جاري مراجعة السوق…'
            : en
              ? 'No verified decision yet.'
              : 'مفيش قرار متحقق منه حالياً.'}
        </span>
      )}
      {d && d.action !== 'SAFE MODE' && (
        <details className="desk-info">
          <summary>{en ? 'Review plan and log a trade' : 'تفاصيل القرار وتسجيل صفقة'}</summary>
          <ExecutionCard key={d.signalId} decision={d} />
        </details>
      )}
    </section>
  );
}

export function Felo() {
  const { prices, lang, generatedAt, coins } = useCentralBrain();
  const en = lang === 'en';
  const [params] = useSearchParams();
  const [clock, showClock] = useState(false);
  const wanted = params.get('pair');
  const symbol = coins.find((c) => c.symbol === wanted)?.symbol ?? 'BTCUSDT';
  return (
    <div className="desk-page">
      <div className="desk-between desk-title">
        <div className="desk-group">
          <h1>{en ? 'Market overview' : 'نظرة عامة'}</h1>
          <span className="spot-source" dir="ltr">
            <CoinMark base="BNB" size={16} /> Binance Spot
          </span>
        </div>
        <button className="desk-text-link muted" onClick={() => showClock((v) => !v)} aria-expanded={clock}>
          <Clock3 size={15} />
          {en ? 'Model updated' : 'آخر تحليل'} <bdi dir="ltr">{fmtTime(generatedAt)}</bdi>
        </button>
      </div>
      {clock && <MarketClockCard />}
      <div className="ticker-belt">
        {['BTC', 'ETH', 'SOL', 'BNB'].map((base) => {
          const pair = base + 'USDT',
            p = prices[pair];
          return (
            <Link
              key={pair}
              to={'/?pair=' + pair}
              replace
              className={'panel ticker-cell ' + (symbol === pair ? 'current' : '')}
            >
              <div className="desk-group">
                <CoinMark base={base} size={29} />
                <PairName base={base} />
              </div>
              <div className="ticker-data">
                <div>
                  <b dir="ltr">{fmtPrice(p?.lastPrice)}</b>
                  <Delta value={p?.change24h} />
                </div>
                <Spark symbol={pair} negative={(p?.change24h ?? 0) < 0} />
              </div>
            </Link>
          );
        })}
      </div>
      <Focused key={symbol} symbol={symbol} />
      <Personal />
      <FeloAssistant />
    </div>
  );
}
