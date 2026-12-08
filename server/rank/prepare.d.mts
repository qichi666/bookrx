import type { Gear } from '../gateway.d.mts';

export interface PreparedSearch {
  /** 非 null：意图分流拦下，不该检索 */
  reject: string | null;
  lookups: string[];
  /** 题材词要按题材召回，走移动 HTML 通道 */
  useHtml: boolean;
  extras: string[];
  via: string[];
  note: string | null;
}

export declare const MEDICAL_MESSAGE: string;
export declare const NOT_BOOK_MESSAGE: string;

export declare function prepareSearch(options: {
  query: string;
  lookup: string;
  gear: Gear;
  apiKey: string;
  model?: string;
  providerId?: string;
  baseUrl?: string;
  rewriter: (options: {
    query: string;
    apiKey: string;
    model?: string;
    providerId?: string;
    baseUrl?: string;
  }) => Promise<{ notBook: boolean; terms: string[]; via: string; extras?: string[] }>;
}): Promise<PreparedSearch>;
