/**
 * 作者作品采集的类型声明（实现见同目录的 author-collect.mjs）。
 *
 * 单独放一个 .d.mts 是因为 .mjs 必须是纯 JS：Node 直接跑它，
 * 里面不能出现 interface / 类型标注。
 */

import type { DoubanBook } from '../providers/douban.d.mts';

export declare const MAX_AUTHOR_PAGES: number;

/** 判断出「用户问的是这个作者」 */
export interface DetectedAuthor {
  /** 作者名 */
  author: string;
  /** 候选里有多少本是这个作者的 */
  hits: number;
  /** 核心词几乎就是这个作者名——为真时整份结果按作者过滤 */
  exact: boolean;
}

export declare function detectAuthor(
  core: string,
  books: readonly DoubanBook[],
): DetectedAuthor | null;

export declare function matchesAuthor(book: DoubanBook, author: string): boolean;

export declare function collectAuthorWorks(options: {
  provider: (query: string, options?: { start?: number }) => Promise<DoubanBook[]>;
  query: string;
  author: string;
  pageSize?: number;
  maxPages?: number;
}): Promise<{ books: DoubanBook[]; pages: number }>;
