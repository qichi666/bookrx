import type { DoubanBook } from '../providers/douban.d.mts';

export type RankedBook = DoubanBook & { score: number; why: string[] };

export declare function normalize(text: unknown): string;

export declare function coreQuery(text: unknown): string;

export declare function scoreCandidate(
  book: DoubanBook,
  query: string,
  /** 「扩出来才有的词」：命中时给语义加分 */
  extras?: readonly string[],
  /** 「用户问的就是这个作者」时的作者名：为真时书名不参与打分 */
  authorMode?: string | null,
): { score: number; why: string[] };

export declare function titleCore(title: unknown): string;

export declare function collapseEditions(books: readonly DoubanBook[]): DoubanBook[];

export declare function rankByRules(
  books: readonly DoubanBook[],
  query: string,
  limit?: number,
  /** 「扩出来才有的词」：增强档传，免费档不传 */
  extras?: readonly string[],
  /** 「用户问的就是这个作者」时的作者名 */
  authorMode?: string | null,
): RankedBook[];
