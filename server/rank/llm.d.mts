import type { DoubanBook } from '../providers/douban.d.mts';
import type { RankedBook } from './rules.d.mts';

export interface RerankOptions {
  query: string;
  books: readonly RankedBook[];
  apiKey: string;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface RerankPick {
  book: DoubanBook & { score?: number; why?: string[] };
  why: string;
}

export declare function parseRerankOutput(text: string): { id: string; why: string }[];

export declare function rerankWithLlm(options: RerankOptions): Promise<{
  picks: RerankPick[];
  model: string;
}>;
