/**
 * 能力卡 · 关怀（care）
 *
 * 这一张卡只有一个工具，而且它是**唯一不可跳过**的工具：
 * 危机信号命中时，runtime 在规划之前就短路到这里，不做诊断、不打分、不出书。
 *
 * 为什么危机判定放在这里而不是 planner：planner 的输出是可以被计划模板改变的，
 * 而"危机必须优先"不能是一项可以被计划覆盖的规则。它只能是一道闸门。
 */

import { CRISIS_KEYWORDS } from '@/engine/result.js';
import { CRISIS_RESOURCES, telNumbers } from '@/data/crisis.js';
import { ok } from './envelope.js';
import type { Envelope } from './contracts.js';
import type { ToolContext } from './types.js';

/**
 * 危机信号判定。
 *
 * 只看自由文本，不做语义推断：宁可漏判由人补一句，也不要让系统替用户
 * 判断"这句话算不算"。命中即短路，这是唯一的处理方式。
 */
export function detectCrisis(text: string): boolean {
  return CRISIS_KEYWORDS.some((k) => text.includes(k));
}

export function crisisResources(_args: Record<string, unknown>, ctx: ToolContext): Envelope {
  // `emergency` 是独立字段，不在 `resources` 里；漏掉它会让"120 / 110"两个号码
  // 从 agent 出口消失——页面上看得见、工具拿不到，是最难发现的一类不一致。
  const all = [...CRISIS_RESOURCES.resources, CRISIS_RESOURCES.emergency];
  const channels = all.map((r) => ({
    name: r.name,
    contact: r.contact,
    tel: telNumbers(r),
  }));
  const telCount = channels.reduce((n, r) => n + r.tel.length, 0);
  return ok(
    { resources: channels.length, tel_count: telCount, items: channels },
    {
      equiv_class: 'care',
      handle: ctx.handle,
      evidence: [{ field: 'tel_count', value: telCount }],
      confidence: 1,
    },
  );
}
