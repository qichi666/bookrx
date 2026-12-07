/**
 * 工具层的共享类型：信封之外的"工具自己长什么样"。
 *
 * 放在单独文件里是为了断开环形依赖：
 * `tools.ts`（注册表）要 import 三张能力卡，能力卡又要用 `ToolContext` 类型。
 * 若 `ToolContext` 定义在 `tools.ts` 里，就成了 tools → 能力卡 → tools 的环。
 */

import type { Envelope, EquivClass, ToolName } from './contracts.js';

export interface ToolContext {
  /** 由 runtime 发，工具原样带回信封。显式传递，不靠全局 */
  handle: string;
  /**
   * "现在几点"由调用方给，工具自己不读时钟。
   * 需要判断"几天没读了"的地方（卡点诊断）必须能被固定住，
   * 否则同一次 run 在测试里两天跑出两个结论，比不测更糟。
   * 缺省时工具退回 `Date.now()`——生产路径由 runtime 注入，永远不是缺省值。
   */
  now?: number;
}

export interface ToolSpec {
  name: ToolName;
  equiv_class: EquivClass;
  /** 什么时候该调它。写给自己看的，也是写给下一个接手的模型看的 */
  when_to_use: string;
  /** 失败时下一手该干什么。只写动作，不写堆栈 */
  error_hint: string;
  /** 写操作必须是 true：没有明确确认就不执行 */
  requires_confirmation: boolean;
  /**
   * 失败时可替换的**同类**工具。跨类降级会静默改变语义
   * （打分失败退回去问用户，用户会以为是自己没说清）。
   */
  fallback: ToolName | null;
  run: (args: Record<string, unknown>, ctx: ToolContext) => Envelope | Promise<Envelope>;
}
