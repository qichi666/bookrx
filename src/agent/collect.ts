/**
 * 汇总与装配：把一串 StepOutcome 变成界面能读的结果。
 *
 * 单独拆出来，是因为"从信封里取书"和"决定跑什么"是两件事。
 * 混在 runtime 里，每次加一个输出字段都要动执行流程，改动风险会越滚越大。
 *
 * 这里的读取全部是**防御式**的：信封的 `data` 是 `unknown`，
 * 工具实现改了字段名，这里会拿到 undefined 而不是抛错。
 * 抛错会让整页白屏；拿到空值只是少显示一行——后者才是对的失败方式。
 *
 * 每个 `pick*` 都靠一个**只有该工具才会返回的字段**认领数据
 * （`minutes` / `queued` / `kind` / `swapped`），不靠结果顺序。
 * 靠顺序的话，哪天计划里调了步骤位置，面板就会静默串数据。
 */

import type {
  ActivitySummary,
  AgentBook,
  AgentClaim,
  CrisisSummary,
  PlanSummary,
  PlanWeekView,
  RecentBook,
  ReplanSummary,
  StallKind,
  StallSummary,
  StepOutcome,
  StepSpec,
} from './contracts.js';
import type { PartialAnswers } from './planner.js';

export interface ResolveInput {
  answers: PartialAnswers;
  /**
   * 写操作的确认。**只能来自界面按钮**；永远不从 `text` 里推断。
   * 缺省视为"没确认"，工具会返回 `rule_blocked`。
   */
  confirm?: { book_id: string; minutes: number } | undefined;
  now: number;
}

const STALL_KINDS: ReadonlySet<string> = new Set<StallKind>(['no_record', 'stalled', 'overloaded', 'on_track']);

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function dataOf(results: ReadonlyMap<string, StepOutcome>, stepId: string): Record<string, unknown> | null {
  const hit = results.get(stepId);
  if (hit === undefined || !hit.envelope.ok) return null;
  return isRecord(hit.envelope.data) ? hit.envelope.data : null;
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * 把打分出来的 `AgentBook` 转成排期用的条目形状。
 *
 * 只在这里转一次：`domain/plan.ts` 要的是 `WishItem`，而 `AgentBook` 不该
 * 长出一个"为排期准备"的字段——那会让结果卡和排期两个用途互相污染。
 * 缺时长就写 0，由 `planWeeks` 用中位估值兜底并在结果里标出来。
 */
function itemOf(b: Record<string, unknown>): Record<string, unknown> {
  const hours = num(b['est_reading_hours']);
  return {
    book_id: String(b['book_id'] ?? ''),
    title: String(b['title'] ?? ''),
    author: String(b['author'] ?? ''),
    hours: hours ?? 0,
    difficulty: 0,
    addedAt: 0,
    sortOrder: null,
    local: false,
  };
}

/**
 * 依赖解析：只能从 `depends_on` 指到的步骤取**该步骤的 data**。
 * 不允许"顺手看一眼别的步骤"——那会让计划校验失去意义。
 * 因此这里按 `dep` 取数、再按"谁产出给谁用"配对，不按步骤 id 硬编码。
 */
export function resolveStepArgs(
  step: StepSpec,
  results: ReadonlyMap<string, StepOutcome>,
  input: ResolveInput,
): Record<string, unknown> {
  const args: Record<string, unknown> = { ...step.args };
  if (step.tool === 'diagnose') {
    args['answers'] = input.answers;
    return args;
  }
  for (const dep of step.depends_on) {
    const outcome = results.get(dep);
    if (outcome === undefined || !outcome.envelope.ok) continue;
    const data = isRecord(outcome.envelope.data) ? outcome.envelope.data : null;
    if (data === null) continue;
    const from = outcome.tool;
    if (step.tool === 'score_books' && from === 'diagnose') {
      args['diagnosis'] = data['diagnosis'];
    } else if (step.tool === 'explain_choice' && from === 'score_books') {
      args['books'] = data['books'];
    } else if (step.tool === 'diagnose_stall') {
      if (from === 'recent_activity') {
        args['sessions'] = data['sessions'];
        args['days_since_last'] = data['days_since_last'] ?? null;
      } else if (from === 'reading_plan') {
        const weeks = Array.isArray(data['weeks']) ? data['weeks'] : [];
        const first = weeks.length > 0 && isRecord(weeks[0]) ? num(weeks[0]['hours']) : null;
        args['week1_hours'] = first ?? 0;
        args['overflow_count'] = num(data['overflow_count']) ?? 0;
        args['weekly_hours'] = num(data['weekly_hours']) ?? 0;
      }
    } else if (step.tool === 'replan') {
      if (from === 'reading_plan') {
        args['weeks'] = data['weeks'];
        args['overflow'] = data['overflow'];
        args['weekly_hours'] = data['weekly_hours'];
      } else if (from === 'score_books' && Array.isArray(data['books'])) {
        // 候补只从这次推荐里出：排期本身读的是用户存的队列，
        // 两个来源合起来才可能既有"排不下"又有"能顶替"。
        args['substitutes'] = data['books'].filter(isRecord).map(itemOf);
      }
    }
  }
  if (step.tool === 'log_progress') {
    // 写操作永远默认"没确认"：确认必须由人在界面上给出。
    args['confirm'] = input.confirm !== undefined;
    if (input.confirm !== undefined) {
      args['book_id'] = input.confirm.book_id;
      args['minutes'] = input.confirm.minutes;
    }
  }
  return args;
}

export function pickBooks(results: ReadonlyMap<string, StepOutcome>): AgentBook[] {
  for (const outcome of results.values()) {
    const data = isRecord(outcome.envelope.data) ? outcome.envelope.data : null;
    const raw = data?.['books'];
    if (!Array.isArray(raw)) continue;
    return raw.filter(isRecord).map((b) => ({
      book_id: String(b['book_id'] ?? ''),
      title: String(b['title'] ?? ''),
      author: String(b['author'] ?? ''),
      score_bp: num(b['score_bp']) ?? 0,
      primary_hit: num(b['primary_hit']) ?? 0,
      tier: String(b['tier'] ?? 'explore'),
      est_reading_hours: num(b['est_reading_hours']),
    }));
  }
  return [];
}

export function pickClaims(results: ReadonlyMap<string, StepOutcome>): AgentClaim[] {
  for (const outcome of results.values()) {
    const data = isRecord(outcome.envelope.data) ? outcome.envelope.data : null;
    const raw = data?.['claims'];
    if (!Array.isArray(raw)) continue;
    return raw.filter(isRecord).map((c) => ({
      claim_id: String(c['claim_id'] ?? ''),
      book_id: String(c['book_id'] ?? ''),
      field: String(c['field'] ?? ''),
      value: typeof c['value'] === 'number' || typeof c['value'] === 'string' ? c['value'] : '',
      text: String(c['text'] ?? ''),
    }));
  }
  return [];
}

export function pickCrisis(results: ReadonlyMap<string, StepOutcome>): CrisisSummary | null {
  for (const outcome of results.values()) {
    const data = isRecord(outcome.envelope.data) ? outcome.envelope.data : null;
    if (data === null || typeof data['tel_count'] !== 'number') continue;
    const rawChannels = Array.isArray(data['items']) ? data['items'] : [];
    return {
      resources: num(data['resources']) ?? 0,
      tel_count: data['tel_count'],
      channels: rawChannels.filter(isRecord).map((c) => ({
        name: String(c['name'] ?? ''),
        contact: String(c['contact'] ?? ''),
        tel: Array.isArray(c['tel']) ? c['tel'].filter((t): t is string => typeof t === 'string') : [],
      })),
    };
  }
  return null;
}

export function pickActivity(results: ReadonlyMap<string, StepOutcome>): ActivitySummary | null {
  for (const outcome of results.values()) {
    const data = isRecord(outcome.envelope.data) ? outcome.envelope.data : null;
    // `minutes` 是 activity 独有的字段：只认 sessions 会把卡点诊断的数据也读进来
    if (data === null || typeof data['sessions'] !== 'number' || typeof data['minutes'] !== 'number') continue;
    const raw = Array.isArray(data['recent_books']) ? data['recent_books'] : [];
    return {
      sessions: data['sessions'],
      minutes: data['minutes'],
      last_day: typeof data['last_day'] === 'string' ? data['last_day'] : null,
      days_since_last: num(data['days_since_last']),
      recent_books: raw.filter(isRecord).map(
        (b): RecentBook => ({ book_id: String(b['book_id'] ?? ''), title: String(b['title'] ?? '') }),
      ),
    };
  }
  return null;
}

function viewWeeks(raw: unknown): PlanWeekView[] {
  if (!Array.isArray(raw)) return [];
  const out: PlanWeekView[] = [];
  for (const w of raw) {
    if (!isRecord(w) || typeof w['week'] !== 'number') continue;
    const items = Array.isArray(w['items']) ? w['items'].filter(isRecord) : [];
    out.push({
      week: w['week'],
      hours: num(w['hours']) ?? 0,
      titles: items.map((i) => String(i['title'] ?? '')).filter((t) => t.length > 0),
    });
  }
  return out;
}

export function pickPlan(results: ReadonlyMap<string, StepOutcome>): PlanSummary | null {
  for (const outcome of results.values()) {
    const data = isRecord(outcome.envelope.data) ? outcome.envelope.data : null;
    // `queued` 是 reading_plan 独有的：replan 也返回 weeks，靠它区分两个信封
    if (data === null || typeof data['queued'] !== 'number' || !Array.isArray(data['weeks'])) continue;
    return {
      weeks: viewWeeks(data['weeks']),
      total_hours: num(data['total_hours']) ?? 0,
      overflow: num(data['overflow_count']) ?? 0,
      estimated: num(data['estimated_count']) ?? 0,
      queued: data['queued'],
    };
  }
  return null;
}

export function pickStall(results: ReadonlyMap<string, StepOutcome>): StallSummary | null {
  for (const outcome of results.values()) {
    const data = isRecord(outcome.envelope.data) ? outcome.envelope.data : null;
    if (data === null || typeof data['kind'] !== 'string' || !STALL_KINDS.has(data['kind'])) continue;
    return { kind: data['kind'] as StallKind, reason: String(data['reason'] ?? '') };
  }
  return null;
}

export function pickReplan(results: ReadonlyMap<string, StepOutcome>): ReplanSummary | null {
  for (const outcome of results.values()) {
    const data = isRecord(outcome.envelope.data) ? outcome.envelope.data : null;
    if (data === null || typeof data['swapped'] !== 'number' || !Array.isArray(data['weeks'])) continue;
    return {
      swapped: data['swapped'],
      note: String(data['note'] ?? ''),
      first_title: String(data['first_title'] ?? ''),
      weeks: viewWeeks(data['weeks']),
    };
  }
  return null;
}

/** 写操作成功时的一句话：只陈述"记下了多少"，不加任何评价。 */
export function pickLog(results: ReadonlyMap<string, StepOutcome>): { minutes: number } | null {
  for (const outcome of results.values()) {
    if (outcome.tool !== 'log_progress' || !outcome.envelope.ok) continue;
    const data = isRecord(outcome.envelope.data) ? outcome.envelope.data : null;
    const minutes = num(data?.['minutes']);
    if (minutes !== null) return { minutes };
  }
  return null;
}
