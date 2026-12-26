import { run, snapshot, live, buildAlert } from './alerts';
const watch = process.argv.includes('--watch');
do {
  const started = Date.now();
  try {
    if (process.argv.includes('--probe')) {
      const r = await snapshot(process.env.FELO_RESEARCH),
        f = await live(r);
      console.log(
        'Public feed only:',
        Object.keys(f.prices).length,
        'minute',
        Object.keys(f.scan?.stats || {}).length,
        '/',
        f.scan?.size,
        'screen',
        f.scan?.check.length,
        'age',
        Date.now() - f.scan!.anchor,
        buildAlert(f).body,
      );
      if (!f.ready) throw Error();
    } else console.log('Telegram:', await run());
  } catch {
    // Never log the original error, credentials, chat ID, balance or decision.
    console.error('Alert failed. Check private chat, bot permissions, credentials and network.');
    if (!watch) process.exitCode = 1;
  }
  if (watch) await new Promise((ok) => setTimeout(ok, Math.max(5000, started + 60000 - Date.now())));
} while (watch);
