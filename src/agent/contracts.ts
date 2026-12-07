/**
 * Agent 层契约。
 *
 * 这一层的存在理由是**把"谁来决策"和"谁来判定"分开**：
 * 判定（合规、打分、分档、排期）仍然由 `domain/` 的纯函数做，
 * Agent 只负责"先做什么、再做什么、要不要先问一句、做完怎么讲回来"。
 *
 * 因此本文件里没有任何业务规则，只有"跑一次"的形状：
 * 计划（steps）、工具返回（Envelope）、事件（AgentEvent）、结果（AgentRun）。
 *
 * 三个数字是硬上限，不是建议值：
 * - `MAX_STEPS`：一次 run 最多 6 步。防止"为了显得智能而多跑几步"。
 * - `CLARIFY_MAX_ROUNDS`：最多问 2 轮。问不到就直接用默认值往下走。
 * - `AGENT_SCHEMA_VERSION`：事件与信封的版本号，进 trace，跨版本可比。
 */

import type { QuizAnswers } from '@/engine/diagnose.js';

export const AGENT_SCHEMA_VERSION = 1;
export const MAX_STEPS = 6;
export const CLARIFY_MAX_ROUNDS = 2;

/**
 * 意图是**闭集**。不是"模型想干什么"，而是"我们承认有哪几种活"。
 * 闭集才能穷举测试；开放意图集在没有人评测的情况下等于没有意图。
 */
export type AgentIntent = 'crisis' | 'recommend' | 'progress' | 'log_progress' | 'replan';

/** 工具名同样是闭集：没注册的名字一律拒绝，不做"猜一个相近的"。 */
export type ToolName =
  | 'crisis_resources'
  | 'diagnose'
  | 'score_books'
  | 'explain_choice'
  | 'recent_activity'
  | 'log_progress'
  | 'reading_plan'
  | 'diagnose_stall'
  | 'replan';

/**
 * 等价类：失败降级只允许在**同类**之间发生。
 * 跨类降级（比如打分失败就退回去问用户）会静默改变语义，属于越权。
 */
export type EquivClass = 'care' | 'diagnose' | 'score' | 'explain' | 'record' | 'plan';

/** 四类错误码，与 trace 的归因字段同一套，不另起一套名字。 */
export type AgentErrorCode = 'tool_error' | 'arg_error' | 'rule_blocked' | 'model_timeout';

/** 一条可核对的证据。`field` 必须是工具返回里真实存在的字段名。 */
export interface Evidence {
  book_id?: string;
  field: string;
  value: number | string;
}

export interface ToolError {
  code: AgentErrorCode;
  message: string;
  /** 给"下一个读者"（人或模型）的可操作提示，不回传堆栈 */
  hint: string;
}

/**
 * 统一信封。所有工具、所有出口都共用这一种形状。
 * 前端、断言、trace 都读它，不做二次解析——否则每加一个工具就多一种返回格式。
 */
export interface Envelope<T = unknown> {
  ok: boolean;
  data: T | null;
  evidence: Evidence[];
  confidence: number;
  cost_ms: number;
  equiv_class: EquivClass;
  schema_version: number;
  /** 需要跨调用保存状态时返回，由后续步骤原样带上（不藏进全局） */
  handle: string | null;
  error: ToolError | null;
}

export interface StepSpec {
  id: string;
  tool: ToolName;
  args: Record<string, unknown>;
  /** 只能指向本计划里**更早**的步骤，用来表达"这一步依赖那一步的产出" */
  depends_on: string[];
}

export interface ClarifyOption {
  value: string;
  label: string;
}

/** 澄清只问两件事：缺域问域，缺标签问标签。不问开放题。 */
export interface ClarifyPrompt {
  dimension: 'domain' | 'tags';
  question: string;
  options: ClarifyOption[];
}

export interface AgentPlan {
  intent: AgentIntent;
  steps: StepSpec[];
  /** 非空 ⇒ 这次 run 会停在等待用户选择的状态，不往下跑 */
  clarify: ClarifyPrompt | null;
}

export type EventType = 'gate' | 'plan' | 'step_start' | 'step_end' | 'awaiting' | 'done';

/**
 * 事件是**唯一真源**：界面读它、trace 导它、评测断言它。
 * 三处各自维护一份状态，就一定会出现"界面说有、trace 说没有"。
 */
export interface AgentEvent {
  seq: number;
  at: number;
  type: EventType;
  step_id: string | null;
  tool: ToolName | null;
  ok: boolean | null;
  error_code: AgentErrorCode | null;
  latency_ms: number | null;
  detail: string;
}

export interface StepOutcome {
  step_id: string;
  tool: ToolName;
  envelope: Envelope;
}

export type RunStatus = 'ok' | 'awaiting_input' | 'awaiting_confirm' | 'partial' | 'failed';

/**
 * 界面层用的答案类型。契约文件已经 import 了 `QuizAnswers` 的类型，
 * 在这里转出一个别名，视图就不必为了一个类型去 import 引擎。
 */
export type AgentAnswers = Partial<QuizAnswers>;

/** 一次 run 的输入。`answers` 可以不完整——不完整的部分交给澄清。 */
export interface AgentInput {
  text: string;
  answers?: AgentAnswers;
  /**
   * 写操作的明确确认。**只能由界面上的按钮产生**，
   * 不许从 `text` 里推断"用户应该同意了吧"。
   */
  confirm?: { book_id: string; minutes: number };
}

/** 结果卡要的书目字段：只放这一层真的用得上的，不把整个 `Book` 甩出去。 */
export interface AgentBook {
  book_id: string;
  title: string;
  author: string;
  score_bp: number;
  primary_hit: number;
  /** 三档。取自 `tierOf`，本层不重算阈值 */
  tier: string;
  est_reading_hours: number | null;
}

/** 一句结论 + 它挂在哪条证据上。挂不上证据的结论不许出现在结果里。 */
export interface AgentClaim {
  claim_id: string;
  book_id: string;
  field: string;
  value: number | string;
  text: string;
}

export interface CrisisChannel {
  name: string;
  contact: string;
  tel: string[];
}

export interface CrisisSummary {
  resources: number;
  tel_count: number;
  /** 号码在信封里，界面才不用自己再去读一次数据文件（读两次就会出现两套口径） */
  channels: CrisisChannel[];
}

export interface RecentBook {
  book_id: string;
  title: string;
}

export interface ActivitySummary {
  sessions: number;
  minutes: number;
  /** 最后一条记录的日期（`YYYY-MM-DD`），没读过是 null */
  last_day: string | null;
  days_since_last: number | null;
  /**
   * 最近读过的几本。存在的理由只有一个：写操作要确认时，
   * 界面得有个**真实存在的**书目可选，不能让用户手填 book_id。
   */
  recent_books: RecentBook[];
}

/** 排期里的一周。只带展示需要的字段，不把整本 `Book` 塞进结果。 */
export interface PlanWeekView {
  week: number;
  hours: number;
  titles: string[];
}

export interface PlanSummary {
  weeks: PlanWeekView[];
  total_hours: number;
  /** 四周窗口装不下的书数。>0 说明这个排期本身已经超载 */
  overflow: number;
  estimated: number;
  /** 想读队列里有几本。0 说明还没存过书，排期是空的——界面要能分清"空"与"排好了" */
  queued: number;
}

export type StallKind = 'no_record' | 'stalled' | 'overloaded' | 'on_track';

export interface StallSummary {
  kind: StallKind;
  reason: string;
}

export interface ReplanSummary {
  swapped: number;
  note: string;
  /** 重排后第一周第一本，用来证明"首选没变" */
  first_title: string;
  /** 重排后的四周，与 `plan` 同形状，界面两块能直接对照 */
  weeks: PlanWeekView[];
}

export interface AgentOutput {
  books: AgentBook[];
  claims: AgentClaim[];
  clarify: ClarifyPrompt | null;
  crisis: CrisisSummary | null;
  activity: ActivitySummary | null;
  plan: PlanSummary | null;
  stall: StallSummary | null;
  replan: ReplanSummary | null;
  /** 给界面的一句话交代。不承诺效果，只说明这次做了什么、没做什么 */
  note: string;
}

export interface AgentRun {
  run_id: string;
  /** 冻结输入 + 冻结偏好版本得到的指纹：同指纹 = 同结果 */
  snapshot_id: string;
  intent: AgentIntent;
  plan: AgentPlan;
  steps: StepOutcome[];
  events: AgentEvent[];
  status: RunStatus;
  output: AgentOutput;
  handle: string;
}
