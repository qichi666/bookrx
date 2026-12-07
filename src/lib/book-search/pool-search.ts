/**
 * 外围书库检索的统一入口：字面精确 + 主题近似，合并去重后一起返回。
 *
 * 为什么合并在一个地方：两条通道都是「在 6551 本里找」，各自实现一遍就会
 * 出现「精确命中显示 3 条、主题命中又显示同 3 本」的情况。合并后按
 * 「精确在前、主题在后」排，同一本书只出现一次。
 *
 * 主题通道为什么必要：用户的输入常常不是书名（「给我推荐一本毛概」），
 * 字面匹配必然 0 命中；而此时往网上找的路在国内又常常不通，
 * 本地这一层必须自己接住主题级请求。
 */

import { loadCandidateBooks } from '@/data/candidates.js';
import { searchCandidates, type CandidateHit } from '@/engine/search.js';
import { searchLocalTerms } from './local.js';
import { queryTerms } from './nl-parse.js';

/** 主题通道最多取几条：这一档误报率高于精确命中，不能让它淹没真结果 */
const TOPIC_LIMIT = 8;

/** 合计上限：结果太多用户也不会往下翻 */
const TOTAL_LIMIT = 12;

export async function searchPool(query: string): Promise<CandidateHit[]> {
  const books = await loadCandidateBooks();
  if (books === null) return [];

  // 精确通道按词逐个查：整句「推荐一本王阳明的书」永远匹配不上任何字段，
  // 拆出「王阳明」才能命中作者与书名。词序即优先级，先查的词排前面。
  const terms = queryTerms(query);
  const seen = new Set<string>();
  const exact: CandidateHit[] = [];
  for (const t of terms) {
    for (const h of searchCandidates(t, books)) {
      if (seen.has(h.book.id)) continue;
      seen.add(h.book.id);
      exact.push(h);
    }
  }

  const topic = await searchLocalTerms(terms, books, TOPIC_LIMIT);
  const fresh = topic.filter((h) => !seen.has(h.book.id));

  return [...exact, ...fresh].slice(0, TOTAL_LIMIT);
}
