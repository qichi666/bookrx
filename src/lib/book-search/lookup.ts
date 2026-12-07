/**
 * 在线找书的编排层：解析 → 并行两源 → 合并 → 三态出口。
 *
 * 三条工程纪律：
 * 1. **缓存**：同一句 15 分钟内只打一次公网（sessionStorage，隐私模式下
 *    写不进去就跳过，不影响主流程）；
 * 2. **熄火**：连续 3 轮全源失败（典型是断网）后停止再打公网，直到
 *    下一轮成功——断网时用户连点搜索不该每下都白等 8 秒超时；
 * 3. **状态出口**：books / empty / error / off / vague 五态给界面，
 *    网络失败是状态不是异常，不往组件外抛。
 */

import type { BookQuery, OnlineBook } from './types.js';
import { mergeOnlineHits } from './merge.js';
import { isVague, outsideSearchTerm, parseBookQuery } from './nl-parse.js';
import { searchGoogleBooks } from './providers/googlebooks.js';
import { searchOpenLibrary } from './providers/openlibrary.js';

export type OnlineState = 'books' | 'empty' | 'error' | 'off' | 'vague';

export interface OnlineOutcome {
  state: OnlineState;
  books: OnlineBook[];
  /** 非成功态给界面的一句话 */
  message?: string;
  /** 解析出的结构化查询，界面可如实展示「按什么条件搜的」 */
  query: BookQuery;
}

export const OFFLINE_CIRCUIT_THRESHOLD = 3;

let failStreak = 0;

const CACHE_PREFIX = 'bookrx.online.v1:';
const CACHE_TTL_MS = 15 * 60 * 1000;

interface CacheEntry {
  at: number;
  books: OnlineBook[];
}

function cacheGet(key: string): OnlineBook[] | null {
  try {
    const raw = sessionStorage.getItem(CACHE_PREFIX + key);
    if (raw === null) return null;
    const entry = JSON.parse(raw) as CacheEntry;
    if (Date.now() - entry.at > CACHE_TTL_MS) return null;
    return entry.books;
  } catch {
    return null; // 隐私模式 / JSON 损坏：当没缓存
  }
}

function cachePut(key: string, books: OnlineBook[]): void {
  try {
    const entry: CacheEntry = { at: Date.now(), books };
    sessionStorage.setItem(CACHE_PREFIX + key, JSON.stringify(entry));
  } catch {
    // 写不进去就算了，缓存不是承诺
  }
}

export function searchCacheKey(q: BookQuery): string {
  return [
    q.title ?? '',
    q.author ?? '',
    q.isbn ?? '',
    q.subject ?? '',
    q.keywords ?? '',
  ].join('|');
}

/** 供测试在用例间复位熔断与缓存，不在业务路径上调用 */
export function resetOnlineSearchForTests(): void {
  failStreak = 0;
  try {
    const drop: string[] = [];
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const k = sessionStorage.key(i);
      if (k !== null && k.startsWith(CACHE_PREFIX)) drop.push(k);
    }
    for (const k of drop) sessionStorage.removeItem(k);
  } catch {
    // sessionStorage 不可用就无所谓清缓存
  }
}

export async function findBooksOnline(input: string): Promise<OnlineOutcome> {
  const q = parseBookQuery(input);
  if (isVague(q)) {
    return {
      state: 'vague',
      books: [],
      query: q,
      message: '想看哪方面的书？说个主题、书名或作者，我到网上帮你找。',
    };
  }
  if (failStreak >= OFFLINE_CIRCUIT_THRESHOLD) {
    return {
      state: 'off',
      books: [],
      query: q,
      message: '在线检索连着几次都没成功——这条通道在很多网络环境里长期连不上，不是你操作的问题。先歇一会儿，可以去豆瓣或微信读书直接搜。',
    };
  }

  const key = searchCacheKey(q);
  const cached = cacheGet(key);
  if (cached !== null) {
    return { state: 'books', books: cached, query: q };
  }

  const [ol, gb] = await Promise.all([
    searchOpenLibrary(q),
    searchGoogleBooks(q),
  ]);

  if (!ol.ok && !gb.ok) {
    failStreak += 1;
    /**
     * 失败是**常态**，不是用户操作错：这两个源在大陆网络里基本不可达，
     * 说成「暂时没响应」等于把通道的长期问题说成偶发抖动——
     * 用户会以为是自己哪里没按对，然后反复重试。
     * 所以明说「长期连不上」，并交代清楚：本地这一层不受影响。
     * 原始错误串（"暂时没响应"）不再往界面上送，与这句话自相矛盾。
     */
    // 兜底链接必须用抽出来的关键词，不能把整句原样塞进去——
    // 「我刚学完高等数学2，但是我想继续专研下去…」搜出去必然 0 结果，
    // 等于把系统自己的失败伪装成「外面也没这书」。
    const hint = outsideSearchTerm(input);
    return {
      state: 'error',
      books: [],
      query: q,
      message: `网上检索这会儿没成功：Open Library 与 Google Books 长期连不上，是常态不是你的问题。本地已有结果不用看这段；去豆瓣、微信读书搜「${hint}」。`,
    };
  }
  failStreak = 0;

  const books = mergeOnlineHits([ol.books, gb.books], q);
  if (books.length === 0) {
    return { state: 'empty', books: [], query: q };
  }
  cachePut(key, books);
  return { state: 'books', books, query: q };
}
