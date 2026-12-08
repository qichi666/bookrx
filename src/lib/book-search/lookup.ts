/**
 * 在线找书的编排层：解析 → 调本站网关 → 三态出口。
 *
 * 与上一版的区别：数据源从「Open Library + Google Books 直连」换成了
 * 本站的薄后端（`/api/book/search`）。原因很实在——那两个源在大陆长期
 * 不可达，直连等于没有在线检索；豆瓣又因为 CORS 不能被浏览器直接访问。
 *
 * 保留的三条工程纪律：
 * 1. **缓存**：同一句 15 分钟内只打一次网关（sessionStorage，隐私模式
 *    写不进去就跳过，不影响主流程）；
 * 2. **熄火**：连续 3 轮失败后停止再打，直到下一轮成功——网关都连不上时
 *    用户连点搜索不该每下都白等；
 * 3. **状态出口**：books / empty / error / off / vague 五态给界面，
 *    网络失败是状态不是异常，不往组件外抛。
 */

import type { BookQuery, OnlineBook } from './types.js';
import { isVague, outsideSearchTerm, parseBookQuery } from './nl-parse.js';
import { searchViaGateway } from './providers/douban-gateway.js';
import type { Gear } from '../online-settings.js';
import { normalizeGear } from '../online-settings.js';
export type OnlineState = 'books' | 'empty' | 'error' | 'off' | 'vague' | 'not_book';

export interface OnlineOutcome {
  state: OnlineState;
  books: OnlineBook[];
  /** 非成功态给界面的一句话 */
  message?: string;
  /** 服务端的档位说明（「没填 key，按规则排的」这类） */
  rerank?: string | null;
  /** 解析出的结构化查询，界面可如实展示「按什么条件搜的」 */
  query: BookQuery;
}

/**
 * 在线检索的一次调用要带什么。
 *
 * 厂商那三项（providerId / baseUrl / model）只在精准档有意义：免费档根本
 * 不调模型，带过去也是浪费。它们必须一路透传到网关的请求头里，否则用户
 * 填了别家的 key 却还是打到默认厂商——那正是上一版的 bug。
 */
export interface OnlineOptions {
  gear?: Gear;
  apiKey?: string;
  /** 厂商 id，对应服务端 /api/providers 里的 id */
  providerId?: string;
  /** 自定义接口地址；空表示用厂商表里的默认 */
  baseUrl?: string;
  /** 自定义模型名；空表示用厂商表里的默认 */
  model?: string;
}

export const OFFLINE_CIRCUIT_THRESHOLD = 3;

/**
 * 这次构建有没有后端。
 *
 * GitHub Pages 只发静态文件，`/api` 在那边是不存在的路径，打过去只会拿到
 * 404。与其让每一次搜索都在结果上方报一句「检索这会儿不太顺」，不如在
 * 构建期就把这条路关掉：静态站只做本地库，联网找书留给带 `server/` 的部署。
 *
 * 做成函数而不是模块级常量，是为了测试能在同一个进程里翻转它。
 */
export function onlineSearchEnabled(): boolean {
  return import.meta.env.VITE_STATIC_ONLY !== '1';
}

let failStreak = 0;

const CACHE_PREFIX = 'bookrx.online.v2:';
const CACHE_TTL_MS = 15 * 60 * 1000;

interface CacheEntry {
  at: number;
  books: OnlineBook[];
  rerank?: string | null;
}

function cacheGet(key: string): CacheEntry | null {
  try {
    const raw = sessionStorage.getItem(CACHE_PREFIX + key);
    if (raw === null) return null;
    const entry = JSON.parse(raw) as CacheEntry;
    if (Date.now() - entry.at > CACHE_TTL_MS) return null;
    return entry;
  } catch {
    return null; // 隐私模式 / JSON 损坏：当没缓存
  }
}

function cachePut(key: string, entry: CacheEntry): void {
  try {
    sessionStorage.setItem(CACHE_PREFIX + key, JSON.stringify(entry));
  } catch {
    // 写不进去就算了，缓存不是承诺
  }
}

/**
 * 缓存键。
 *
 * 精准档必须把厂商与模型名算进来：同一句问话，DeepSeek 排出来的顺序和
 * 智谱不一样。键里少了厂商，就会出现「换了 key 但结果纹丝不动」——用户
 * 会以为 key 没生效，实际上是命中了上一家的缓存。
 *
 * 三档之间也必须分开：免费档与增强档的检索式不同（增强档多打几路），
 * 精准档是模型排的。
 */
export function searchCacheKey(
  q: BookQuery,
  gear: Gear = 'free',
  llm?: { providerId?: string; baseUrl?: string; model?: string },
): string {
  const base = [
    gear,
    q.title ?? '',
    q.author ?? '',
    q.isbn ?? '',
    q.subject ?? '',
    q.keywords ?? '',
  ].join('|');
  if (gear !== 'precise') return base;
  return [
    base,
    llm?.providerId ?? '',
    llm?.baseUrl ?? '',
    llm?.model ?? '',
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

export async function findBooksOnline(
  input: string,
  options: OnlineOptions = {},
): Promise<OnlineOutcome> {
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
      message: '在线检索连着几次都没成功，先歇一会儿。本地库不受影响，也可以直接去豆瓣搜。',
    };
  }

  const gear: Gear = normalizeGear(options.gear);
  const key = searchCacheKey(q, gear, {
    providerId: options.providerId,
    baseUrl: options.baseUrl,
    model: options.model,
  });
  const cached = cacheGet(key);
  if (cached !== null) {
    return { state: 'books', books: cached.books, rerank: cached.rerank, query: q };
  }

  // 网关要的是「用户原话」而不是拆好的字段：剥壳、扩写、排序都在服务端做，
  // 这样规则改动不用发前端版本
  const outcome = await searchViaGateway(input, {
    gear,
    apiKey: options.apiKey,
    providerId: options.providerId,
    baseUrl: options.baseUrl,
    model: options.model,
  });

  if (!outcome.ok) {
    // 「不是找书」不是网络故障：如实回绝不累计熔断，别连累下一次真找书
    if (outcome.state === 'not_book') {
      return {
        state: 'not_book',
        books: [],
        query: q,
        message: outcome.message ?? '这句话不像是在找书，这里只帮你找书。',
      };
    }
    failStreak += 1;
    const hint = outsideSearchTerm(input);
    if (outcome.state === 'off') {
      return { state: 'off', books: [], query: q, message: outcome.message };
    }
    return {
      state: 'error',
      books: [],
      query: q,
      message:
        outcome.message ??
        `网上检索这会儿没成功。本地已有结果不用看这段；去豆瓣、微信读书搜「${hint}」。`,
    };
  }
  failStreak = 0;

  if (outcome.books.length === 0) {
    return { state: 'empty', books: [], query: q, rerank: outcome.rerank };
  }
  cachePut(key, { at: Date.now(), books: outcome.books, rerank: outcome.rerank });
  return { state: 'books', books: outcome.books, rerank: outcome.rerank, query: q };
}
