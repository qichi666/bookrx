/**
 * 能力卡 · 排期（plan）
 *
 * 三个工具构成一条闭环：排期 → 卡点 → 重排。
 *
 * 为什么它们值得单独成卡：`planWeeks` 与 `log_progress` 早就有了，
 * 但"排了计划之后读不动"这件事没有闭环——记录只用来显示，
 * 不用来改变下一步。于是本产品最核心的承诺（读得下去）缺了反馈回路。
 *
 * 三条边界：
 *  ① 判断全部交给 `domain/plan.ts` 与 `domain/stall.ts` 的纯函数，本卡只做
 *     "取数据、转形状、挂证据"，一行阈值都不在这里写；
 *  ② 排期读的是**用户真实存下的想读队列**，不是这次推荐的 5 本——
 *     推荐会随一句描述而变，排队是用户自己定的，不能混为一谈；
 *  ③ 重排**不动首推**（由 domain 里的不变量保证），并且只建议、不写库：
 *     想读队列与周额度都不在这里落盘。
 */

import { SEED_BOOKS } from '@/data/catalog.js';
import { planWeeks, type PlanWeek } from '@/domain/plan.js';
import { classifyStall, replan as replanPlan } from '@/domain/stall.js';
import { buildWishlist, type WishItem } from '@/domain/wishlist.js';
import { listBooks, listShelf } from '@/storage/db.js';
import { readWeeklyHours } from '@/storage/plan-prefs.js';
import { ok, fail } from './envelope.js';
import { isRecord } from './guards.js';
import type { Envelope } from './contracts.js';
import type { ToolContext } from './types.js';

const WEEK_COUNT = 4;
const UNTITLED = '未命名书目';

/** 从 `unknown` 里读出一个 WishItem。缺 id 直接判无效——没有 id 的条目排不进任何一周。 */
function asWishItem(v: unknown): WishItem | null {
  if (!isRecord(v)) return null;
  const id = v['book_id'];
  if (typeof id !== 'string' || id.length === 0) return null;
  return {
    book_id: id,
    title: typeof v['title'] === 'string' ? v['title'] : '',
    author: typeof v['author'] === 'string' ? v['author'] : '',
    hours: typeof v['hours'] === 'number' && v['hours'] > 0 ? v['hours'] : 0,
    difficulty: typeof v['difficulty'] === 'number' ? v['difficulty'] : 0,
    addedAt: typeof v['addedAt'] === 'number' ? v['addedAt'] : 0,
    sortOrder: typeof v['sortOrder'] === 'number' ? v['sortOrder'] : null,
    local: v['local'] === true,
  };
}

function asItems(v: unknown): WishItem[] | null {
  if (!Array.isArray(v)) return null;
  const out: WishItem[] = [];
  for (const raw of v) {
    const it = asWishItem(raw);
    if (it === null) return null;
    out.push(it);
  }
  return out;
}

/** 上游排期要能被原样读回来；读不回来就报 arg_error，不猜一个形状。 */
function asWeeks(v: unknown): PlanWeek[] | null {
  if (!Array.isArray(v) || v.length === 0) return null;
  const out: PlanWeek[] = [];
  for (const w of v) {
    if (!isRecord(w) || typeof w['week'] !== 'number') return null;
    const items = asItems(w['items'] ?? []);
    if (items === null) return null;
    out.push({ week: w['week'], hours: typeof w['hours'] === 'number' ? w['hours'] : 0, items });
  }
  return out;
}

export async function readingPlan(_args: Record<string, unknown>, ctx: ToolContext): Promise<Envelope> {
  const weekly = readWeeklyHours();
  let items: WishItem[];
  try {
    const [shelf, books] = await Promise.all([listShelf(), listBooks()]);
    items = buildWishlist(shelf, SEED_BOOKS, books.map((b) => b.book_id));
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return fail('tool_error', `读取想读队列失败：${msg}`, '先打开一次书架页确认本机库可用，再回来排期', 'plan', ctx.handle);
  }
  const p = planWeeks(items, weekly, WEEK_COUNT);
  return ok(
    {
      weeks: p.weeks,
      total_hours: p.total_hours,
      overflow_count: p.overflow.length,
      overflow: p.overflow,
      estimated_count: p.estimated_count,
      weekly_hours: weekly,
      queued: items.length,
    },
    {
      equiv_class: 'plan',
      handle: ctx.handle,
      evidence: [
        { field: 'weeks', value: p.weeks.length },
        { field: 'total_hours', value: p.total_hours },
        { field: 'weekly_hours', value: weekly },
      ],
      confidence: 1,
    },
  );
}

/** 需要几个数字才能判：缺任何一个都说明上游没跑，不该用默认值猜。 */
function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function diagnoseStall(args: Record<string, unknown>, ctx: ToolContext): Envelope {
  const sessions = num(args['sessions']);
  const week1 = num(args['week1_hours']);
  const weekly = num(args['weekly_hours']);
  const overflow = num(args['overflow_count']);
  const days = args['days_since_last'];
  if (sessions === null || week1 === null || weekly === null || overflow === null ||
    (days !== null && days !== undefined && typeof days !== 'number')) {
    return fail(
      'arg_error',
      'diagnose_stall 需要 sessions / days_since_last / week1_hours / weekly_hours / overflow_count',
      '按 depends_on 从 recent_activity 与 reading_plan 取；缺上一步就先跑上一步，不要填默认值',
      'plan',
      ctx.handle,
    );
  }
  const verdict = classifyStall({
    sessions,
    days_since_last: typeof days === 'number' ? days : null,
    week1_hours: week1,
    weekly_budget: weekly,
    overflow_count: overflow,
  });
  return ok(
    { kind: verdict.kind, reason: verdict.reason },
    {
      equiv_class: 'plan',
      handle: ctx.handle,
      evidence: [
        { field: 'week1_hours', value: week1 },
        { field: 'weekly_hours', value: weekly },
      ],
      confidence: 1,
    },
  );
}

export function replanTool(args: Record<string, unknown>, ctx: ToolContext): Envelope {
  const weeks = asWeeks(args['weeks']);
  if (weeks === null) {
    return fail(
      'arg_error',
      'replan 需要 reading_plan 产出的 weeks',
      '按 depends_on 取 data.weeks；不要在这里自己再排一遍',
      'plan',
      ctx.handle,
    );
  }
  const overflow = asItems(args['overflow'] ?? []) ?? [];
  const weekly = num(args['weekly_hours']) ?? readWeeklyHours();
  // 候补只接受"还没进队列"的书；已在队列里的由 domain 再过滤一次，两处都对
  const substitutes = asItems(args['substitutes'] ?? []) ?? [];
  const r = replanPlan({ weeks, overflow, weekly_hours: weekly, substitutes });
  const first = r.weeks[0]?.items[0];
  return ok(
    {
      // 返回**带 items 的原始周**，与 reading_plan 同形状：
      // 这里再投影一次成 titles，collect 那边就会拿到没有 items 的周，
      // 界面上只剩小时数、书名全空（2026-12-06 真浏览器验出来的）。
      weeks: r.weeks,
      swapped: r.swapped,
      first_title: first === undefined ? '' : first.title || UNTITLED,
      note: r.note,
    },
    {
      equiv_class: 'plan',
      handle: ctx.handle,
      evidence: [
        { field: 'swapped', value: r.swapped },
        { field: 'overflow_count', value: r.overflow },
      ],
      confidence: 1,
    },
  );
}
