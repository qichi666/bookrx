/**
 * 运行时：把计划跑完，并把"发生了什么"写成事件流。
 *
 * 顺序写死，不能由计划调整：
 *   ① 危机闸门 → ② 生成计划 → ③ 校验计划 → ④ 逐步骤执行 → ⑤ 汇总 → ⑥ 落事件
 *
 * 第 ① 步刻意放在 planner **之前**：危机信号不是"计划里的一个分支"，
 * 而是"不许进入规划"的前置闸门。做成分支的话，任何一次 plan 写错、
 * 工具降级、步骤超限，都可能让推荐先跑出来；做成闸门就只有一条路。
 *
 * 失败处理只有两级，且降级只允许同类：
 *   工具报错 → 有同类 fallback 就换一次（记 degraded）→ 没有就标 partial 继续。
 * 不做"整盘重规划"：一次 run 只有三步，重规划的收益抵不过它带来的不确定性
 * （同一输入两次不同路径，就没法比对，也就没法说"可复现"）。
 */

import {
  AGENT_SCHEMA_VERSION,
  MAX_STEPS,
  type AgentEvent,
  type AgentInput,
  type AgentOutput,
  type AgentPlan,
  type AgentRun,
  type EventType,
  type RunStatus,
  type StepOutcome,
  type ToolName,
} from './contracts.js';
import { classifyIntent, planFor, validatePlan, type PartialAnswers } from './planner.js';
import { canDegrade, detectCrisis, fallbackOf, invoke, type ToolContext } from './tools.js';
import { appendRun, loadPref, loadSession, savePref, saveSession, snapshotId } from './state.js';
import { noteFor } from './note.js';
import {
  pickActivity,
  pickBooks,
  pickClaims,
  pickCrisis,
  pickLog,
  pickPlan,
  pickReplan,
  pickStall,
  resolveStepArgs,
} from './collect.js';

export { resolveStepArgs } from './collect.js';

export interface RunOptions {
  /** 注入时钟：测试要能固定 `run_id` 与事件时间戳 */
  now?: () => number;
}

export async function runAgent(input: AgentInput, opts: RunOptions = {}): Promise<AgentRun> {
  const now = opts.now ?? Date.now;
  const startedAt = now();
  const events: AgentEvent[] = [];
  let seq = 0;
  const emit = (
    type: EventType,
    detail: string,
    extra: Partial<Pick<AgentEvent, 'step_id' | 'tool' | 'ok' | 'error_code' | 'latency_ms'>> = {},
  ): void => {
    events.push({
      seq,
      at: now(),
      type,
      step_id: extra.step_id ?? null,
      tool: extra.tool ?? null,
      ok: extra.ok ?? null,
      error_code: extra.error_code ?? null,
      latency_ms: extra.latency_ms ?? null,
      detail,
    });
    seq += 1;
  };

  const session = loadSession(now());
  const pref = loadPref();
  const handle: string = session.handle;
  // `now` 显式交给工具：卡点诊断要判"几天没读了"，它必须读同一个时钟，
  // 否则测试里固定了时间，工具那边还在读真实时间。
  const ctx: ToolContext = { handle, now: startedAt };
  const results = new Map<string, StepOutcome>();

  let status: RunStatus = 'ok';
  let plan: AgentPlan;
  const output: AgentOutput = {
    books: [],
    claims: [],
    clarify: null,
    crisis: null,
    activity: null,
    plan: null,
    stall: null,
    replan: null,
    note: '',
  };

  /* ① 危机闸门 —— 在规划之前，计划与工具都碰不到它 */
  if (detectCrisis(input.text)) {
    emit('gate', '命中危机信号：跳过规划，本次不产出任何书目');
    plan = { intent: 'crisis', steps: [{ id: 'care', tool: 'crisis_resources', args: {}, depends_on: [] }], clarify: null };
    const env = await invoke('crisis_resources', {}, ctx);
    results.set('care', { step_id: 'care', tool: 'crisis_resources', envelope: env });
    emit('step_end', env.ok ? '援助资源已就绪' : '援助资源读取失败', {
      step_id: 'care',
      tool: 'crisis_resources',
      ok: env.ok,
      error_code: env.error?.code ?? null,
      latency_ms: env.cost_ms,
    });
    output.crisis = pickCrisis(results);
    status = env.ok ? 'ok' : 'failed';
    output.note = noteFor(status, 'crisis', null, 0);
    emit('done', `status=${status}`);
    return finish({ startedAt, intent: 'crisis', plan, results, events, status, output, handle, answers: session.answers, pref, now });
  }

  /* ② 计划 */
  const answerSet: PartialAnswers = { ...session.answers, ...(input.answers ?? {}) };
  const intent = classifyIntent(input.text);
  plan = planFor(intent, answerSet, session.rounds, input.text);
  emit('plan', `意图=${intent}，计划 ${plan.steps.length} 步${plan.clarify === null ? '' : '，先澄清'}`);

  /* ③ 校验：不合法就不许跑，宁可 failed 也不跑一个来路不明的计划 */
  const check = validatePlan(plan);
  if (!check.ok) {
    emit('done', `计划不合法：${check.problems.join('；')}`);
    status = 'failed';
    output.note = noteFor('failed', intent, null, 0);
    return finish({ startedAt, intent, plan, results, events, status, output, handle, answers: answerSet, pref, now });
  }

  /* ④ 澄清：停在等待，不往下跑 */
  if (plan.clarify !== null) {
    saveSession({ ...session, rounds: session.rounds + 1, answers: answerSet });
    output.clarify = plan.clarify;
    output.note = noteFor('awaiting_input', intent, plan.clarify, 0);
    emit('awaiting', `等待用户回答第 ${session.rounds + 1} 轮：${plan.clarify.dimension}`);
    status = 'awaiting_input';
    return finish({ startedAt, intent, plan, results, events, status, output, handle, answers: answerSet, pref, now });
  }

  if (plan.steps.length === 0) {
    emit('done', '澄清轮数已用尽，仍缺关键信息');
    status = 'failed';
    output.note = noteFor('failed', intent, null, 0);
    return finish({ startedAt, intent, plan, results, events, status, output, handle, answers: answerSet, pref, now });
  }

  /* ⑤ 逐步骤执行 */
  let sawFailure = false;
  let sawRuleBlocked = false;
  for (const step of plan.steps.slice(0, MAX_STEPS)) {
    const args = resolveStepArgs(step, results, { answers: answerSet, confirm: input.confirm, now: startedAt });
    emit('step_start', `开始 ${step.tool}`, { step_id: step.id, tool: step.tool });

    let env = await invoke(step.tool, args, ctx);
    let used: ToolName = step.tool;
    const fb = fallbackOf(step.tool);
    if (!env.ok && canDegrade(step.tool, fb)) {
      env = await invoke(String(fb), args, ctx);
      used = fb ?? step.tool;
      emit('step_end', `失败后降级到同类工具 ${String(fb)}`, {
        step_id: step.id,
        tool: used,
        ok: env.ok,
        error_code: env.error?.code ?? null,
        latency_ms: env.cost_ms,
      });
    } else {
      emit('step_end', env.ok ? '完成' : `失败：${env.error?.message ?? '未知'}`, {
        step_id: step.id,
        tool: used,
        ok: env.ok,
        error_code: env.error?.code ?? null,
        latency_ms: env.cost_ms,
      });
    }

    if (!env.ok) {
      if (env.error?.code === 'rule_blocked') sawRuleBlocked = true;
      else sawFailure = true;
    }
    results.set(step.id, { step_id: step.id, tool: used, envelope: env });
  }

  /* ⑥ 汇总 */
  output.books = pickBooks(results);
  output.claims = pickClaims(results);
  output.activity = pickActivity(results);
  output.plan = pickPlan(results);
  output.stall = pickStall(results);
  output.replan = pickReplan(results);
  output.crisis = null;

  if (sawRuleBlocked) status = 'awaiting_confirm';
  else if (sawFailure) status = output.books.length > 0 ? 'partial' : 'failed';
  else status = 'ok';
  output.note = noteFor(status, intent, null, output.books.length, output.stall);

  // 写操作跑成了，就直说记了多少。这句话不能由 `noteFor` 猜——
  // 它需要的是这一次的真实返回值，不是意图。
  const logged = pickLog(results);
  if (logged !== null && status === 'ok') output.note = `已记下 ${logged.minutes} 分钟，写进本机了。`;

  // 不变量：危机路径下书目必须为空。写成运行时断言而不是注释，改坏了测试能抓到。
  if (intent === 'crisis' && output.books.length > 0) {
    throw new Error('不变量被破坏：危机路径产出了书目');
  }

  saveSession({ ...session, answers: answerSet });
  savePref({ ...pref, updated_at: now(), last_intent: intent });
  emit('done', `status=${status}，书目 ${output.books.length} 本`);
  return finish({ startedAt, intent, plan, results, events, status, output, handle, answers: answerSet, pref, now });
}

interface FinishArgs {
  startedAt: number;
  intent: AgentPlan['intent'];
  plan: AgentPlan;
  results: ReadonlyMap<string, StepOutcome>;
  events: AgentEvent[];
  status: RunStatus;
  output: AgentOutput;
  handle: string;
  answers: PartialAnswers;
  pref: ReturnType<typeof loadPref>;
  now: () => number;
}

function finish(a: FinishArgs): AgentRun {
  const run: AgentRun = {
    run_id: `run_${a.startedAt}`,
    snapshot_id: snapshotId(a.answers, a.pref),
    intent: a.intent,
    plan: a.plan,
    steps: [...a.results.values()],
    events: a.events,
    status: a.status,
    output: a.output,
    handle: a.handle,
  };
  appendRun(run);
  return run;
}

/**
 * 导出 trace：结构化、带版本号、可直接丢进任何 OTel / 评测工具。
 * 只导出本机事件，不上报——与项目的"零上报"一致。
 */
export function exportTrace(run: AgentRun): string {
  return JSON.stringify(
    {
      schema_version: AGENT_SCHEMA_VERSION,
      run_id: run.run_id,
      snapshot_id: run.snapshot_id,
      intent: run.intent,
      status: run.status,
      handle: run.handle,
      plan: run.plan.steps.map((s) => ({ id: s.id, tool: s.tool, depends_on: s.depends_on })),
      steps: run.steps.map((s) => ({
        step_id: s.step_id,
        tool: s.tool,
        ok: s.envelope.ok,
        error_code: s.envelope.error?.code ?? null,
        cost_ms: s.envelope.cost_ms,
        evidence_count: s.envelope.evidence.length,
      })),
      events: run.events,
      output: {
        books: run.output.books.map((b) => b.book_id),
        claims: run.output.claims.length,
        crisis: run.output.crisis,
        activity: run.output.activity,
        // 排期与卡点只记结论，不记整份 weeks：trace 是给人核对"判断依据"的，
        // 不是想读队列的副本
        plan: run.output.plan === null
          ? null
          : {
              queued: run.output.plan.queued,
              total_hours: run.output.plan.total_hours,
              overflow: run.output.plan.overflow,
            },
        stall: run.output.stall,
        replan: run.output.replan === null
          ? null
          : { swapped: run.output.replan.swapped, first_title: run.output.replan.first_title },
      },
    },
    null,
    2,
  );
}
