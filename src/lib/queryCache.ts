interface CacheEntry<T> {
  data: T;
  updatedAt: number;
}

type CacheListener = () => void;

export interface FetchQueryOptions {
  /** Time in ms during which cached data is considered fresh (default: 30_000). */
  staleTimeMs?: number;
  /** Bypass fresh cache and force a network fetch (still deduplicating concurrent calls). */
  forceRefresh?: boolean;
}

/**
 * Lightweight, zero-dependency server-state query cache with:
 * - In-flight request deduplication (prevents duplicate concurrent GETs)
 * - Configurable staleTime TTL
 * - Prefix-based invalidation (e.g. invalidatePrefix('clients:'))
 */
export class QueryCache {
  private readonly entries = new Map<string, CacheEntry<unknown>>();
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private readonly listeners = new Map<string, Set<CacheListener>>();

  get<T>(key: string): T | undefined {
    const entry = this.entries.get(key);
    return entry ? (entry.data as T) : undefined;
  }

  isFresh(key: string, staleTimeMs = 30_000, now = Date.now()): boolean {
    const entry = this.entries.get(key);
    if (!entry) return false;
    return now - entry.updatedAt < staleTimeMs;
  }

  set<T>(key: string, data: T, now = Date.now()): void {
    this.entries.set(key, { data, updatedAt: now });
    this.notify(key);
  }

  async fetch<T>(
    key: string,
    fetcher: () => Promise<T>,
    options: FetchQueryOptions = {},
  ): Promise<T> {
    const staleTimeMs = options.staleTimeMs ?? 30_000;
    if (!options.forceRefresh && this.isFresh(key, staleTimeMs)) {
      return this.get<T>(key) as T;
    }

    const existing = this.inFlight.get(key);
    if (existing) {
      return existing as Promise<T>;
    }

    const promise = Promise.resolve()
      .then(() => fetcher())
      .then((data) => {
        this.set(key, data);
        return data;
      })
      .finally(() => {
        this.inFlight.delete(key);
      });

    this.inFlight.set(key, promise);
    return promise;
  }

  invalidate(key: string): void {
    this.entries.delete(key);
    this.notify(key);
  }

  invalidatePrefix(prefix: string): number {
    let removed = 0;
    for (const key of Array.from(this.entries.keys())) {
      if (key.startsWith(prefix)) {
        this.entries.delete(key);
        this.notify(key);
        removed += 1;
      }
    }
    return removed;
  }

  clear(): void {
    const keys = Array.from(this.entries.keys());
    this.entries.clear();
    this.inFlight.clear();
    for (const k of keys) this.notify(k);
  }

  subscribe(key: string, listener: CacheListener): () => void {
    let set = this.listeners.get(key);
    if (!set) {
      set = new Set();
      this.listeners.set(key, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) {
        this.listeners.delete(key);
      }
    };
  }

  private notify(key: string): void {
    const set = this.listeners.get(key);
    if (!set) return;
    for (const listener of set) {
      try {
        listener();
      } catch {
        // isolate subscriber errors
      }
    }
  }
}

export const queryCache = new QueryCache();
