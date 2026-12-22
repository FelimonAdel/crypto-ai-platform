import { useCallback, useEffect, useState } from 'react';

const KEY = 'crypto_ai_watchlist_v1';
const DEFAULT_FAVS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];

export function useWatchlist() {
  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.filter((x) => typeof x === 'string');
      }
    } catch {
      /* ignore */
    }
    return DEFAULT_FAVS;
  });

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(favorites));
    } catch {
      /* ignore */
    }
  }, [favorites]);

  const toggle = useCallback((symbol: string) => {
    setFavorites((prev) =>
      prev.includes(symbol) ? prev.filter((s) => s !== symbol) : [symbol, ...prev],
    );
  }, []);

  const isFav = useCallback((symbol: string) => favorites.includes(symbol), [favorites]);

  return { favorites, toggle, isFav };
}
