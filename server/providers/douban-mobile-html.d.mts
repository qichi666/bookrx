import type { DoubanBook } from './douban.d.mts';

export declare function parseMobileHtmlBooks(html: unknown): DoubanBook[];

export declare function looksLikeMobileHtml(html: unknown): boolean;

export declare function searchDoubanMobileHtml(
  query: string,
  options?: { fetchImpl?: typeof fetch; timeoutMs?: number; start?: number },
): Promise<DoubanBook[]>;
