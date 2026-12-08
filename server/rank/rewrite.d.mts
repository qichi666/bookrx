export interface RewriteResult {
  /** 拿去打上游的检索词；空数组表示没改写，调用方按原词检索 */
  terms: string[];
  /** 原话里没有、改写才得到的词；排序时给语义加分 */
  extras: string[];
  /** 命中的受众词，用来在界面上如实说明改写了什么 */
  via: string[];
}

export declare function audienceKeys(core: unknown): string[];

export declare function localRewrite(core: unknown): RewriteResult;

export declare function looksLikeMedicalQuestion(text: unknown): boolean;

export declare function rewriteLookups(core: unknown, rewrite?: RewriteResult | null): string[];
