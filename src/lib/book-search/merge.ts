/**
 * 多源合并：非书过滤 → 去重 → 相关度排序。纯函数，同输入永远同输出。
 *
 * 排序用算术比较不用 localeCompare（与 engine/search.ts 同一口径）：
 * 跨源字符串排序依赖运行环境的 ICU 表，顺序会随环境漂。
 */

import type { BookQuery, OnlineBook } from './types.js';
import { authorKey, normalize } from '@/engine/text-match.js';

/**
 * 非书过滤：书目 API 会混进期刊、乐谱、地图册这类杂项。
 * 一条正经的书目至少能落到「有 ISBN、有出版社、有出版年」之一；
 * 三样全无的基本不是书（或残缺到没法给用户看），直接丢。
 */
export function filterNonBooks(books: OnlineBook[]): OnlineBook[] {
  return books.filter(
    (b) => b.isbn13 !== undefined || b.publisher !== undefined || b.published_year !== undefined,
  );
}

/** 去重键：ISBN 可信度最高；没有 ISBN 时退「书名 + 首作者」归一化比对 */
function dedupeKey(b: OnlineBook): string {
  if (b.isbn13 !== undefined) return `isbn:${b.isbn13}`;
  return `ta:${normalize(b.title)}|${authorKey(b.authors.join(''))}`;
}

/**
 * 相关度：字段权重（ISBN 精确命中 > 书名 > 作者 > 主题 > 关键词），
 * 再加一点源可信度（本地库 > Open Library > Google Books 的口径，
 * 在线的两者之间 OL 的中文书目覆盖略差但数据更干净，权重接近）。
 * 命中判断全部用 normalize 后的包含，不区分大小写与空白。
 */
export function scoreBook(b: OnlineBook, q: BookQuery): number {
  let s = 0;
  const title = normalize(b.title);
  const authors = b.authors.map((a) => normalize(a)).join('|');
  const subjects = (b.subjects ?? []).map((x) => normalize(x)).join('|');
  const intro = normalize(b.intro ?? '');

  if (q.isbn !== undefined && b.isbn13 === q.isbn) s += 100;
  for (const [field, weight] of [
    [q.title, 40],
    [q.author, 30],
    [q.subject, 20],
    [q.keywords, 25],
  ] as const) {
    if (field === undefined) continue;
    const f = normalize(field);
    if (f.length === 0) continue;
    if (title.includes(f)) s += weight;
    if (field === q.author && authors.includes(f)) s += weight;
    if (field === q.subject && subjects.includes(f)) s += weight;
    if (field === q.keywords && intro.includes(f)) s += Math.round(weight / 3);
  }
  s += b.source === 'openlibrary' ? 6 : 4;
  return s;
}

/** 排序并写回 score；同分按 book_id 升序，保证确定性 */
export function rankBooks(books: OnlineBook[], q: BookQuery): OnlineBook[] {
  const scored = books.map((b) => ({ ...b, score: scoreBook(b, q) }));
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.book_id < b.book_id ? -1 : a.book_id > b.book_id ? 1 : 0;
  });
  return scored;
}

/**
 * 合并多个源的结果：过滤 → 去重（先到先得，源顺序即可信度顺序）→ 打分排序 → 截断。
 * 交叉去重是在线的书对本站的重复：调用方在展示前已把核心库书名挖掉，
 * 这里只负责在线两源之间互相撞车的情况。
 */
export function mergeOnlineHits(groups: OnlineBook[][], q: BookQuery, limit = 8): OnlineBook[] {
  const flat = groups.flat().filter((b) => b.book_id.length > 0 && b.title.length > 0);
  const seen = new Set<string>();
  const unique: OnlineBook[] = [];
  for (const b of filterNonBooks(flat)) {
    const key = dedupeKey(b);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(b);
  }
  return rankBooks(unique, q).slice(0, limit);
}
