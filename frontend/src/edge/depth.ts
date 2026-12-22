/**
 * Browser-side Binance Public Order Book Depth Shield.
 * Detects heavy sell walls / weak bid liquidity before confirming BUY signals.
 * Zero API keys required — uses CORS-enabled data-api.binance.vision with 20s cache.
 */
export interface OrderBookShield {
  available: boolean;
  imbalance: number; // bidVol / (bidVol + askVol) in [0, 1]
  bidUsd: number;
  askUsd: number;
  spreadPct: number;
  sellWall: boolean;
  labelAr: string;
}

const CACHE = new Map<string, { ts: number; data: OrderBookShield }>();
const TTL_MS = 20_000;

export async function fetchOrderBookShield(symbol: string): Promise<OrderBookShield> {
  const sym = symbol.toUpperCase();
  const hit = CACHE.get(sym);
  if (hit && Date.now() - hit.ts < TTL_MS) return hit.data;

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    const res = await fetch(`https://data-api.binance.vision/api/v3/depth?symbol=${sym}&limit=20`, {
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as { bids?: [string, string][]; asks?: [string, string][] };
    const bids = json.bids ?? [];
    const asks = json.asks ?? [];
    if (!bids.length || !asks.length) throw new Error('empty depth');

    let bidUsd = 0;
    let askUsd = 0;
    let maxAskUsd = 0;
    for (const [p, q] of bids) bidUsd += Number(p) * Number(q);
    for (const [p, q] of asks) {
      const usd = Number(p) * Number(q);
      askUsd += usd;
      if (usd > maxAskUsd) maxAskUsd = usd;
    }
    const bestBid = Number(bids[0][0]);
    const bestAsk = Number(asks[0][0]);
    const spreadPct = bestBid > 0 ? ((bestAsk - bestBid) / bestBid) * 100 : 0;
    const total = bidUsd + askUsd || 1;
    const imbalance = bidUsd / total;

    // Detect severe ask dominance or a single massive sell wall absorbing >45% of nearby bid liquidity
    const sellWall = imbalance < 0.34 || (bidUsd > 0 && maxAskUsd > bidUsd * 0.65 && imbalance < 0.44);
    const labelAr = sellWall
      ? 'جدار بيع ضخم / سيولة شراء ضعيفة'
      : imbalance >= 0.58
        ? 'دعم شرائي قوي في دفتر الأوامر'
        : 'توازن طبيعي في دفتر الأوامر';

    const data: OrderBookShield = {
      available: true,
      imbalance: Number(imbalance.toFixed(3)),
      bidUsd: Math.round(bidUsd),
      askUsd: Math.round(askUsd),
      spreadPct: Number(spreadPct.toFixed(3)),
      sellWall,
      labelAr,
    };
    CACHE.set(sym, { ts: Date.now(), data });
    return data;
  } catch {
    return {
      available: false,
      imbalance: 0.5,
      bidUsd: 0,
      askUsd: 0,
      spreadPct: 0,
      sellWall: false,
      labelAr: 'دفتر الأوامر غير متاح حالياً',
    };
  }
}
