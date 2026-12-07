/**
 * 语义扩展的类型声明（实现见同目录的 semantics.mjs）。
 *
 * 单独放一个 .d.mts 是因为 .mjs 必须是纯 JS：Node 直接跑它，
 * 里面不能出现 interface / 类型标注。
 */

/** 一个意图块：命中词典的块，或没命中的字面块 */
export interface IntentBlock {
  kind: 'dict' | 'literal';
  /** 块的文本 */
  text: string;
  /** 命中的词典键（仅 kind === 'dict'） */
  key?: string;
}

/** 扩展的结果 */
export interface Expansion {
  /** 拿去打上游的检索式（已去重、已限量） */
  terms: string[];
  /** 原句里没有、只有扩出来才有的词——排序时只有这些算「语义加分」 */
  extras: string[];
  /** 命中的词典键，用来在界面上如实说明「按什么扩的」 */
  via: string[];
}

export declare const SEMANTIC_DICTIONARY: Record<string, string[]>;

export declare const MAX_TERMS: number;

export declare function dictionaryKeys(text: string): string[];

export declare function splitBlocks(core: string): IntentBlock[];

export declare function expandQuery(core: string): Expansion;

/** 这本书命不命着那些「扩出来」的词；命中返回那个词，没命中返回 null */
export declare function semanticHit(
  book: { title?: string; authors?: readonly string[] },
  extras: readonly string[],
): string | null;
