import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api, wsUrl } from '../api';
import type { AdvisorDecision, AiState, Interval, Kline, SignalRow, Ticker, WsMessage } from '../types';

export type ConnState = 'connecting' | 'open' | 'closed';

export interface Toast {
  id: number;
  signal: SignalRow;
}

type KlineListener = (k: Kline) => void;
type SignalListener = (s: SignalRow) => void;

interface LiveMeta {
  conn: ConnState;
  aiStatus: AiState | null;
  aiMessage: string | null;
  advisor: AdvisorDecision | null;
  toasts: Toast[];
  dismissToast: (id: number) => void;
  /** subscribe to live klines for symbol/interval; returns unsubscribe */
  subscribeKline: (symbol: string, interval: Interval, cb: KlineListener) => () => void;
  /** listen to new signals pushed over WS; returns unsubscribe */
  onSignal: (cb: SignalListener) => () => void;
}

const MetaCtx = createContext<LiveMeta | null>(null);
const TickerCtx = createContext<Record<string, Ticker>>({});

const FLUSH_MS = 1500;
const TOAST_MS = 7000;
const MAX_TOASTS = 4;

export function LiveProvider({ children }: { children: ReactNode }) {
  const [conn, setConn] = useState<ConnState>('connecting');
  const [aiStatus, setAiStatus] = useState<AiState | null>(null);
  const [aiMessage, setAiMessage] = useState<string | null>(null);
  const [advisor, setAdvisor] = useState<AdvisorDecision | null>(null);
  const [tickers, setTickers] = useState<Record<string, Ticker>>({});
  const [toasts, setToasts] = useState<Toast[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const pendingTickers = useRef<Record<string, Ticker>>({});
  const klineSub = useRef<{ symbol: string; interval: Interval; cb: KlineListener } | null>(null);
  const signalListeners = useRef(new Set<SignalListener>());
  const toastSeq = useRef(0);
  const lastMsgRef = useRef(0);

  const send = useCallback((obj: unknown) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((t) => t.filter((x) => x.id !== id));
  }, []);

  const pushToast = useCallback(
    (signal: SignalRow) => {
      const id = ++toastSeq.current;
      setToasts((t) => [{ id, signal }, ...t].slice(0, MAX_TOASTS));
      window.setTimeout(() => dismissToast(id), TOAST_MS);
    },
    [dismissToast],
  );

  // Initial AI status (WS only pushes changes)
  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .aiStatus()
        .then((s) => {
          if (alive && s?.status) setAiStatus(s.status);
        })
        .catch(() => undefined);
    load();
    const t = window.setInterval(load, 60_000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, []);

  // WebSocket connection with auto-reconnect (exponential backoff)
  useEffect(() => {
    let stopped = false;
    let retry = 0;
    let reconnectTimer: number | undefined;

    const handle = (msg: WsMessage) => {
      switch (msg.type) {
        case 'tickers':
          if (Array.isArray(msg.data)) {
            for (const t of msg.data) if (t && t.symbol) pendingTickers.current[t.symbol] = t;
          }
          break;
        case 'signal':
          if (msg.data) {
            pushToast(msg.data);
            signalListeners.current.forEach((cb) => cb(msg.data));
          }
          break;
        case 'ai':
          if (msg.data) {
            if (msg.data.status) setAiStatus(msg.data.status);
            if (msg.data.message !== undefined) setAiMessage(msg.data.message ?? null);
          }
          break;
        case 'advisor':
          if (msg.data) setAdvisor(msg.data);
          break;
        case 'kline': {
          const sub = klineSub.current;
          if (sub && msg.symbol === sub.symbol && msg.interval === sub.interval && msg.data) sub.cb(msg.data);
          break;
        }
      }
    };

    const connect = () => {
      if (stopped) return;
      setConn('connecting');
      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl('/ws/live'));
      } catch {
        scheduleReconnect();
        return;
      }
      wsRef.current = ws;
      ws.onopen = () => {
        retry = 0;
        setConn('open');
        const sub = klineSub.current;
        if (sub) ws.send(JSON.stringify({ action: 'subscribe', symbol: sub.symbol, interval: sub.interval }));
      };
      ws.onmessage = (ev) => {
        lastMsgRef.current = Date.now();
        try {
          handle(JSON.parse(ev.data as string) as WsMessage);
        } catch {
          /* ignore malformed */
        }
      };
      ws.onerror = () => {
        try {
          ws.close();
        } catch {
          /* ignore */
        }
      };
      ws.onclose = () => {
        if (wsRef.current === ws) wsRef.current = null;
        setConn('closed');
        scheduleReconnect();
      };
    };

    const scheduleReconnect = () => {
      if (stopped) return;
      window.clearTimeout(reconnectTimer);
      const delay = Math.min(1000 * 2 ** retry, 15000);
      retry++;
      reconnectTimer = window.setTimeout(connect, delay);
    };

    connect();

    // Batch ticker updates to limit re-renders
    const flush = window.setInterval(() => {
      const pending = pendingTickers.current;
      const keys = Object.keys(pending);
      if (keys.length) {
        pendingTickers.current = {};
        setTickers((prev) => ({ ...prev, ...pending }));
      }
    }, FLUSH_MS);

    // Watchdog: if socket is "open" but silent for long, force reconnect
    const watchdog = window.setInterval(() => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && lastMsgRef.current && Date.now() - lastMsgRef.current > 60_000) {
        ws.close();
      }
    }, 15_000);

    return () => {
      stopped = true;
      window.clearTimeout(reconnectTimer);
      window.clearInterval(flush);
      window.clearInterval(watchdog);
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
    };
  }, [pushToast]);

  const subscribeKline = useCallback(
    (symbol: string, interval: Interval, cb: KlineListener) => {
      const entry = { symbol, interval, cb };
      klineSub.current = entry;
      send({ action: 'subscribe', symbol, interval });
      return () => {
        if (klineSub.current === entry) {
          klineSub.current = null;
          send({ action: 'unsubscribe' });
        }
      };
    },
    [send],
  );

  const onSignal = useCallback((cb: SignalListener) => {
    signalListeners.current.add(cb);
    return () => {
      signalListeners.current.delete(cb);
    };
  }, []);

  const meta = useMemo<LiveMeta>(
    () => ({ conn, aiStatus, aiMessage, advisor, toasts, dismissToast, subscribeKline, onSignal }),
    [conn, aiStatus, aiMessage, advisor, toasts, dismissToast, subscribeKline, onSignal],
  );

  return (
    <MetaCtx.Provider value={meta}>
      <TickerCtx.Provider value={tickers}>{children}</TickerCtx.Provider>
    </MetaCtx.Provider>
  );
}

export function useLive(): LiveMeta {
  const ctx = useContext(MetaCtx);
  if (!ctx) throw new Error('useLive must be used inside LiveProvider');
  return ctx;
}

export function useTickers(): Record<string, Ticker> {
  return useContext(TickerCtx);
}

export function useTicker(symbol: string | undefined): Ticker | undefined {
  const t = useContext(TickerCtx);
  return symbol ? t[symbol] : undefined;
}

/** Subscribe to live klines while mounted. Callback may change without resubscribing. */
export function useLiveKline(symbol: string | undefined, interval: Interval, cb: KlineListener) {
  const { subscribeKline } = useLive();
  const cbRef = useRef(cb);
  cbRef.current = cb;
  useEffect(() => {
    if (!symbol) return;
    return subscribeKline(symbol, interval, (k) => cbRef.current(k));
  }, [symbol, interval, subscribeKline]);
}

/** Listen to new WS signals while mounted. */
export function useSignalFeed(cb: SignalListener) {
  const { onSignal } = useLive();
  const cbRef = useRef(cb);
  cbRef.current = cb;
  useEffect(() => onSignal((s) => cbRef.current(s)), [onSignal]);
}
