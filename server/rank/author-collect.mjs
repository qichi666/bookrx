/**
 * 作者作品全集：把「查某个作者」这件事做完整。
 *
 * 为什么不去抓豆瓣的作者页（2026-12-07 实测）：
 * - `book.douban.com/author/<id>/` 现在 302 跳到 `www.douban.com/personage/<id>/`
 * - 那个页面在服务端抓取时会被豆瓣的安全墙拦下（再跳 `sec.douban.com`）
 * - 也就是说：**作者页在服务端抓不到**，不是解析器写得好不好的问题
 *
 * 那用什么？检索接口本身分页，而且 `__DATA__` 里带着**总条数**
 * （搜「余华」是 382 条，翻页确实能翻出不同的书，实测 0/10/20 三页内容各异）。
 * 所以「全集」的做法是：**翻页 + 按作者归属过滤**。
 *
 * 为什么必须按作者过滤：搜「余华」会捞回一堆**别人写的余华**——《余华评传》
 * 《余华论》《给余华拔牙》《先锋余华》。用户问的是「余华有什么书」，不是
 * 「关于余华的书」。不按作者过滤，这些评论集混进结果里，看起来像作者作品，
 * 其实是另一回事——那比少给几本更糟。
 *
 * 这一档只在增强档生效：翻页是多打几次上游，免费档要的是「快」。
 */

import { normalize } from './rules.mjs';

/** 最多多翻几页：再多就是往豆瓣身上压请求 */
export const MAX_AUTHOR_PAGES = 3;

/** 一页至少要有几本对得上，才敢断定「用户问的是这个作者」 */
const MIN_AUTHOR_HITS = 2;

/** 对得上的书至少要占候选的多少（避免一个同名作者带偏整页） */
const MIN_AUTHOR_RATIO = 0.3;

/** 核心词有这么大比例是作者名，才算「用户问的就是他」 */
const EXACT_RATIO = 0.6;

/**
 * 判断这次查询是不是「要某个作者的书」。
 *
 * 判据是字面关系 + 票数：核心词与候选里的某个作者名有包含关系，且该作者
 * 占了足够多的候选。为什么不用模型：这里要的是**确定性**，同一个查询每次
 * 都该判成同一个作者；而且判据必须能写成人话给用户看。
 *
 * `exact` 表示「用户问的就是这个作者」——核心词几乎等于作者名。
 * 只有 exact 时才把整份结果按作者过滤：查「余华」时《余华评传》不该出现，
 * 但查「余华和莫言」时两个作者的书都该留着。
 *
 * 返回 null 表示「不像作者查询」——那就不翻页。
 */
export function detectAuthor(core, books) {
  const q = normalize(core);
  if (q.length < 2) return null;
  if (!Array.isArray(books) || books.length === 0) return null;

  const counts = new Map();
  for (const b of books) {
    for (const a of b.authors ?? []) {
      const n = normalize(a);
      if (n.length === 0) continue;
      // 核心词与作者名必须有字面关系：相等或互相包含
      if (n !== q && !n.includes(q) && !q.includes(n)) continue;
      counts.set(n, (counts.get(n) ?? 0) + 1);
    }
  }
  if (counts.size === 0) return null;

  // 票数最多的作者；票数相同按名字定序，保证结果可复现
  const ranked = [...counts.entries()].sort((a, b) => (b[1] - a[1]) || (a[0] < b[0] ? -1 : 1));
  const [author, hits] = ranked[0];
  const enough = hits >= MIN_AUTHOR_HITS && hits >= books.length * MIN_AUTHOR_RATIO;
  if (!enough) return null;

  // 核心词有六成以上就是这个作者名，才算「问的就是他」
  const exact = q === author || (author.length >= 2 && author.length / q.length >= EXACT_RATIO);
  return { author, hits, exact };
}

/** 这本书是这位作者写的吗 */
export function matchesAuthor(book, author) {
  const target = normalize(author);
  if (target.length === 0) return false;
  return (book.authors ?? []).some((a) => {
    const n = normalize(a);
    return n === target || n.includes(target) || target.includes(n);
  });
}

/**
 * 翻页把这个作者的作品收集完整。
 *
 * 三条止损：翻够页数就停；一页没带来新作品就停（后面也不会有了）；
 * 一页失败就停（已经有前面几页的结果，不能因为最后一页失败把前面也丢掉）。
 *
 * `provider` 与网关里是同一个：`(query, options) => Promise<Book[]>`。
 */
export async function collectAuthorWorks(options) {
  const {
    provider,
    query,
    author,
    pageSize = 15,
    maxPages = MAX_AUTHOR_PAGES,
  } = options;

  const out = [];
  const seen = new Set();
  let pages = 0;

  for (let page = 1; page <= maxPages; page += 1) {
    let books;
    try {
      books = await provider(query, { start: page * pageSize });
    } catch {
      break; // 这一页挂了：前面几页的结果照用
    }
    if (!Array.isArray(books) || books.length === 0) break;

    let added = 0;
    for (const b of books) {
      const id = String(b.sourceId);
      if (seen.has(id)) continue;
      seen.add(id);
      if (!matchesAuthor(b, author)) continue; // 别人写的余华不算
      out.push(b);
      added += 1;
    }
    pages += 1;
    if (added === 0) break; // 这一页没有新作品，后面也不会有
  }

  return { books: out, pages };
}
