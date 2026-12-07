/**
 * 在线检索的档位与模型配置（存在浏览器本地，不上报）。
 *
 * 为什么 key 存 localStorage：这是用户自己的钱，应该由他保管、他能随时删。
 * 我们不落库、不写日志，只在请求头里透传一次。代价是本地存储本身有被
 * XSS 读走的风险——所以界面上必须写明这一点，而不是假装安全。
 *
 * 档位语义：
 * - free：纯检索 + 规则排序，永远可用、永远不花钱
 * - enhanced：多路语义扩展检索 + 语义重排，同样不花钱、不用 key
 * - precise：把候选交给模型重排，需要用户自己的 key
 *
 * 厂商配置为什么也要存本地：用户填一次 key 就该一直能用，不该每次
 * 重问「你是哪家」。厂商列表本身从服务端拉（见 providers.ts），本地只存
 * 「选了哪家 + 自定义的地址与模型名」——那是用户的选择，不是事实。
 */

/** 精准档用的模型接入方式 */
export interface LlmConfig {
  /** 厂商 id（与服务端 /api/providers 返回的 id 对应） */
  providerId: string;
  /** 自定义 baseUrl；空表示用厂商表里的默认 */
  baseUrl: string;
  /** 自定义模型名；空表示用厂商表里的默认 */
  model: string;
}

export type Gear = 'free' | 'enhanced' | 'precise';

const GEAR_KEY = 'bookrx.gear.v1';
const LLM_KEY = 'bookrx.llmkey.v1';
const LLM_CFG_KEY = 'bookrx.llmcfg.v1';

/** 合法档位；其余一律当免费档（档位是本地存的字符串，可能被手改过） */
const GEARS: readonly Gear[] = ['free', 'enhanced', 'precise'];

export function loadGear(): Gear {
  try {
    const raw = localStorage.getItem(GEAR_KEY);
    return GEARS.includes(raw as Gear) ? (raw as Gear) : 'free';
  } catch {
    return 'free';
  }
}

/**
 * 档位归一：只认 free / enhanced / precise，其余一律当免费档。
 *
 * 档位会从 localStorage、URL 参数、组件事件三处进来，来历不明。
 * 不校验就等于把任意字符串带进分支判断，最后拼出一个不存在的档位请求。
 */
export function normalizeGear(value: unknown): Gear {
  return GEARS.includes(value as Gear) ? (value as Gear) : 'free';
}

export function saveGear(gear: Gear): void {
  try {
    localStorage.setItem(GEAR_KEY, gear);
  } catch {
    // 隐私模式下写不进去：本次会话仍然生效，下次回到默认
  }
}

export function loadKey(): string {
  try {
    return localStorage.getItem(LLM_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveKey(key: string): void {
  try {
    if (key.trim().length === 0) localStorage.removeItem(LLM_KEY);
    else localStorage.setItem(LLM_KEY, key.trim());
  } catch {
    // 同上
  }
}

/** 默认厂商：智谱。它的免费模型是少数「申请下来就能用、不绑卡」的。 */
export const DEFAULT_PROVIDER_ID = 'zhipu';

export function loadLlmConfig(): LlmConfig {
  try {
    const raw = localStorage.getItem(LLM_CFG_KEY);
    if (!raw) return { providerId: DEFAULT_PROVIDER_ID, baseUrl: '', model: '' };
    const parsed = JSON.parse(raw) as Partial<LlmConfig>;
    return {
      providerId: typeof parsed.providerId === 'string' && parsed.providerId.length > 0
        ? parsed.providerId
        : DEFAULT_PROVIDER_ID,
      baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : '',
      model: typeof parsed.model === 'string' ? parsed.model : '',
    };
  } catch {
    return { providerId: DEFAULT_PROVIDER_ID, baseUrl: '', model: '' };
  }
}

export function saveLlmConfig(config: LlmConfig): void {
  try {
    localStorage.setItem(LLM_CFG_KEY, JSON.stringify(config));
  } catch {
    // 同上
  }
}

/** 给界面看的一句话说明，避免「档位」变成看不懂的名词 */
export const GEAR_LABEL: Record<Gear, string> = {
  free: '快速 · 免费',
  enhanced: '增强 · 本地语义',
  precise: '精准 · 用我的 key',
};

/** 每档在界面上的一句话说明：这一档到底多做了什么 */
export const GEAR_HINT: Record<Gear, string> = {
  free: '按书名与评分排，可能不够准',
  enhanced: '按近义说法多找几路再重排，不用 key 也不花钱',
  precise: '排序由你的 key 完成，费用走你的账户',
};
