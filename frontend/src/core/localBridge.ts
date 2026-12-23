/**
 * Pure loopback URL validator for the local PC Binance Read-Only Bridge.
 * Strictly permits ONLY http://127.0.0.1[:port] or http://localhost[:port]
 * so browser sync requests can never be redirected to an external server.
 */
export const DEFAULT_LOCAL_BRIDGE = 'http://127.0.0.1:8000';

export function normalizeLoopbackBridgeUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:') return null;
    if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') return null;
    if (u.username || u.password) return null;
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}
