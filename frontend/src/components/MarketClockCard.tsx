import { useEffect, useState } from 'react';

function fmtDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (d > 0) return `${d}ي ${pad(h)}:${pad(m)}:${pad(r)}`;
  return `${pad(h)}:${pad(m)}:${pad(r)}`;
}

interface NyParts {
  weekday: string; // Mon..Sun
  hour: number;
  minute: number;
  second: number;
}

function getNyParts(date: Date): NyParts {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  return {
    weekday: map.weekday || 'Mon',
    hour: Number(map.hour === '24' ? '0' : map.hour || 0),
    minute: Number(map.minute || 0),
    second: Number(map.second || 0),
  };
}

const WEEK_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function computeUsMarketStatus(now: Date): { open: boolean; label: string; countdownSec: number } {
  const ny = getNyParts(now);
  const dow = WEEK_INDEX[ny.weekday] ?? 1;
  const secOfDay = ny.hour * 3600 + ny.minute * 60 + ny.second;
  const OPEN_SEC = 9 * 3600 + 30 * 60; // 09:30 ET
  const CLOSE_SEC = 16 * 3600; // 16:00 ET

  const isWeekday = dow >= 1 && dow <= 5;
  if (isWeekday && secOfDay >= OPEN_SEC && secOfDay < CLOSE_SEC) {
    return {
      open: true,
      label: 'هيقفل في خلال',
      countdownSec: CLOSE_SEC - secOfDay,
    };
  }

  // Closed: compute exact seconds until next weekday 09:30 ET
  let daysUntil = 0;
  if (isWeekday && secOfDay < OPEN_SEC) {
    daysUntil = 0;
  } else if (dow === 5) {
    daysUntil = 3; // Fri after close -> Mon
  } else if (dow === 6) {
    daysUntil = 2; // Sat -> Mon
  } else if (dow === 0) {
    daysUntil = 1; // Sun -> Mon
  } else {
    daysUntil = 1; // Mon-Thu after close -> tomorrow
  }
  const secUntil = daysUntil * 86400 + (OPEN_SEC - secOfDay);
  return {
    open: false,
    label: 'هيفتح في خلال',
    countdownSec: Math.max(0, secUntil),
  };
}

function computeBinanceDailyClose(now: Date): number {
  const utcSec =
    now.getUTCHours() * 3600 + now.getUTCMinutes() * 60 + now.getUTCSeconds();
  return 86400 - utcSec;
}

export function MarketClockCard() {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const us = computeUsMarketStatus(now);
  const dailyCloseSec = computeBinanceDailyClose(now);

  return (
    <div className="card mkt-clock-card">
      <div className="mkt-clock-row">
        <div className="mkt-clock-item">
          <div className="mkt-clock-head">
            <span className="live-dot on" />
            <b>سوق الكريبتو (Binance): مفتوح 24/7</b>
          </div>
          <div className="small muted">
            لا يُغلق أبداً • إغلاق شمعة اليوم بعد{' '}
            <b className="num" style={{ color: 'var(--text)' }}>
              {fmtDuration(dailyCloseSec)}
            </b>
          </div>
        </div>

        <div className="mkt-clock-sep" />

        <div className="mkt-clock-item">
          <div className="mkt-clock-head">
            <span className={`mkt-dot ${us.open ? 'open' : 'closed'}`} />
            <b>
              السوق الأمريكي:{' '}
              <span className={us.open ? 'up' : 'down'}>
                {us.open ? 'مفتوح الآن' : 'مغلق الآن'}
              </span>
            </b>
          </div>
          <div className="small muted">
            {us.label}:{' '}
            <b className="num" style={{ color: us.open ? 'var(--green)' : 'var(--accent)' }}>
              {fmtDuration(us.countdownSec)}
            </b>
          </div>
        </div>
      </div>
    </div>
  );
}
