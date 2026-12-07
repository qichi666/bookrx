import { describe, expect, it } from 'vitest';

import { planWeeks } from '@/domain/plan.js';
import { classifyStall, replan } from '@/domain/stall.js';
import type { WishItem } from '@/domain/wishlist.js';

/**
 * 卡点诊断与重排的判据。
 *
 * 这两个函数是"排了计划却读不动"唯一的反馈回路，所以测的是**判定顺序**
 * 和**不变量**，不是"建议好不好"。顺序错了（先报断档再报超载）会让建议变成
 * "再坚持一下"，而那正是这个产品明确不该说的话。
 */

const item = (i: number, hours = 6): WishItem => ({
  book_id: `b${i}`,
  title: `书${i}`,
  author: '',
  hours,
  difficulty: 0,
  addedAt: 0,
  sortOrder: i,
  local: false,
});

/** 8 本 × 6 小时、每周 6 小时、四周窗口 → 4 本排得下，4 本溢出 */
const crowded = () => {
  const p = planWeeks(
    Array.from({ length: 8 }, (_, i) => item(i + 1)),
    6,
    4,
  );
  return p;
};

describe('classifyStall', () => {
  it('超载优先于断档：断档是结果，超载才是能改的原因', () => {
    const v = classifyStall({ sessions: 9, days_since_last: 30, week1_hours: 12, weekly_budget: 6, overflow_count: 3 });
    expect(v.kind).toBe('overloaded');
    expect(v.reason).toContain('排不下');
  });

  it('一周就超过自己说的额度，也算超载', () => {
    const v = classifyStall({ sessions: 3, days_since_last: 1, week1_hours: 9, weekly_budget: 6, overflow_count: 0 });
    expect(v.kind).toBe('overloaded');
  });

  it('没记录时不说"断档"，因为没有东西可断', () => {
    const v = classifyStall({ sessions: 0, days_since_last: null, week1_hours: 0, weekly_budget: 6, overflow_count: 0 });
    expect(v.kind).toBe('no_record');
  });

  it('一周以上没有记录才算断档', () => {
    expect(classifyStall({ sessions: 4, days_since_last: 7, week1_hours: 2, weekly_budget: 6, overflow_count: 0 }).kind).toBe(
      'stalled',
    );
    expect(classifyStall({ sessions: 4, days_since_last: 3, week1_hours: 2, weekly_budget: 6, overflow_count: 0 }).kind).toBe(
      'on_track',
    );
  });
});

describe('replan', () => {
  it('排期没超载就说"不用改"，不去动它', () => {
    const p = planWeeks([item(1), item(2)], 6, 4);
    const r = replan({ weeks: p.weeks, overflow: p.overflow, weekly_hours: 6, substitutes: [item(9)] });
    expect(r.swapped).toBe(0);
    expect(r.note).toContain('问题不在排期上');
    expect(r.weeks.map((w) => w.items.length)).toEqual(p.weeks.map((w) => w.items.length));
  });

  it('超载但没候补时，如实说没得换，不假装调整过', () => {
    const p = crowded();
    const r = replan({ weeks: p.weeks, overflow: p.overflow, weekly_hours: 6, substitutes: [] });
    expect(p.overflow).toHaveLength(4);
    expect(r.swapped).toBe(0);
    expect(r.note).toContain('没有能顶替的候补');
  });

  it('换尾部之后首推不动，且重排的结果仍然排不下时会说出来', () => {
    const p = crowded();
    const r = replan({
      weeks: p.weeks,
      overflow: p.overflow,
      weekly_hours: 6,
      substitutes: [item(11), item(12), item(13)],
    });
    expect(r.swapped).toBe(3);
    // 不变量：第一周第一本必须还是原来那本。偷偷换掉首推，信任就没了。
    expect(r.first_book_id).toBe(p.weeks[0]?.items[0]?.book_id);
    expect(r.weeks[0]?.items[0]?.book_id).toBe(p.weeks[0]?.items[0]?.book_id);
    expect(r.note).toContain('仍有');
  });

  it('已经在队列里的书不会被当成候补重复排一遍', () => {
    const p = crowded();
    const r = replan({
      weeks: p.weeks,
      overflow: p.overflow,
      weekly_hours: 6,
      substitutes: [item(1), item(2), item(3)],
    });
    expect(r.swapped).toBe(0);
    expect(r.note).toContain('没有能顶替的候补');
  });
});
