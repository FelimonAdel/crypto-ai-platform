import { riskValid, type Risk } from './engine';
import { validateWallet, type Wallet } from './ledger';
export type Profile = { captured: number; lastTrade: number; wallet: Wallet; risk: Risk };
// Only one manual ledger. No transaction history, watchlist, account key or bridge data.
export function profile(wallet: Wallet, risk: Risk, now: number): Profile {
  const b = validateWallet(wallet).books.USDT;
  if (
    !riskValid(risk) ||
    b.sync ||
    b.incomplete ||
    b.positions.some((x) => x.unknown) ||
    Object.entries(wallet.books).some(([k, x]) => k !== 'USDT' && (x.cash > 0 || x.positions.length)) ||
    !(b.cash > 0 || b.positions.length) ||
    b.positions.length > 7
  )
    throw Error('unsupported');
  const lastTrade = Math.max(
    0,
    ...b.log.filter((e) => e.kind === 'BUY' || e.kind === 'SELL').map((x) => x.time),
  );
  const { fee, slip, budget, limit, stop, drawdown } = risk;
  const { cash, peak, funded, realized } = b;
  const positions = b.positions.map(({ symbol, qty, cost, opened }) => ({ symbol, qty, cost, opened }));
  return {
    captured: Math.floor(now),
    lastTrade,
    risk: { fee, slip, budget, limit, stop, drawdown },
    wallet: {
      revision: wallet.revision,
      watch: [],
      books: { USDT: { cash, peak, funded, realized, positions, log: [] } },
    },
  };
}
export function parseProfile(raw: string, now: number): Profile {
  const { captured, lastTrade, wallet, risk } = JSON.parse(raw);
  if (
    !Number.isSafeInteger(captured) ||
    captured > now + 2 ||
    now - captured >= 86400 ||
    !Number.isFinite(lastTrade) ||
    lastTrade < 0 ||
    lastTrade > captured + 2 ||
    wallet.books.USDT.positions.some((x: { opened: number }) => x.opened > captured + 2)
  )
    throw Error('expired');
  return { ...profile(wallet, risk, captured), lastTrade };
}
