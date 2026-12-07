/**
 * 工具注册表：白名单、确认、计时、错误归一。
 *
 * 这个文件**不认识任何业务**：它不知道七因子、不知道危机资源、不知道 IndexedDB。
 * 三条能力分别落在 `tool-care.ts` / `tool-score.ts` / `tool-record.ts`，
 * 领域依赖只出现在那三张卡里。于是"判断层只有一个入口"这件事变成可检查的：
 * `tools/agent-audit.mjs` 只允许那三张卡 import `@/domain` / `@/engine` / `@/storage`。
 *
 * 所有调用必须走 `invoke()`。直接拿 `SPECS` 去调 `run()` 会绕过三道检查
 * （白名单、确认、错误归一），而绕过之后一切照常工作——这是最危险的那种漏洞。
 */

import { fail } from './envelope.js';
import { crisisResources } from './tool-care.js';
import { diagnose, explainChoice, scoreBooks } from './tool-score.js';
import { logProgress, recentActivity } from './tool-record.js';
import { diagnoseStall, readingPlan, replanTool } from './tool-plan.js';
import { TOOL_META } from './tool-meta.js';
import type { Envelope, ToolName } from './contracts.js';
import type { ToolContext, ToolSpec } from './types.js';

export { detectCrisis } from './tool-care.js';
export type { ToolContext, ToolSpec } from './types.js';

const IMPL: ReadonlyMap<ToolName, ToolSpec['run']> = new Map<ToolName, ToolSpec['run']>([
  ['crisis_resources', crisisResources],
  ['diagnose', diagnose],
  ['score_books', scoreBooks],
  ['explain_choice', explainChoice],
  ['recent_activity', recentActivity],
  ['log_progress', logProgress],
  ['reading_plan', readingPlan],
  ['diagnose_stall', diagnoseStall],
  ['replan', replanTool],
]);

const SPEC_LIST: readonly ToolSpec[] = TOOL_META.map((m) => {
  const run = IMPL.get(m.name);
  if (run === undefined) throw new Error(`工具元数据与实现脱节：${m.name} 没有实现`);
  return { ...m, run };
});

export const SPECS: ReadonlyMap<ToolName, ToolSpec> = new Map(SPEC_LIST.map((s) => [s.name, s]));

export const TOOL_NAMES: readonly ToolName[] = SPEC_LIST.map((s) => s.name);

/** 白名单判定。未注册的名字一律拒绝，不做模糊匹配、不做"猜一个相近的"。 */
export function isToolName(name: string): name is ToolName {
  return SPECS.has(name as ToolName);
}

/** 降级判定：同名字，或 fallback 存在且同类。其余一律拒绝。 */
export function canDegrade(from: ToolName, to: ToolName | null): boolean {
  if (to === null) return false;
  const a = SPECS.get(from);
  const b = SPECS.get(to);
  if (a === undefined || b === undefined) return false;
  return a.fallback === to && a.equiv_class === b.equiv_class;
}

/**
 * 失败时可替换的同类工具，从注册表读，不另写一张表。
 * 现在六个工具的 `fallback` 都是 null（没有两个工具属于同一等价类）。
 * 这不是遗漏：降级能力在，但没有同类第二选择时**不许硬凑**——
 * 打分失败退回去问用户，用户会以为是自己没说清。
 */
export function fallbackOf(tool: ToolName): ToolName | null {
  return SPECS.get(tool)?.fallback ?? null;
}

export async function invoke(name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<Envelope> {
  if (!isToolName(name)) {
    return fail(
      'arg_error',
      `未注册的工具：${name}`,
      `白名单里只有 ${TOOL_NAMES.join(' / ')}；不要临场发明工具`,
      'record',
      ctx.handle,
    );
  }
  const spec = SPECS.get(name);
  if (spec === undefined) {
    return fail('arg_error', `未注册的工具：${name}`, '同上', 'record', ctx.handle);
  }
  if (spec.requires_confirmation && args['confirm'] !== true) {
    return fail('rule_blocked', `${name} 是写操作，需要确认`, spec.error_hint, spec.equiv_class, ctx.handle);
  }
  const t0 = Date.now();
  try {
    const env = await spec.run(args, ctx);
    return { ...env, cost_ms: Math.max(0, Date.now() - t0), handle: ctx.handle };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      ...fail('tool_error', `${name} 执行失败：${msg}`, spec.error_hint, spec.equiv_class, ctx.handle),
      cost_ms: Math.max(0, Date.now() - t0),
    };
  }
}
