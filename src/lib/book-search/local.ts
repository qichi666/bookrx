/**
 * 本地主题检索：在 6551 本外围书库里按「主题 / 俗称 / 读音」找书。
 *
 * 为什么必须有它：用户的输入常常**不是书名**——「给我推荐一本毛概」，
 * 池子里没有叫「毛概」的书，真正相关的是《毛泽东选集》（作者：毛泽东）。
 * 只按书名 / 作者字面匹配，这一类请求必然 0 命中；再往网上找，
 * 国内网络又连不上 Open Library 与 Google Books（实测本机两者均超时）。
 * 于是本地这一层必须能接住「主题级」的请求。
 *
 * 五条通道，按可信度从高到低：
 *  ① 精确：书名 / 副标题 / 作者包含查询词（字面，最可信）
 *  ② 词典：俗称 → 真名（毛概 → 毛泽东），人工确认过的等价关系
 *  ③ 标签：命中豆瓣标签（经济、哲学、思维…），最粗但覆盖主题词
 *  ④ 人名后缀：主词全落空时取末 2～3 字再试（「一边王阳明」→「王阳明」）
 *  ⑤ 读音：拼音最长公共前缀（兜底，误报多，单独一档且限量）
 *
 * ⑤ 单独一档是有原因的：「毛概」(maogai) 与「毛泽东选集」(maozedongxuanji)
 * 只有前三个音节相同，靠它兜底才找得到那几本；但同样的前缀也会带出
 * 「茅台传」「猫眼看美国」，所以它必须排最后、限量、并过质量门槛。
 */

import type { CandidateBook } from '@/data/candidates.js';
import type { CandidateHit } from '@/engine/search.js';
import { authorKey, normalize } from '@/engine/text-match.js';
import { cleanQueryTerms, queryTerms } from './nl-parse.js';
import { suffixBatches } from './suffix-rules.js';
import { SYNONYMS, SYNONYM_WEIGHT, synonymKeys } from './synonyms.js';

/** 读音通道最多给几条：这一档误报率高，多了就像在乱推 */
const PINYIN_MAX = 3;

/** 读音命中的说明文案：界面必须如实说明它是弱命中 */
const PINYIN_NOTE = '读音相近，可能相关';

/** 读音通道的质量门槛：评分高或评价人数多的书才配进「可能相关」 */
const PINYIN_MIN_Q = 0.85;
const PINYIN_MIN_VOTES = 1000;

/** 拼音通道的公共前缀门槛：至少 3 个音节，且占查询拼音长度的六成 */
const PINYIN_MIN_PREFIX = 3;
const PINYIN_PREFIX_RATIO = 0.6;

/** 人名后缀兜底的权重封顶：低于一切正经命中，高于读音近似（0.55） */
const SUFFIX_WEIGHT_CAP = 0.8;

/** pinyin-pro 有近 1MB，绝不能进首屏包：只在真要用兜底通道时才动态加载 */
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

/** 同名同作者视为同一本书的不同版本（沿用外围库的去重口径） */
function editionKey(b: CandidateBook): string {
  return `${normalize(b.title)}|${authorKey(b.authors.join(''))}`;
}

interface Channel {
  field: CandidateHit['field'];
  weight: number;
  snippet: string;
  fuzzy?: boolean;
}

/**
 * 匹配模式：主词通道与后缀兜底通道允许命中的字段不一样。
 *
 * 后缀兜底是「切出来的碎片」，可信度远低于主词——「……该看什么书」切出的
 * 「书」能命中所有作者名带「书店」的书。所以它只许走**书名与作者**
 * 这两个「专名」字段，不许走副标题与标签（那两处是描述性文本，
 * 碎片词撞上去必是巧合）。
 */
type MatchMode = 'primary' | 'suffix';

/** 在一本书里找命中通道：返回它能命中的最高那一档 */
function channelsFor(
  book: CandidateBook,
  terms: string[],
  synonymTerms: string[],
  mode: MatchMode,
): Channel[] {
  const out: Channel[] = [];
  const title = normalize(book.title);
  const subtitle = normalize(book.subtitle ?? '');
  const authors = book.authors.map((a) => normalize(a));

  for (const raw of terms) {
    const t = normalize(raw);
    if (t.length === 0) continue;
    if (title.includes(t)) out.push({ field: 'title', weight: 1, snippet: book.title });
    if (mode === 'primary' && subtitle.includes(t)) {
      out.push({ field: 'subtitle', weight: 0.95, snippet: book.subtitle ?? '' });
    }
    if (authors.some((a) => a.includes(t))) {
      out.push({ field: 'author', weight: 0.9, snippet: book.authors.join(' / ') });
    }
    if (mode !== 'primary') continue;
    for (const tag of book.tags ?? []) {
      const nt = normalize(tag);
      // 只认**正向**包含（查询词本身就是标签，如「哲学」）。
      // 反向包含（长查询里含短标签）会把「我想学习代码但是不知道怎么学」
      // 命中成一堆标着「学习」的书——外围池的标签只有 16 个泛化词
      // （哲学 / 思维 / 管理 / 人生 / 沟通…），每个覆盖 450~500 本，
      // 一旦命中就是纯噪声。主题级请求由学科分片接，不走这条路。
      if (nt.includes(t) && t.length >= 2) {
        out.push({ field: 'tags', weight: 0.7, snippet: tag });
      }
    }
  }

  // 词典展开：命中的是「毛概 → 毛泽东」这种确认过的等价关系
  for (const raw of synonymTerms) {
    const t = normalize(raw);
    if (t.length === 0) continue;
    if (title.includes(t)) out.push({ field: 'title', weight: SYNONYM_WEIGHT, snippet: book.title });
    if (subtitle.includes(t)) {
      out.push({ field: 'subtitle', weight: SYNONYM_WEIGHT - 0.03, snippet: book.subtitle ?? '' });
    }
    if (authors.some((a) => a.includes(t))) {
      out.push({ field: 'author', weight: SYNONYM_WEIGHT - 0.05, snippet: book.authors.join(' / ') });
    }
  }
  return out;
}

/** 在书堆里按一组词收集命中（主词与兜底词都走这一条） */
function collectHits(
  books: readonly CandidateBook[],
  terms: string[],
  synonymTerms: string[],
  mode: MatchMode,
  weightCap?: number,
): { book: CandidateBook; channel: Channel }[] {
  const scored: { book: CandidateBook; channel: Channel }[] = [];
  for (const b of books) {
    const channels = channelsFor(b, terms, synonymTerms, mode);
    if (channels.length === 0) continue;
    let best = channels.reduce((a, c) => (c.weight > a.weight ? c : a));
    if (weightCap !== undefined && best.weight > weightCap) {
      best = { ...best, weight: weightCap };
    }
    scored.push({ book: b, channel: best });
  }
  return scored;
}

/**
 * 后缀兜底的切分规则在 suffix-rules.ts（纯汉字、≥2 字、不含疑问词）。
 * 这里只负责「切出来的词去匹配什么字段」这一层。
 *
 * 末 2 字为什么单独一档：二字组合撞车的概率高得多——「阳明」会撞上
 * 合著者「欧阳明亮」，带出《语言本能》这种毫不相关的书。所以末 3 字
 * 有命中就绝不动用末 2 字；真要用，还得过与拼音通道相同的质量门槛。
 */

/** 后缀兜底命中的质量门槛：与读音通道同一口径，边角料不许借道进来 */
function suffixQuality(b: CandidateBook): boolean {
  return (b.q ?? 0) >= PINYIN_MIN_Q || (b.votes ?? 0) >= PINYIN_MIN_VOTES;
}

export async function searchLocalTopic(
  query: string,
  books: readonly CandidateBook[],
  limit = 8,
): Promise<CandidateHit[]> {
  const cleaned = cleanQueryTerms(query);
  if (cleaned.length === 0 || books.length === 0) return [];
  return searchLocalTerms(queryTerms(query), books, limit);
}

/** 按给定的检索词清单跑本地主题检索（词单由 nl-parse 的 queryTerms 产出） */
export async function searchLocalTerms(
  terms: string[],
  books: readonly CandidateBook[],
  limit = 8,
): Promise<CandidateHit[]> {
  if (terms.length === 0 || books.length === 0) return [];

  const synonymTerms: string[] = [];
  for (const t of terms) {
    for (const key of synonymKeys(t)) {
      for (const w of SYNONYMS[key] ?? []) synonymTerms.push(w);
    }
  }

  let scored = collectHits(books, terms, synonymTerms, 'primary');

  // 主词全落空 → 人名后缀兜底（末 3 字 → 末 2 字）→ 读音兜底，一档比一档弱：
  // 后缀命中权重压到 SUFFIX_WEIGHT_CAP，任何正经命中都排在它前面。
  //
  // 两道保险是这轮实测加的：① 后缀通道只走书名与作者（碎片词撞副标题/标签
  // 必是巧合）；② 两批**都**过质量门槛（末 3 字以前不设限，
  // 「王阳明」之外的碎片能混进冷门书）。《传习录》q=0.918 / votes=4070，
  // 门槛下依然接得住。
  if (scored.length === 0) {
    for (const batch of suffixBatches(terms)) {
      const hits = collectHits(books, batch, synonymTerms, 'suffix', SUFFIX_WEIGHT_CAP);
      scored = hits.filter((h) => suffixQuality(h.book));
      if (scored.length > 0) break;
    }
  }

  // 前几档全空才动用读音兜底：这一档又慢又容易带噪声，
  // 有正经命中时它不该参与排序，更不该挤掉更好的结果。
  if (scored.length === 0) {
    const basis = terms[terms.length - 1] ?? '';
    const toPinyin = await loadPinyin();
    const q = toPinyin(basis);
    if (q.length >= PINYIN_MIN_PREFIX) {
      const index = await pinyinIndex(books);
      const fuzzyHits: { book: CandidateBook; channel: Channel }[] = [];
      for (const b of books) {
        const qScore = b.q ?? 0;
        const votes = b.votes ?? 0;
        if (qScore < PINYIN_MIN_Q && votes < PINYIN_MIN_VOTES) continue;
        const p = index.get(b.id) ?? '';
        const pre = commonPrefix(p, q);
        if (pre < PINYIN_MIN_PREFIX) continue;
        if (pre < q.length * PINYIN_PREFIX_RATIO) continue;
        fuzzyHits.push({
          book: b,
          channel: {
            field: 'title',
            weight: 0.55,
            snippet: b.title,
            fuzzy: true,
          },
        });
      }
      fuzzyHits.sort((a, b) => (b.book.q ?? 0) - (a.book.q ?? 0));
      scored.push(...fuzzyHits.slice(0, PINYIN_MAX));
    }
  }

  // 同名同作者合并版本：一本书占三张卡，看起来像搜出了三本
  const best = new Map<string, { hit: CandidateHit; weight: number }>();
  for (const { book, channel } of scored) {
    const key = editionKey(book);
    const existed = best.get(key);
    if (existed !== undefined) {
      existed.hit.editions += 1;
      if (channel.weight > existed.weight) {
        existed.weight = channel.weight;
        existed.hit.field = channel.field;
        existed.hit.snippet = channel.snippet;
        existed.hit.fuzzy = channel.fuzzy;
      }
      continue;
    }
    const hit: CandidateHit = {
      book,
      field: channel.field,
      snippet: channel.snippet,
      editions: 0,
      ...(channel.fuzzy === true ? { fuzzy: true, fuzzyNote: PINYIN_NOTE } : {}),
    };
    best.set(key, { hit, weight: channel.weight });
  }

  return [...best.values()]
    .sort((a, b) => {
      if (b.weight !== a.weight) return b.weight - a.weight;
      const qa = a.hit.book.q ?? -1;
      const qb = b.hit.book.q ?? -1;
      if (qb !== qa) return qb - qa;
      const va = a.hit.book.votes ?? -1;
      const vb = b.hit.book.votes ?? -1;
      if (vb !== va) return vb - va;
      return a.hit.book.id < b.hit.book.id ? -1 : a.hit.book.id > b.hit.book.id ? 1 : 0;
    })
    .slice(0, limit)
    .map((x) => x.hit);
}
