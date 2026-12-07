/**
 * 本站网关客户端（前端侧）。
 *
 * 为什么不让浏览器直接打豆瓣：豆瓣不发 CORS 头，浏览器拿不到响应；
 * 国内也没有开放的中文书目 API。所以联网这件事由本站的薄后端代理，
 * 前端只认 `/api/book/search` 这一个接口。
 *
 * 三条纪律：
 * 1. 用户 key 只放在请求头里，不进 URL（URL 会进日志、会留在历史记录里）
 * 2. 网关返回的状态码不是 HTTP 状态码：上游失败也是 200 + state，
 *    所以这里按 `meta.state` 判成败，不看 res.ok 就完事
 * 3. 任何异常都收敛成 `ok:false` + 一句中文，不让组件里出现 try/catch
 */

import type { OnlineBook } from '../types.js';
import type { Gear } from '../../online-settings.js';

interface GatewayItem {
  sourceId: string;
  title: string;
  authors?: string[];
  publisher?: string;
  year?: number | null;
  rating?: number | null;
  ratingCount?: number | null;
  url: string;
  why?: string[];
  score?: number;
  pickedBy?: 'llm';
}

interface GatewayResponse {
  items?: GatewayItem[];
  meta?: {
    state?: string;
    message?: string;
    rerank?: string | null;
    cached?: boolean;
    tookMs?: number;
  };
}

export interface GatewayOutcome {
  ok: boolean;
  books: OnlineBook[];
  /** 失败/空结果时给界面的一句话 */
  message?: string;
  /** 服务端给的档位说明（例如「没填 key，这次按规则排的」） */
  rerank?: string | null;
  state: string;
}

function toBook(item: GatewayItem): OnlineBook {
  return {
    source: 'douban',
    book_id: String(item.sourceId),
    title: item.title,
    authors: Array.isArray(item.authors) ? item.authors : [],
    publisher: item.publisher !== undefined && item.publisher.length > 0 ? item.publisher : undefined,
    published_year: typeof item.year === 'number' ? item.year : undefined,
    source_url: item.url,
    score: typeof item.score === 'number' ? item.score : 0,
    why: Array.isArray(item.why) ? item.why : [],
    rating: typeof item.rating === 'number' ? item.rating : undefined,
    rating_count: typeof item.ratingCount === 'number' ? item.ratingCount : undefined,
  };
}

export async function searchViaGateway(
  query: string,
  options: { gear?: Gear; apiKey?: string; fetchImpl?: typeof fetch } = {},
): Promise<GatewayOutcome> {
  const gear: Gear = options.gear === 'precise' ? 'precise' : 'free';
  const doFetch = options.fetchImpl ?? fetch;
  const params = new URLSearchParams({ q: query, gear });

  const headers: Record<string, string> = {};
  // key 只在精准档需要；免费档连头都不带，减少泄露面
  if (gear === 'precise' && options.apiKey !== undefined && options.apiKey.trim().length > 0) {
    headers['X-Llm-Key'] = options.apiKey.trim();
  }

  try {
    const res = await doFetch(`/api/book/search?${params.toString()}`, { headers });
    if (!res.ok) {
      return {
        ok: false,
        books: [],
        state: 'error',
        message: `联网检索这会儿不太顺（${res.status}）。本地库不受影响。`,
      };
    }
    const data = (await res.json()) as GatewayResponse;
    const state = data.meta?.state ?? 'error';
    const items = Array.isArray(data.items) ? data.items : [];
    // 「上游确实没有这本书」不是失败：空结果是正常出口，不该走错误文案
    if (state === 'empty') {
      return { ok: true, books: [], state, rerank: data.meta?.rerank ?? null };
    }
    if (state !== 'books') {
      return {
        ok: false,
        books: [],
        state,
        rerank: data.meta?.rerank ?? null,
        message: data.meta?.message,
      };
    }
    return {
      ok: true,
      books: items.map(toBook),
      state,
      rerank: data.meta?.rerank ?? null,
    };
  } catch {
    return {
      ok: false,
      books: [],
      state: 'error',
      message: '连不上本站的检索服务。检查一下网络，本地库不受影响。',
    };
  }
}
