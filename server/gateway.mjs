/**
 * 书目网关：一个入口，负责「取数 → 排序 → 缓存 → 降级」。
 *
 * 为什么要有这一层，而不是让前端直连：豆瓣不发 CORS 头，浏览器拿不到响应；
 * 国内也没有开放的中文书目 API。所以联网这件事必须落在一个薄后端上。
 *
 * 设计上的四个约束，都是为了「上游挂了也不能白屏」：
 * 1. 缓存命中直接返回，连熔断器都不问——缓存里的结果不会因为上游挂了而失效
 * 2. 熔断打开时秒回 `off`，不让每个用户都白等满超时
 * 3. 上游空结果缓存住：同一句废话不反复打上游（这类查询最容易把配额烧光）
 * 4. 精准档失败**退回规则排序**，而不是返回空——用户花了钱还看不到东西是最糟的
 */

import { createBreaker } from './lib/breaker.mjs';
import { createCache } from './lib/cache.mjs';
import { rerankWithLlm } from './rank/llm.mjs';
import { coreQuery, rankByRules } from './rank/rules.mjs';
import { searchDouban } from './providers/douban.mjs';

const MAX_QUERY = 80;

/** 缓存键带上档位与模型：不同档位的排序结果不能互相污染 */
export function cacheKeyOf(query, gear, model) {
  const q = query.trim().toLowerCase();
  return gear === 'precise' ? `p|${model ?? 'default'}|${q}` : `f|${q}`;
}

export function createGateway(options = {}) {
  const provider = options.provider ?? searchDouban;
  const cache = options.cache ?? createCache();
  const breaker = options.breaker ?? createBreaker();
  const rerank = options.rerank ?? rerankWithLlm;
  const limit = options.limit ?? 10;
  const now = options.now ?? Date.now;

  return async function search(input = {}) {
    const started = now();
    const query = String(input.q ?? '').trim();
    const gear = input.gear === 'precise' ? 'precise' : 'free';
    const apiKey = typeof input.apiKey === 'string' ? input.apiKey : '';
    const model = input.model;

    if (query.length === 0) {
      return { items: [], meta: { state: 'invalid', gear, message: '说点什么再搜。' } };
    }
    if (query.length > MAX_QUERY) {
      return { items: [], meta: { state: 'invalid', gear, message: '这句话太长了，挑重点说。' } };
    }

    const key = cacheKeyOf(query, gear, model);
    const hit = cache.get(key);
    if (hit !== null) {
      return { ...hit, meta: { ...hit.meta, cached: true, tookMs: now() - started } };
    }

    if (!breaker.allow()) {
      return {
        items: [],
        meta: {
          state: 'off',
          gear,
          message: '网上这个源连着几次没成功，先停一会儿再试。本地库不受影响。',
        },
      };
    }

    // 上游按「剥过壳的核心词」查：豆瓣按书名匹配，整句送过去只会返回
    // 标题里带「有什么书」的无关书（实测）。排序仍用原句，保留用户语境。
    const upstream = coreQuery(query);
    const lookup = upstream.length > 0 ? upstream : query;

    let raw;
    try {
      raw = await provider(lookup);
      breaker.success();
    } catch (err) {
      breaker.failure();
      return {
        items: [],
        meta: {
          state: 'error',
          gear,
          message: `网上检索这会儿没成功${err instanceof Error && err.status ? `（${err.status}）` : ''}。本地库不受影响，也可以直接去豆瓣搜。`,
        },
      };
    }

    if (!Array.isArray(raw) || raw.length === 0) {
      const out = { items: [], meta: { state: 'empty', gear } };
      // 空结果只短缓存：上游限流时也可能返回空，缓存一天等于把一次抖动
      // 变成一天的空结果
      cache.set(key, out, 10 * 60 * 1000);
      return out;
    }

    // 精准档先把候选放宽到 20 条交给模型挑，再收敛到展示条数
    const ranked = rankByRules(raw, query, gear === 'precise' ? 20 : limit);
    let items = ranked.slice(0, limit);
    let rerankNote = null;

    if (gear === 'precise') {
      if (apiKey.length === 0) {
        rerankNote = '没填 key，这次按规则排的';
      } else {
        try {
          const result = await rerank({ query, books: ranked, apiKey, model });
          if (result.picks.length > 0) {
            items = result.picks.slice(0, limit).map((p) => ({
              ...p.book,
              why: p.why.length > 0 ? [p.why] : p.book.why,
              pickedBy: 'llm',
            }));
          }
          rerankNote = `模型重排（${result.model ?? '默认'}）`;
        } catch {
          // 花了钱却没结果是最糟的：退回规则排序，并如实说明
          rerankNote = '精准档这次没成功，已退回规则排序（不额外计费）';
        }
      }
    }

    const out = {
      items,
      meta: {
        state: 'books',
        gear,
        count: items.length,
        rerank: rerankNote,
        tookMs: now() - started,
      },
    };

    // 没填 key 的「精准档」不缓存：否则会把规则结果冒充成精准结果固定下来
    if (gear === 'free' || apiKey.length > 0) cache.set(key, out);
    return out;
  };
}
