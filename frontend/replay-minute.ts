// Reproduce the price/volume screen ONLY. No retrospective exposure to live books.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { momentum, ranking, decode } from './src/station/pulse';
const dir = process.argv[2];
const end = 1798243200000;
const symbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'ADAUSDT', 'DOGEUSDT', 'LTCUSDT'];
const data: Record<string, any[][]> = {},
  hash: Record<string, string> = {};
for (const name of symbols) {
  const raw = readFileSync(dir + '/' + name + '.json');
  data[name] = JSON.parse(raw.toString());
  if (data[name].length !== 10000 || data[name].some((x, i) => x[6] + 1 !== end - (9999 - i) * 60000))
    throw Error('gap ' + name);
  hash[name] = createHash('sha256').update(raw).digest('hex');
}
let any = 0,
  events = 0,
  green = 0,
  positive = 0,
  last = -100,
  cumulative = 0,
  net = 0;
const perDay: Record<string, number> = {};
for (let i = 60; i < 9983; i++) {
  const stats = {};
  for (const name of symbols) {
    const x = data[name];
    const rows = decode(x.slice(i - 60, i + 1), x[i][6] + 1);
    stats[name] = momentum(name, rows);
  }
  const w = ranking(stats)[0];
  if (!w) continue;
  any++;
  if (i - last < 16) continue;
  last = i;
  const x = data[w.symbol];
  // Full one-bar delay. Compare open to open exactly 15 minutes apart.
  const r = Number(x[i + 17][1]) / Number(x[i + 2][1]) - 1;
  const day = new Date(x[i][6]).toISOString().slice(0, 10);
  perDay[day] = (perDay[day] || 0) + 1;
  cumulative += r;
  net += r - 0.0035;
  events++;
  if (r > 0) green++;
  if (r > 0.0035) positive++;
}
console.log(
  JSON.stringify(
    {
      symbols,
      sha256: hash,
      end,
      bars: 10000,
      minuteMatches: any,
      nonOverlapping: events,
      delayedOneBar: true,
      minutes: 15,
      positiveBefore: green,
      cost: 0.0035,
      positiveAfter: positive,
      averageGross: events ? cumulative / events : null,
      averageNet: events ? net / events : null,
      eventsByDay: perDay,
    },
    null,
    2,
  ),
);
