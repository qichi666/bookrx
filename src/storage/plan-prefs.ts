/**
 * 读书计划的界面偏好：每周可用小时。
 *
 * 为什么从 `PlanView` 里搬出来：这个数字现在有两个读者——计划页自己，
 * 和 Agent 的排期工具。两处各写一份 key，改一次名就静默分裂成两个值，
 * 而症状是"计划页显示 6 小时、复盘面板按 8 小时排"，没人会往 key 上想。
 *
 * 为什么不进 `DB_VERSION`：这是一条 KB 级的界面偏好，为它升库版本要写
 * 幂等建表、要考虑"老库升级一半失败"，代价远大于收益（与 `goal-prefs.ts` 同理）。
 *
 * 读不出来 / 值不合法一律退回默认值：宁可排一个保守的计划，
 * 也不要因为一条脏数据让整页算不出东西。
 */

export const PLAN_WEEKLY_HOURS_KEY = 'bookrx.plan.weeklyHours';
export const DEFAULT_WEEKLY_HOURS = 6;
/** 上界 60 小时：超过它的输入几乎一定是手滑（多打一位），不是真的可支配时间 */
export const MAX_WEEKLY_HOURS = 60;

export function readWeeklyHours(): number {
  try {
    const raw = localStorage.getItem(PLAN_WEEKLY_HOURS_KEY);
    const n = raw === null ? NaN : Number(raw);
    return Number.isFinite(n) && n > 0 && n <= MAX_WEEKLY_HOURS ? n : DEFAULT_WEEKLY_HOURS;
  } catch {
    /* 隐私模式下读不到：退回默认值，功能照跑 */
    return DEFAULT_WEEKLY_HOURS;
  }
}

export function writeWeeklyHours(v: number): void {
  try {
    localStorage.setItem(PLAN_WEEKLY_HOURS_KEY, String(v));
  } catch {
    /* 存不下只在本次生效 */
  }
}
