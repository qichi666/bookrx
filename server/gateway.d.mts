import type { DoubanBook } from './providers/douban.d.mts';
import type { Cache } from './lib/cache.d.mts';
import type { Breaker } from './lib/breaker.d.mts';
import type { RerankPick } from './rank/llm.d.mts';

export type Gear = 'free' | 'enhanced' | 'precise';

export type GatewayState = 'books' | 'empty' | 'error' | 'off' | 'invalid';

export interface GatewayItem extends DoubanBook {
  score: number;
  why: string[];
  pickedBy?: 'llm';
}

export interface GatewayMeta {
  state: GatewayState;
  gear: Gear;
  count?: number;
  rerank?: string | null;
  message?: string;
  cached?: boolean;
  tookMs?: number;
}

export interface GatewayResult {
  items: GatewayItem[];
  meta: GatewayMeta;
}

export interface GatewayInput {
  q?: string;
  gear?: Gear | string;
  apiKey?: string;
  model?: string;
  /** 厂商 id（对应 /api/providers 的 id） */
  providerId?: string;
  /** 自定义接口地址 */
  baseUrl?: string;
}

export interface GatewayOptions {
  provider?: (query: string) => Promise<DoubanBook[]>;
  cache?: Cache;
  breaker?: Breaker;
  rerank?: (options: {
    query: string;
    books: readonly unknown[];
    apiKey: string;
    model?: string;
    providerId?: string;
    baseUrl?: string;
  }) => Promise<{ picks: RerankPick[]; model: string; provider?: string }>;
  limit?: number;
  now?: () => number;
}

export declare function latinFragments(text: unknown): string[];

export declare function passesLatinCheck(books: readonly { title?: unknown; authors?: readonly unknown[] }[], fragments: readonly string[]): boolean;

export declare function cacheKeyOf(
  query: string,
  gear: Gear,
  model?: string,
  providerId?: string,
  baseUrl?: string,
): string;

/** 档位归一：只认 free / enhanced / precise，其余一律当 free */
export declare function normalizeGear(value: unknown): Gear;

export declare function createGateway(
  options?: GatewayOptions,
): (input?: GatewayInput) => Promise<GatewayResult>;
