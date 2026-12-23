import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownRight, ArrowUpRight, Search, Star, X } from 'lucide-react';
import { useCentralBrain } from '../core/centralBrain';
import type { UnifiedDecision, PriceEntry } from '../core/types';
import { fmtPct, fmtPrice, isNum, pnlClass } from '../format';
import { usable } from '../live/quotes';

const names: Record<string, string> = {
  BTC: 'Bitcoin بيتكوين',
  ETH: 'Ethereum إيثريوم ايثريوم',
  BNB: 'Binance بينانس',
  SOL: 'Solana سولانا',
  XRP: 'Ripple ريبل',
  ADA: 'Cardano كاردانو',
  DOGE: 'Dogecoin دوج',
  TRX: 'Tron',
  SHIB: 'Shiba',
  LTC: 'Litecoin',
  LINK: 'Chainlink',
  BCH: 'Bitcoin Cash',
  AVAX: 'Avalanche',
  DOT: 'Polkadot',
  POL: 'Polygon',
  TON: 'Toncoin',
  ARB: 'Arbitrum',
  UNI: 'Uniswap',
  XLM: 'Stellar',
  WLD: 'Worldcoin',
  C: 'Chainbase',
  ATOM: 'Cosmos',
  APT: 'Aptos',
};
export function matches(base: string, search: string) {
  const q = search.toUpperCase().replace(/[\s/]/g, '');
  return (base + 'USDT').includes(q) || !!names[base]?.toUpperCase().replace(/\s/g, '').includes(q);
}
export function CoinMark({ base, size = 32 }: { base: string; size?: number }) {
  const palette: Record<string, string> = {
    BTC: '#ff9825',
    ETH: '#627eea',
    SOL: '#030307',
    BNB: '#f4b812',
    XRP: '#28303d',
    DOGE: '#c2a454',
    TRX: '#d63640',
    LINK: '#2859ee',
    ADA: '#2c53b8',
  };
  return (
    <svg className="coin-mark" width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <circle
        cx="20"
        cy="20"
        r="20"
        fill={palette[base] ?? `hsl(${(base.charCodeAt(0) * 73 + base.length * 87) % 360} 45% 44%)`}
      />
      {base === 'BTC' ? (
        <path
          fill="white"
          transform="rotate(14 20 20)"
          fillRule="evenodd"
          d="M15 7h2.7v4h3V7h2.7v4.2c7.4.3 8.3 7.7 3.4 8.8 6.2 1.4 4.7 9.5-3.4 9.5v4H21v-4h-3v4h-2.7v-4H10v-3h2.6V14H10v-3h5zm2.4 6.9v5h3.4c4.8 0 5-5 .2-5zm0 7.4v5.3h4.2c5.4 0 5.3-5.3.1-5.3z"
        />
      ) : base === 'ETH' ? (
        <g fill="#fff">
          <path d="M20 4L10 21l10 5Z" />
          <path opacity=".65" d="M20 4l10 17-10 5Z" />
          <path d="M10 23l10 6v7Z" />
          <path opacity=".6" d="M30 23l-10 6v7Z" />
          <path fill="#394fa1" opacity=".58" d="M10 21l10-5 10 5-10 5Z" />
        </g>
      ) : base === 'SOL' ? (
        <g>
          <path fill="#4aefbb" d="M12 9h21l-5 5H7Z" />
          <path fill="#5aadee" d="M7 17.5h21l5 5H12Z" />
          <path fill="#b970ff" d="M12 26h21l-5 5H7Z" />
        </g>
      ) : base === 'BNB' ? (
        <path
          fill="white"
          d="m20 5 9 9-3.5 3.5L20 12l-5.5 5.5L11 14Zm0 30-9-9 3.5-3.5L20 28l5.5-5.5L29 26Zm-15-15 4-4 4 4-4 4Zm22 0 4-4 4 4-4 4Zm-11 0 4-4 4 4-4 4Z"
        />
      ) : base === 'XRP' ? (
        <path d="M8 10l8 7q4 3.6 8 0l8-7M8 30l8-7q4-3.6 8 0l8 7" fill="none" stroke="white" strokeWidth="3.2" />
      ) : (
        <text x="20" y="26" textAnchor="middle" fill="white" fontWeight="750" fontSize="16">
          {base.slice(0, 2)}
        </text>
      )}
    </svg>
  );
}
export function PairName({ base }: { base: string }) {
  return (
    <b className="desk-pair" dir="ltr">
      {base}
      <span>/USDT</span>
    </b>
  );
}
export function Delta({ value, box = false }: { value?: number | null; box?: boolean }) {
  return (
    <bdi dir="ltr" className={'desk-delta ' + pnlClass(value) + (box ? ' boxed' : '')}>
      {box && !!value && (value > 0 ? <ArrowUpRight size={15} /> : <ArrowDownRight size={15} />)}
      {fmtPct(value)}
    </bdi>
  );
}

export function Fresh({ p, en }: { p?: PriceEntry; en: boolean }) {
  const ok = usable(p);
  return (
    <span className={'desk-fresh ' + (ok ? 'good' : 'late')}>
      <i />
      {!p
        ? en
          ? 'Connecting'
          : 'جاري الاتصال'
        : !ok
          ? en
            ? 'Last quote'
            : 'آخر سعر محفوظ'
          : p.freshness === 'LIVE'
            ? en
              ? 'Live'
              : 'مباشر'
            : en
              ? 'Periodic'
              : 'تحديث دوري'}
      {p && p.exchangeTs > 0 && <bdi dir="ltr">{new Date(p.exchangeTs * 1000).toLocaleTimeString('en-GB')}</bdi>}
    </span>
  );
}

export function ActionTag({ d, en }: { d?: UnifiedDecision | null; en: boolean }) {
  const labels = {
    BUY: 'شراء',
    SELL: 'بيع',
    'PARTIAL SELL': 'بيع جزئي',
    HOLD: 'احتفاظ',
    WAIT: 'انتظار',
    AVOID: 'تجنّب',
    'NO TRADE': 'بدون صفقة',
    'SAFE MODE': 'وضع الأمان',
  };
  if (!d) return <span className="muted">—</span>;
  return (
    <span
      className={
        'desk-action ' +
        (d.action === 'BUY' ? 'positive' : d.action.includes('SELL') || d.action === 'AVOID' ? 'negative' : '')
      }
    >
      {en ? d.action : labels[d.action]}
    </span>
  );
}
export function Favorite({ symbol }: { symbol: string }) {
  const { portfolio, toggleWatchSymbol, lang } = useCentralBrain();
  const on = portfolio.watchedSymbols.includes(symbol);
  return (
    <button
      className={'desk-icon fav ' + (on ? 'selected' : '')}
      aria-pressed={on}
      aria-label={(lang === 'ar' ? 'تبديل المتابعة ' : 'Toggle favorite ') + symbol}
      onClick={() => toggleWatchSymbol(symbol)}
    >
      <Star size={18} fill={on ? 'currentColor' : 'none'} />
    </button>
  );
}

export function SearchPairs({ close, detail = false }: { close: () => void; detail?: boolean }) {
  const { coins, lang } = useCentralBrain();
  const en = lang === 'en';
  const [query, set] = useState('');
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const list = coins.filter((c) => matches(c.base, query)).slice(0, 40);
  return (
    <dialog
      className="desk-dialog"
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div>
        <div className="desk-between">
          <h2>{en ? 'Select a pair' : 'اختار عملة'}</h2>
          <button className="desk-icon" onClick={close} aria-label="Close">
            <X />
          </button>
        </div>
        <label className="desk-input">
          <Search size={18} />
          <input
            autoFocus
            placeholder={en ? 'Name or symbol' : 'اسم العملة أو الرمز'}
            value={query}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        <div className="pair-options">
          {list.map((c) => (
            <Link
              className="desk-between"
              key={c.symbol}
              to={detail ? '/coin/' + c.symbol : '/?pair=' + c.symbol}
              onClick={close}
            >
              <div className="desk-group">
                <CoinMark base={c.base} />
                <PairName base={c.base} />
              </div>
              <div className="desk-group">
                <bdi>{fmtPrice(c.price)}</bdi>
                <Delta value={c.change_24h} />
              </div>
            </Link>
          ))}
          {!list.length && <p className="desk-empty">{en ? 'No matching spot pairs' : 'مفيش أزواج مطابقة'}</p>}
        </div>
      </div>
    </dialog>
  );
}
export function ForecastValue({ n }: { n: number | null }) {
  return isNum(n) ? <Delta value={n} /> : <span className="muted">—</span>;
}
