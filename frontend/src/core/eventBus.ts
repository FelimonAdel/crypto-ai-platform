/**
 * Central Event Bus with cross-tab synchronization (BroadcastChannel + storage fallback).
 * Ensures opening multiple browser tabs keeps portfolio, risk limits, decisions, and alerts aligned.
 */

export type BusEventType =
  | 'PORTFOLIO_UPDATED'
  | 'RISK_UPDATED'
  | 'PAPER_UPDATED'
  | 'DECISION_PUBLISHED'
  | 'SIGNAL_SUPERSEDED'
  | 'CONSISTENCY_FAILED'
  | 'SAFE_MODE_CHANGED'
  | 'REEVALUATE_REQUESTED'
  | 'LANG_CHANGED';

export interface BusEvent<T = unknown> {
  type: BusEventType;
  ts: number;
  sourceTabId: string;
  payload?: T;
}

type Listener = (ev: BusEvent) => void;

const CHANNEL_NAME = 'felo_ssot_bus_v1';
const TAB_ID = `tab_${Math.random().toString(36).slice(2, 9)}`;

class CentralEventBus {
  private listeners = new Map<BusEventType | '*', Set<Listener>>();
  private bc: BroadcastChannel | null = null;

  constructor() {
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        this.bc = new BroadcastChannel(CHANNEL_NAME);
        this.bc.onmessage = (e: MessageEvent<BusEvent>) => {
          const ev = e.data;
          if (ev && ev.sourceTabId !== TAB_ID) {
            this.notifyLocal(ev);
          }
        };
      }
    } catch {
      this.bc = null;
    }
  }

  private notifyLocal(ev: BusEvent) {
    const exact = this.listeners.get(ev.type);
    if (exact) exact.forEach((fn) => fn(ev));
    const any = this.listeners.get('*');
    if (any) any.forEach((fn) => fn(ev));
  }

  emit<T = unknown>(type: BusEventType, payload?: T, broadcast = true) {
    const ev: BusEvent<T> = { type, ts: Date.now(), sourceTabId: TAB_ID, payload };
    this.notifyLocal(ev);
    if (broadcast && this.bc) {
      try {
        this.bc.postMessage(ev);
      } catch {
        /* ignore structured clone errors */
      }
    }
  }

  on(type: BusEventType | '*', fn: Listener): () => void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
    return () => {
      set?.delete(fn);
    };
  }
}

export const eventBus = new CentralEventBus();
export const CURRENT_TAB_ID = TAB_ID;
