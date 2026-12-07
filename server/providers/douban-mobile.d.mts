import type { DoubanBook } from './douban.mjs';

export declare function parseCardSubtitle(subtitle: string): {
  authors: string[];
  publisher: string;
  year: number | null;
};

export declare function parseMobileBooks(payload: unknown): DoubanBook[];

export declare function searchDoubanMobile(
  query: string,
  options?: { fetchImpl?: typeof fetch; timeoutMs?: number; start?: number },
): Promise<DoubanBook[]>;
