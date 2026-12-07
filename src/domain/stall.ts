/**
 * 卡点诊断与重排（B-1 的两个纯函数）。
 *
 * 为什么这两个函数值得存在：`make_plan` / `log_progress` 早就有了，
 * 但"排了计划之后读不动"这件事没有任何闭环——记录只用来显示，
 * 不用来改变下一步。于是产品最核心的价值（读得下去）没有反馈回路。
 *
 * 两条纪律：
 * 1. **不制造负罪感**。分类只用"有没有记录 / 多久没读 / 排期是否超载"，
 *    不判断"你是不是懒"。原因是数据不够：一次会话没结束不代表没读。
 * 2. **首选不动**。重排只动尾部与周额度，第一周第一本必须保持原样——
 *    否则用户会发现"每次点一下，推荐的第一本都换"，信任就没有了。
 *
 * 纯函数：没有时钟、没有随机。今天是哪天由调用方传进来。
 */

import { planWeeks, type PlanResult, type PlanWeek } from './plan.js';
import type { WishItem } from './wishlist.js';

export type StallKind = 'no_record' | 'stalled' | 'overloaded' | 'on_track';

export interface StallInput {
  /** 本机会话总数 */
  sessions: number;
  /** 距离最后一次记录多少天；从未记录传 null */
  days_since_last: number | null;
  /** 第一周已排小时数 */
  week1_hours: number;
  /** 用户声明的每周可用小时 */
  weekly_budget: number;
  /** 四周窗口装不下的书数 */
  overflow_count: number;
}

export interface StallVerdict {
  kind: StallKind;
  reason: string;
}

/**
 * 分类顺序是有讲究的：**先看排期是否超载，再看有没有断档**。
 *
 * 因为"超载"是可改的原因，"断档"是结果。先报断档，用户得到的建议永远是
 * "再坚持一下"；先报超载，建议就变成"这周先减到一本"——后者才可执行。
 */
export function classifyStall(i: StallInput): StallVerdict {
  if (i.overflow_count > 0) {
    return { kind: 'overloaded', reason: `四周排不下 ${i.overflow_count} 本，计划本身就超过了你给的时间` };
  }
  if (i.week1_hours > i.weekly_budget) {
    return { kind: 'overloaded', reason: `第一周就排了 ${i.week1_hours} 小时，超过你说的 ${i.weekly_budget} 小时` };
  }
  if (i.sessions === 0) {
    return { kind: 'no_record', reason: '本机还没有阅读记录，先读十分钟也算一次' };
  }
  if (i.days_since_last === null || i.days_since_last >= 7) {
    const days = i.days_since_last === null ? '很久' : `${i.days_since_last} 天`;
    return { kind: 'stalled', reason: `已经 ${days} 没有记录了，可能是这本书的入口太陡` };
  }
  return { kind: 'on_track', reason: '最近有记录，节奏还在' };
}

export interface ReplanInput {
  weeks: readonly PlanWeek[];
  overflow: readonly WishItem[];
  weekly_hours: number;
  /** 候补书目，**只应来自第 6–10 名**：换掉末位，不动首推 */
  substitutes: readonly WishItem[];
}

export interface ReplanResult {
  weeks: PlanWeek[];
  swapped: number;
  first_book_id: string | null;
  overflow: number;
  note: string;
}

/**
 * 重排：把"排不下"的尾部条目换成候补，再按原周额度重算。
 *
 * 为什么只换尾部：换中间会让第 2、3 周的整段位移，用户刚记住的节奏全乱。
 * 如果没有任何可换的东西，就如实返回"没得换"，不假装调整过。
 */
export function replan(i: ReplanInput): ReplanResult {
  const ordered = i.weeks.flatMap((w) => w.items);
  const firstBookId = ordered[0]?.book_id ?? null;
  const base: ReplanResult = {
    weeks: i.weeks.map((w) => ({ week: w.week, hours: w.hours, items: [...w.items] })),
    swapped: 0,
    first_book_id: firstBookId,
    overflow: i.overflow.length,
    note: '没有需要替换的条目，排期保持不变。',
  };

  const pool = i.substitutes.filter((s) => !ordered.some((o) => o.book_id === s.book_id));
  // 两种"没得改"必须分开说：前者是排期没问题，后者是排期有问题但没材料可换。
  // 合成一句"保持不变"，等于把"不用改"和"改不动"说成同一件事。
  if (i.overflow.length === 0) {
    return { ...base, note: '四周装得下，问题不在排期上，这次不改。' };
  }
  if (pool.length === 0) {
    return {
      ...base,
      note: `四周排不下 ${i.overflow.length} 本，队列里也没有能顶替的候补。要么把每周时间调大，要么先删掉一两本想读。`,
    };
  }

  const take = Math.min(i.overflow.length, pool.length, 3);
  const next = [...ordered, ...pool.slice(0, take)];
  const planned: PlanResult = planWeeks(next, i.weekly_hours, i.weeks.length);

  // 不变量：首推不许变。变了就退回原计划——宁可没用，也不能偷偷换掉第一本。
  if ((planned.weeks[0]?.items[0]?.book_id ?? null) !== firstBookId) {
    return { ...base, note: '重排会动到首推，已放弃这次调整。' };
  }

  return {
    weeks: planned.weeks,
    swapped: take,
    first_book_id: firstBookId,
    overflow: planned.overflow.length,
    note:
      planned.overflow.length === 0
        ? // 只说"溢出清零"，不说"四周装得下"：单本超过周额度的书会单独占一周，
          // 总时长仍可能超过 周数 × 额度，写成"装得下"就是一句经不起加法的假话
          `把 ${take} 本排不下的尾部换成了候补，四周窗口里不再有溢出的书。`
        : `换了 ${take} 本，但仍有 ${planned.overflow.length} 本排不下——说明每周时间还得再放宽一点。`,
  };
}
