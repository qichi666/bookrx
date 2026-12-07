export interface CacheOptions {
  ttlMs?: number;
  max?: number;
  now?: () => number;
}

export interface Cache {
  get<T = unknown>(key: string): T | null;
  set(key: string, value: unknown, ttlMs?: number): void;
  clear(): void;
  readonly size: number;
}

export declare function createCache(options?: CacheOptions): Cache;
