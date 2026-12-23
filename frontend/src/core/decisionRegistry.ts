/**
 * Unified Signal & Decision Registry (Append-Only Audit Trail with Web Crypto SHA-256 hash chain).
 * Note: Stored in browser localStorage — honest tamper limit disclosed in UI/docs (prevents silent drift,
 * not a substitute for an external server database).
 */
import type { AuditEntry, UnifiedDecision } from './types';

const AUDIT_KEY = 'felo_ssot_audit_v1';
const SEQ_KEY = 'felo_ssot_seq_v1';
const MAX_AUDIT = 160;
const GENESIS = '0000000000000000000000000000000000000000000000000000000000000000';

export async function sha256(text: string): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    /* fallback below */
  }
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fnv32_${(h >>> 0).toString(16).padStart(8, '0')}`;
}

export function nextDecisionVersion(): number {
  try {
    const cur = Number(localStorage.getItem(SEQ_KEY) || '0');
    const next = Number.isFinite(cur) ? cur + 1 : 1;
    localStorage.setItem(SEQ_KEY, String(next));
    return next;
  } catch {
    return Math.floor(Date.now() / 1000);
  }
}

export function makeSignalId(symbol: string, version: number, snapshotId: string): string {
  const shortSnap = snapshotId.slice(-6).replace(/[^a-zA-Z0-9]/g, '');
  return `SIG-${symbol.replace(/USDT$/, '')}-V${version}-${shortSnap}`;
}

export function loadAuditTrail(): AuditEntry[] {
  try {
    const raw = localStorage.getItem(AUDIT_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export async function appendAuditEntry(
  type: AuditEntry['type'],
  summary: string,
  meta?: { signalId?: string; decisionVersion?: number },
): Promise<AuditEntry[]> {
  const existing = loadAuditTrail();
  const prevHash = existing.length ? existing[0].entryHash : GENESIS;
  const timestamp = Math.floor(Date.now() / 1000);
  const id = `aud_${timestamp}_${Math.random().toString(36).slice(2, 6)}`;
  const payload = JSON.stringify({ id, timestamp, type, summary, signalId: meta?.signalId, decisionVersion: meta?.decisionVersion, prevHash });
  const entryHash = await sha256(payload);
  const entry: AuditEntry = {
    id,
    timestamp,
    type,
    summary,
    signalId: meta?.signalId,
    decisionVersion: meta?.decisionVersion,
    prevHash,
    entryHash,
  };
  const next = [entry, ...existing].slice(0, MAX_AUDIT);
  try {
    localStorage.setItem(AUDIT_KEY, JSON.stringify(next));
  } catch {
    /* quota full */
  }
  return next;
}

/**
 * Marks any earlier ACTIVE decision for the same symbol as SUPERSEDED when a newer version replaces it,
 * and marks expired signals as EXPIRED so stale recommendations can never masquerade as active.
 */
export function reconcileDecisionRegistry(
  prev: Record<string, UnifiedDecision>,
  incoming: UnifiedDecision,
  nowSec = Math.floor(Date.now() / 1000),
): { map: Record<string, UnifiedDecision>; superseded: UnifiedDecision | null } {
  const next: Record<string, UnifiedDecision> = {};
  for (const [k, v] of Object.entries(prev)) {
    if (v.status === 'ACTIVE' && v.expirationTimestamp <= nowSec && v.action !== 'WAIT' && v.action !== 'NO TRADE' && v.action !== 'SAFE MODE') {
      next[k] = { ...v, status: 'EXPIRED' };
    } else {
      next[k] = v;
    }
  }
  const existing = next[incoming.symbol];
  let superseded: UnifiedDecision | null = null;
  if (
    existing &&
    existing.signalId !== incoming.signalId &&
    (existing.action !== incoming.action || existing.stopLoss !== incoming.stopLoss || existing.tp2 !== incoming.tp2)
  ) {
    superseded = { ...existing, status: 'SUPERSEDED' };
    incoming = { ...incoming, supersedesSignalId: existing.signalId };
  }
  next[incoming.symbol] = incoming;
  return { map: next, superseded };
}
