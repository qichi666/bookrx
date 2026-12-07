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
  total: number;
  understood: boolean;
};

export declare function searchDouban(
  query: string,
  options?: { fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<DoubanBook[]>;
