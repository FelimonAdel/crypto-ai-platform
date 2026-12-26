import assert from 'node:assert/strict';
import { calcSpotPnl, roundDec } from './src/core/decimal.ts';
import { validateGlobalConsistency } from './src/core/consistencyValidator.ts';
import { reconcileDecisionRegistry } from './src/core/decisionRegistry.ts';
import { answerFeloQuestion } from './src/core/feloAssistant.ts';
import type { PortfolioState, PriceEntry, UnifiedDecision } from './src/core/types.ts';

// 1. Exact Decimal Parity with Python (decimal_utils.py)
assert.equal(roundDec(1.005, 2), 1.01);
assert.equal(roundDec(0.1 + 0.2, 2), 0.3);
const pnl = calcSpotPnl(1000, 100, 110, 0.2, 0.1);
assert.deepEqual(pnl, {
  qty: 10,
  grossValueUsd: 1100,
  feeSlippageUsd: 3,
  netValueUsd: 1097, // Wait let's check our formula below
  netPnlUsd: 97,
  netPnlPct: 9.7,
});

const now = Math.floor(Date.now() / 1000);
const prices: Record<string, PriceEntry> = {
  BTCUSDT: {
    symbol: 'BTCUSDT', base: 'BTC', lastPrice: 100, bid: 99.95, ask: 100.05, spreadPct: 0.1,
    change24h: 1, quoteVolume: 50_000_000, high24h: 102, low24h: 98, exchangeTs: now, receivedTs: now,
    snapshotId: 'SNAP-1', source: 'BINANCE_WS', freshness: 'LIVE', seq: 1, status: 'OK',
  },
};
const pf: PortfolioState = {
  version: 2, budget: 1000, depositsUsd: 0, withdrawalsUsd: 0, positions: [], executions: [],
  watchedSymbols: [], dismissedSignalIds: [],
};
const buyDec: UnifiedDecision = {
  signalId: 'SIG-BTC-V1-001', decisionVersion: 1, supersedesSignalId: null,
  marketSnapshotId: 'SNAP-1', portfolioVersion: 2, strategyVersion: 'OR-v4.0', modelVersion: 5, riskConfigVersion: 1,
  symbol: 'BTCUSDT', base: 'BTC', positionId: null, action: 'BUY', actionAr: 'اشتري', actionEn: 'BUY',
  currentPrice: 100, entryLow: 99.7, entryHigh: 100.3, maxEntryPrice: 100.5, stopLoss: 97, tp1: 104, tp2: 107, tp3: 109,
  recommendedAmountUsd: 200, recommendedQty: 2, orderType: 'LIMIT', expectedHoldingPeriod: '6h-3d',
  potentialProfitUsd: 13.4, potentialLossUsd: -6.6, signalTimestamp: now, expirationTimestamp: now + 3600,
  status: 'ACTIVE', reasons: ['Strong consensus'], failureRisks: ['BTC shock'], riskApproved: true, riskVetoReason: null,
  orSolution: null, rawDecision: null,
};

// 2. Clean 20-check consistency pass
const clean = validateGlobalConsistency({
  prices, snapshotId: 'SNAP-1', portfolio: pf, cashUsd: 1000, investedUsd: 0,
  decisions: { BTCUSDT: buyDec }, primaryDecision: buyDec, riskConfigVersion: 1, maxAssetExposurePct: 25,
  modelDrift: false, wsConnected: true, lastSnapshotAgeSec: 60, nowSec: now,
});
assert.equal(clean.totalChecks, 20);
assert.equal(clean.unresolved, 0);
assert.equal(clean.safeModeTriggered, false);

// 3. Buy exceeding available cash -> SAFE MODE
const overCash = validateGlobalConsistency({
  prices, snapshotId: 'SNAP-1', portfolio: pf, cashUsd: 100, investedUsd: 0,
  decisions: { BTCUSDT: buyDec }, primaryDecision: buyDec, riskConfigVersion: 1, maxAssetExposurePct: 25,
  modelDrift: false, wsConnected: true, lastSnapshotAgeSec: 60, nowSec: now,
});
assert.equal(overCash.safeModeTriggered, true);

// 4. Risk veto bypassed -> SAFE MODE
const vetoBypass = validateGlobalConsistency({
  prices, snapshotId: 'SNAP-1', portfolio: pf, cashUsd: 1000, investedUsd: 0,
  decisions: { BTCUSDT: { ...buyDec, riskApproved: false } }, primaryDecision: buyDec, riskConfigVersion: 1, maxAssetExposurePct: 25,
  modelDrift: false, wsConnected: true, lastSnapshotAgeSec: 60, nowSec: now,
});
assert.equal(vetoBypass.safeModeTriggered, true);

// 5. Expired signal stays ACTIVE -> SAFE MODE
const expired = validateGlobalConsistency({
  prices, snapshotId: 'SNAP-1', portfolio: pf, cashUsd: 1000, investedUsd: 0,
  decisions: { BTCUSDT: { ...buyDec, expirationTimestamp: now - 10 } }, primaryDecision: buyDec, riskConfigVersion: 1, maxAssetExposurePct: 25,
  modelDrift: false, wsConnected: true, lastSnapshotAgeSec: 60, nowSec: now,
});
assert.equal(expired.safeModeTriggered, true);

// 6. Decision Registry superseding & expiration
const sellDec: UnifiedDecision = { ...buyDec, signalId: 'SIG-BTC-V2-002', decisionVersion: 2, action: 'WAIT', actionAr: 'انتظر', actionEn: 'WAIT' };
const rec = reconcileDecisionRegistry({ BTCUSDT: buyDec }, sellDec, now);
assert.equal(rec.superseded?.status, 'SUPERSEDED');
assert.equal(rec.map.BTCUSDT.supersedesSignalId, 'SIG-BTC-V1-001');

// 7. FELO AI assistant mirrors CentralBrain strictly
const ans = answerFeloQuestion('أعمل إيه دلوقتي؟', {
  lang: 'ar', prices, portfolio: pf, totalEquityUsd: 1000, cashUsd: 1000, investedUsd: 0, totalPnlUsd: 0, totalPnlPct: 0,
  primaryDecision: buyDec, decisions: { BTCUSDT: buyDec }, consistency: clean,
  health: {
    binanceRest: 'OK', binanceWs: 'OPEN', centralData: 'OK', decisionEngine: 'OK', riskEngine: 'ACTIVE',
    portfolioEngine: 'EMPTY', aiModels: 'READY', newsFeed: 'OK', telegram: 'CONFIGURED', storage: 'LOCAL_OK',
    monitoring24x7: 'GH_ACTIONS_30M_ONLY', lastSuccessfulUpdateSec: now, errorCount: 0,
    contradictionsDetected: 0, contradictionsResolved: 0, contradictionsUnresolved: 0,
    rejectedByRiskOrGate: 0, safeModeReason: null, usdcPeg: 1.0,
  },
  auditTrail: [], newsSummary: null, regimeLabel: 'سوق صاعد', fxEgp: 53.8,
});
assert.ok(ans.text.includes('SIG-BTC-V1-001'));
assert.ok(ans.text.includes('اشتري'));

console.log('FRONTEND SSOT CONSISTENCY, DECIMAL, REGISTRY & ASSISTANT TESTS: ALL PASSED!');

// Quote parsing and freshness. A delayed REST reply must not clobber a later WS tick.
import { readQuote, mergeQuotes, freshness } from './src/live/quotes.ts';
import { closedHours, historicalRange, projection } from './src/edge/scenarios.ts';
import type { CoinRow, Kline } from './src/types.ts';
const nowMs = now*1000;
const wire = { s:'BTCUSDT', c:'103', o:'100', h:'109', l:'99', q:'5000000', E:nowMs };
const tick=readQuote(wire,'BINANCE_WS',nowMs)!;
assert.ok(Math.abs(tick.change_24h!-3)<1e-8);
const slow=readQuote({symbol:wire.s,lastPrice:101,openPrice:100,lowPrice:97,highPrice:108,quoteVolume:4e6,closeTime:nowMs-500},'BINANCE_REST',nowMs)!;
assert.equal(mergeQuotes({BTCUSDT:tick},{BTCUSDT:slow}).BTCUSDT.price,103);
for (const invalid of [{c:'NaN'},{s:'BTC-USDC'},{l:110},{o:0},{E:nowMs-100000},{E:nowMs+31000}]) {
  assert.equal(readQuote({...wire,...invalid},'BINANCE_WS',nowMs),null);
}
assert.equal(freshness('BINANCE_WS',3),'LIVE');
assert.equal(freshness('BINANCE_REST',3),'FRESH');
assert.equal(freshness('BINANCE_WS',76),'STALE');
assert.equal(freshness('SNAPSHOT',1),'STALE');
const asset = { referencePrice:100,price:101,expected_returns:{'1':2},analyzed_at:now } as CoinRow;
assert.equal(projection(asset,1,now)?.price,102);
assert.equal(projection({...asset,price:108},1,now+600)?.price,102);
assert.equal(projection(asset,1,now+3600),null);
assert.equal(projection(asset,24,now),null);
const history=Array.from({length:110},(_,i)=>({time:now-(109-i)*3600,close:100+i})) as Kline[];
const complete=closedHours(history, now);
assert.equal(complete.length,109);
assert.equal(closedHours(history.filter((_,i)=>i!==99),now).length,9);
assert.equal(historicalRange(complete.slice(0,20),1),null);
const range=historicalRange(complete,24)!;
assert.equal(range.count,85);
assert.ok(range.low<range.middle && range.high>range.middle);
console.log('Binance quote, freshness, fixed forecast anchor and closed candle tests passed.');

// Local PC read-only bridge URL guard: strictly loopback HTTP only
import { normalizeLoopbackBridgeUrl } from './src/core/localBridge.ts';
assert.equal(normalizeLoopbackBridgeUrl('http://127.0.0.1:8000/'), 'http://127.0.0.1:8000');
assert.equal(normalizeLoopbackBridgeUrl('http://localhost:8000/api'), 'http://localhost:8000');
for (const bad of ['https://evil.com', 'http://192.168.1.5:8000', 'https://127.0.0.1:8000', 'http://user:pass@127.0.0.1:8000', 'javascript:alert(1)']) {
  assert.equal(normalizeLoopbackBridgeUrl(bad), null);
}
console.log('Local Binance bridge loopback URL guard tests passed.');

