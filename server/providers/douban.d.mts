export interface DoubanBook {
  source: 'douban';
  sourceId: string;
  title: string;
  authors: string[];
  publisher: string;
  year: number | null;
  rating: number | null;
  ratingCount: number | null;
  url: string;
  abstract: string;
  /** 封面图 URL；只有移动版通道会给（桌面版检索页里没有） */
  coverUrl?: string;
}

export declare class DoubanError extends Error {
  /** HTTP 状态码；超时与断连时为 undefined */
  status: number | undefined;
  constructor(message: string, status: number | undefined);
}

export declare function extractWindowData(html: string): unknown | null;

export declare function splitAbstract(abstract: string): {
  authors: string[];
  publisher: string;
  year: number | null;
};

export declare function parseDoubanSearch(html: string): DoubanBook[];

export declare function parseDoubanPage(html: string): {
  books: DoubanBook[];
  /** 本页应有的条数（豆瓣的 count，恒为 15）；判断「是否残缺」用 */
  total: number;
  /** 这次检索的总条数（豆瓣的 total，如搜「余华」是 382） */
  resultTotal: number;
  /** 本页起始偏移，翻页时用 */
  start: number;
  understood: boolean;
};

export interface DoubanSearchOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** 翻页偏移量；默认 0 = 第一页 */
  start?: number;
  /** 关掉移动版兜底（测试用：断言失败路径时不想被兜底掩盖） */
  mobileFallback?: boolean;
}

export declare function searchDoubanDesktop(
  query: string,
  options?: DoubanSearchOptions,
): Promise<DoubanBook[]>;

export declare function searchDouban(
  query: string,
  options?: DoubanSearchOptions,
): Promise<DoubanBook[]>;
