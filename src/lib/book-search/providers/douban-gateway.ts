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
import { normalizeGear } from '../../online-settings.js';
import { apiUrl } from '../../api-url.js';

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

/**
 * 默认等待上限。精准档要叠一次模型调用，所以给得更宽；
 * 增强档最多打三路上游，也比免费档慢一点。
 * 抽成常量是为了让测试能断言「三档不同」，而不是去读实现源码。
 */
/**
 * 精准档要串两次模型调用（先改写检索词，再重排候选）。推理模型单次就要
 * 17–32 秒，两次加上豆瓣检索可能逼近 60 秒；给 30 秒会在模型还在算的时候
 * 把页面掐断。留 90 秒，正常情况仍然远早于此返回。
 */
export const GATEWAY_TIMEOUT_MS = { free: 12_000, enhanced: 25_000, precise: 90_000 } as const;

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
  options: {
    gear?: Gear;
    apiKey?: string;
    providerId?: string;
    baseUrl?: string;
    model?: string;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  } = {},
): Promise<GatewayOutcome> {
  const gear: Gear = normalizeGear(options.gear);
  const doFetch = options.fetchImpl ?? fetch;

  /**
   * 前端也要有超时。
   *
   * 上游抓豆瓣限 8 秒，精准档还要再叠一次模型调用；网关自己会降级，但如果
   * 连接一直挂着（部署平台冷启动、中间层丢包），界面就会无限转圈，用户唯一
   * 的判断是「这东西坏了」。宁可到点主动放弃并说明，也不让页面吊着。
   */
  const timeoutMs = options.timeoutMs ?? GATEWAY_TIMEOUT_MS[gear];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const headers: Record<string, string> = {};
  // key 只在精准档需要；免费档连头都不带，减少泄露面
  if (gear === 'precise' && options.apiKey !== undefined && options.apiKey.trim().length > 0) {
    headers['X-Llm-Key'] = options.apiKey.trim();
  }
  // 厂商与地址同样只走请求头：URL 会进日志、会留在浏览器历史里
  if (gear === 'precise') {
    if (options.providerId !== undefined && options.providerId.length > 0) {
      headers['X-Llm-Provider'] = options.providerId;
    }
    if (options.baseUrl !== undefined && options.baseUrl.trim().length > 0) {
      headers['X-Llm-Base-Url'] = options.baseUrl.trim();
    }
    if (options.model !== undefined && options.model.trim().length > 0) {
      headers['X-Llm-Model'] = options.model.trim();
    }
  }

  try {
    const res = await doFetch(apiUrl('/api/book/search', { q: query, gear }), {
      headers,
      signal: controller.signal,
    });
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
    // 区分「等到超时」与「连不上」：前者是服务慢，后者多半是断网
    const timedOut = controller.signal.aborted;
    return {
      ok: false,
      books: [],
      state: 'error',
      message: timedOut
        ? `联网检索等太久了（${Math.round(timeoutMs / 1000)} 秒），这次先不查了。本地库不受影响。`
        : '连不上本站的检索服务。检查一下网络，本地库不受影响。',
    };
  } finally {
    clearTimeout(timer);
  }
}
