import type { DoubanBook } from './providers/douban.d.mts';
import type { Cache } from './lib/cache.d.mts';
import type { Breaker } from './lib/breaker.d.mts';
import type { RerankPick } from './rank/llm.d.mts';

export type Gear = 'free' | 'precise';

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
  }) => Promise<{ picks: RerankPick[]; model: string }>;
  limit?: number;
  now?: () => number;
}

export declare function latinFragments(text: unknown): string[];

export declare function passesLatinCheck(books: readonly { title?: unknown; authors?: readonly unknown[] }[], fragments: readonly string[]): boolean;

export declare function cacheKeyOf(query: string, gear: Gear, model?: string): string;

export declare function createGateway(
  options?: GatewayOptions,
): (input?: GatewayInput) => Promise<GatewayResult>;
