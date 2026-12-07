/**
 * 在线检索的档位与 key（存在浏览器本地，不上报）。
 *
 * 为什么 key 存 localStorage：这是用户自己的钱，应该由他保管、他能随时删。
 * 我们不落库、不写日志，只在请求头里透传一次。代价是本地存储本身有被
 * XSS 读走的风险——所以界面上必须写明这一点，而不是假装安全。
 *
 * 档位语义：
 * - free：纯检索 + 规则排序，永远可用、永远不花钱
 * - precise：把候选交给模型重排，需要用户自己的 key
 */

export type Gear = 'free' | 'precise';

const GEAR_KEY = 'bookrx.gear.v1';
const LLM_KEY = 'bookrx.llmkey.v1';

export function loadGear(): Gear {
  try {
    return localStorage.getItem(GEAR_KEY) === 'precise' ? 'precise' : 'free';
  } catch {
    return 'free';
  }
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

/** 给界面看的一句话说明，避免「档位」变成看不懂的名词 */
export const GEAR_LABEL: Record<Gear, string> = {
  free: '快速 · 免费',
  precise: '精准 · 用我的 key',
};
