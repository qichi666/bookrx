import type { DoubanBook } from '../providers/douban.d.mts';

export type RankedBook = DoubanBook & { score: number; why: string[] };

export declare function normalize(text: unknown): string;

export declare function coreQuery(text: unknown): string;

export declare function scoreCandidate(
  book: DoubanBook,
  query: string,
): { score: number; why: string[] };

export declare function titleCore(title: unknown): string;

export declare function collapseEditions(books: readonly DoubanBook[]): DoubanBook[];

export declare function rankByRules(
  books: readonly DoubanBook[],
  query: string,
  limit?: number,
): RankedBook[];
