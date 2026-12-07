/**
 * 拉取可用的模型厂商列表。
 *
 * 为什么从服务端拉而不是前端硬编码：厂商表（端点、默认模型）是**事实**，
 * 它的真源在服务端 `server/rank/providers.mjs`。前端再存一份，迟早会走偏
 * ——服务端改了端点而前端还按旧的填，用户填了 key 却调不通，界面上完全
 * 看不出原因。
 *
 * 拉不到怎么办：退回前端的一份**保守兜底**（只有「自己填地址」这一条），
 * 让用户至少还能填自己的端点。这一档不能空——空列表意味着「精准档」
 * 直接没法用。
 *
 * 为什么兜底里不写那 6 家的端点：端点是会变的事实（厂商改域名、改模型名）。
 * 前端存一份，服务端改了就对不上，用户填了 key 却调不通，而界面上完全
 * 看不出原因。要么从服务端拉，要么让用户自己填——两条都比「前端硬编一份」
 * 诚实。
 */

import type { LlmConfig } from './online-settings.js';
import { apiUrl } from './api-url.js';

/** 服务端返回的厂商信息（字段与 server/rank/providers.mjs 一致） */
export interface LlmProvider {
  id: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  keyHint: string;
  reasoningHeavy?: boolean;
  supportsJsonMode?: boolean;
}

/** 前端兜底：只有一条，且指向「自己填地址」 */
const FALLBACK_PROVIDERS: LlmProvider[] = [
  {
    id: 'custom',
    label: '其他（自己填地址）',
    baseUrl: '',
    defaultModel: '',
    keyHint: '填 OpenAI 兼容端点与模型名',
  },
];

/**
 * 「其他（自己填地址）」这条不是厂商，是用户的逃生口。
 *
 * 它不来自服务端——服务端只列真实厂商。但下拉里必须有它：任何兼容
 * OpenAI 协议的私有网关/代理/自建服务都靠这一条接进来。
 */
const CUSTOM_OPTION: LlmProvider = {
  id: 'custom',
  label: '其他（自己填地址）',
  baseUrl: '',
  defaultModel: '',
  keyHint: '填 OpenAI 兼容端点与模型名',
};

let cached: LlmProvider[] | null = null;
let pending: Promise<LlmProvider[]> | null = null;

/**
 * 取厂商列表。同一进程内只拉一次——用户在一次会话里不会换掉「有哪些
 * 厂商」这个事实，重复拉只是白等。
 */
export async function loadProviders(fetchImpl: typeof fetch = fetch): Promise<LlmProvider[]> {
  if (cached !== null) return cached;
  if (pending !== null) return pending;

  pending = (async () => {
    try {
      const res = await fetchImpl(apiUrl('/api/providers'));
      if (!res.ok) throw new Error(`status ${res.status}`);
      const data = (await res.json()) as { providers?: LlmProvider[] };
      const list = Array.isArray(data.providers) ? data.providers : [];
      // 一个都没有就当拉失败：给兜底比给空列表有用
      cached = list.length > 0 ? withCustomOption(list) : FALLBACK_PROVIDERS;
    } catch {
      cached = FALLBACK_PROVIDERS;
    } finally {
      pending = null;
    }
    return cached;
  })();

  return pending;
}

/** 把「其他（自己填地址）」补到列表末尾（已经有就不重复加） */
function withCustomOption(list: LlmProvider[]): LlmProvider[] {
  if (list.some((p) => p.id === CUSTOM_OPTION.id)) return list;
  return [...list, CUSTOM_OPTION];
}

/** 只给测试用：清掉进程内缓存 */
export function resetProviderCache(): void {
  cached = null;
  pending = null;
}

/**
 * 根据厂商列表解析出实际要用的地址与模型。
 *
 * 优先级：用户自己填的 > 厂商表的默认。这条规则在服务端也有一份
 * （resolveProvider），两边必须一致——前端负责显示，服务端负责执行。
 */
export function resolveEndpoint(
  providers: LlmProvider[],
  config: LlmConfig,
): { baseUrl: string; model: string; label: string } {
  const known = providers.find((p) => p.id === config.providerId) ?? null;
  const custom = config.baseUrl.trim();
  const modelInput = config.model.trim();

  return {
    baseUrl: custom.length > 0 ? custom : known?.baseUrl ?? '',
    model: modelInput.length > 0 ? modelInput : known?.defaultModel ?? '',
    label: known?.label ?? '自定义',
  };
}
