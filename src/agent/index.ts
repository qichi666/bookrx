/**
 * Agent 层唯一对外入口。视图层只从这里进，不直接摸 runtime / tools / state。
 *
 * 对外只暴露四件事：
 *   ① 跑一次      `runAgent`
 *   ② 看它做了什么 `exportTrace` / `listRuns`
 *   ③ 清掉记忆     `clearAgentState`
 *   ④ 契约类型     `AgentRun` 等
 *
 * `invoke` / `canDegrade` / `validatePlan` 也导出，是为了让门禁与单测能直接断言边界，
 * 而不是让视图去调它们——它们不属于界面层的能力。
 */

export { runAgent, exportTrace, resolveStepArgs, type RunOptions } from './runtime.js';
export { classifyIntent, clarifyFor, parseMinutes, planFor, validatePlan, type PartialAnswers, type PlanCheck } from './planner.js';
export { canDegrade, detectCrisis, fallbackOf, invoke, isToolName, SPECS, TOOL_NAMES, type ToolContext, type ToolSpec } from './tools.js';
export { TOOL_META, type ToolMeta } from './tool-meta.js';
export {
  clearAgentState,
  clearRuns,
  listRuns,
  loadPref,
  loadSession,
  resetAgentMemory,
  saveSession,
  snapshotId,
  type AgentPref,
  type AgentSession,
} from './state.js';
export {
  AGENT_SCHEMA_VERSION,
  CLARIFY_MAX_ROUNDS,
  MAX_STEPS,
  type ActivitySummary,
  type AgentAnswers,
  type AgentBook,
  type AgentClaim,
  type AgentErrorCode,
  type AgentEvent,
  type AgentInput,
  type AgentIntent,
  type AgentOutput,
  type AgentPlan,
  type AgentRun,
  type ClarifyOption,
  type CrisisChannel,
  type ClarifyPrompt,
  type CrisisSummary,
  type Envelope,
  type EquivClass,
  type Evidence,
  type EventType,
  type PlanSummary,
  type PlanWeekView,
  type RecentBook,
  type ReplanSummary,
  type RunStatus,
  type StallKind,
  type StallSummary,
  type StepOutcome,
  type StepSpec,
  type ToolError,
  type ToolName,
} from './contracts.js';
