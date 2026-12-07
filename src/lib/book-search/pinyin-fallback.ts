/**
 * 读音兜底：拼音最长公共前缀。
 *
 * 它是五条通道里最弱的一档，也是最容易被误读的一档——命中会带着
 * 「读音相近，可能相关」出现在结果里，用户会以为我们真的判断过相关性。
 * 所以这一档的每一条门槛都写在这里，并且都要能被单测钉住。
 *
 * 单独成文件的原因不只是 local.ts 撞了 300 行：pinyin-pro 有近 1MB，
 * 只在真要用兜底通道时才动态加载；把「什么时候值得加载它」和
 * 「加载后怎么比」放在一处，才不会有人顺手在首屏 import 它。
 */

import type { CandidateBook } from '@/data/candidates.js';

/** 最多给几条：这一档误报率高，多了就像在乱推 */
const PINYIN_MAX = 3;

/** 命中的说明文案：界面必须如实说明它是弱命中 */
export const PINYIN_NOTE = '读音相近，可能相关';

/** 质量门槛：评分高或评价人数多的书才配进「可能相关」 */
const PINYIN_MIN_Q = 0.85;
const PINYIN_MIN_VOTES = 1000;

/** 公共前缀门槛：至少 3 个音节，且占查询拼音长度的六成 */
const PINYIN_MIN_PREFIX = 3;
const PINYIN_PREFIX_RATIO = 0.6;

/**
 * 汉字查询至少要三个字才走这一档。
 *
 * 「三体」的拼音是 santi，公共前缀 `san` 同时是《三个火枪手》《三生万物》
 * 《三观易碎》的前三个字母——三本都是高评分高评价，质量门槛拦不住，
 * 于是搜一本不存在于池子里的书，得到三本毫不相干的书，还标着「读音相近」。
 * 两个汉字的词基本都是完整书名，前缀匹配在这里只剩噪声。
 *
 * 拉丁输入不受这条限制：那是用户自己打的拼音（`maozed`），本来就要靠这一档。
 */
const PINYIN_MIN_HAN = 3;
const HAN_RE = /[\u4e00-\u9fff]/g;

/** 与后缀兜底共用的质量门槛：边角料不许借道进来 */
export function pinyinQuality(b: CandidateBook): boolean {
  return (b.q ?? 0) >= PINYIN_MIN_Q || (b.votes ?? 0) >= PINYIN_MIN_VOTES;
}

type PinyinFn = (text: string) => string;
let pinyinPromise: Promise<PinyinFn> | null = null;
let pinyinCache: { books: readonly CandidateBook[]; map: Map<string, string> } | null = null;

async function loadPinyin(): Promise<PinyinFn> {
  if (pinyinPromise === null) {
    pinyinPromise = import('pinyin-pro').then((m) => {
      const fn = m.pinyin as unknown as (t: string, o: Record<string, unknown>) => string[];
      return (text: string): string => fn(text, { toneType: 'none', type: 'array' }).join('');
    });
  }
  return pinyinPromise;
}

/** 书名 → 拼音，按书单缓存：6551 条实测 175ms，换一次搜索不该重算 */
async function pinyinIndex(books: readonly CandidateBook[]): Promise<Map<string, string>> {
  if (pinyinCache !== null && pinyinCache.books === books) return pinyinCache.map;
  const toPinyin = await loadPinyin();
  const map = new Map<string, string>();
  for (const b of books) map.set(b.id, toPinyin(b.title));
  pinyinCache = { books, map };
  return map;
}

function commonPrefix(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i += 1;
  return i;
}

export interface PinyinHit {
  book: CandidateBook;
  channel: { field: 'title'; weight: number; snippet: string; fuzzy: true };
}

/**
 * 给定一个查询词，返回读音相近的书。
 *
 * 调用方只在「精确 / 词典 / 标签 / 后缀四档全空」时才该调它——
 * 这一档又慢又容易带噪声，有正经命中时它不该参与排序。
 */
export async function pinyinFallback(
  books: readonly CandidateBook[],
  basis: string,
): Promise<PinyinHit[]> {
  const hanCount = (basis.match(HAN_RE) ?? []).length;
  if (hanCount > 0 && hanCount < PINYIN_MIN_HAN) return [];

  const q = (await loadPinyin())(basis);
  if (q.length < PINYIN_MIN_PREFIX) return [];

  const index = await pinyinIndex(books);
  const hits: PinyinHit[] = [];
  for (const b of books) {
    if (!pinyinQuality(b)) continue;
    const p = index.get(b.id) ?? '';
    const pre = commonPrefix(p, q);
    if (pre < PINYIN_MIN_PREFIX) continue;
    if (pre < q.length * PINYIN_PREFIX_RATIO) continue;
    hits.push({ book: b, channel: { field: 'title', weight: 0.55, snippet: b.title, fuzzy: true } });
  }
  hits.sort((a, b) => (b.book.q ?? 0) - (a.book.q ?? 0));
  return hits.slice(0, PINYIN_MAX);
}
