import type { DoubanBook } from '../providers/douban.d.mts';
import type { RankedBook } from './rules.d.mts';

export interface RerankOptions {
  query: string;
  books: readonly RankedBook[];
  apiKey: string;
  /** 厂商 id（对应 /api/providers 的 id）；不填则用表里的默认 */
  providerId?: string;
  /** 自定义接口地址；填了就优先于厂商表 */
  baseUrl?: string;
  /** 自定义模型名；填了就优先于厂商表 */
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
  /** 实际用的厂商名；界面用它如实说明「这次是谁排的」 */
  provider?: string;
}>;
