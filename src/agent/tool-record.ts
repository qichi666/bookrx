/**
 * 能力卡 · 记录（record）
 *
 * 读：本机阅读会话。写：一条阅读时长。
 *
 * 写操作在这里是**唯一**会改变用户数据的地方，所以规则只有一条：
 * 没有明确确认就不写。不是"提示一下再写"，是直接返回 `rule_blocked`。
 * 因为一次误写会污染连续天数与统计，而用户很难发现是 Agent 写的。
 *
 * `recent_activity` 多返回三样东西，每一个都有明确的去处：
 * - `last_day` / `days_since_last`：卡点诊断要用"几天没读了"，而它必须和
 *   界面上显示的那句话出自同一个数，否则会出现"面板说 3 天、诊断说 10 天"；
 * - `recent_books`：写操作确认时，界面得摆出**真实存在**的书目让用户点，
 *   不能让人手填 book_id。
 */

import { listSessions, putSession } from '@/storage/activity.js';
import { listBooks } from '@/storage/db.js';
import { SEED_BOOKS } from '@/data/catalog.js';
import { ok, fail } from './envelope.js';
import type { Envelope, RecentBook } from './contracts.js';
import type { ToolContext } from './types.js';

/** 最近读过的书目最多列几本：三本够确认"是不是这本"，多了就变成第二个列表页 */
const RECENT_BOOK_LIMIT = 3;

/**
 * 两个本地日期之间差几天。两边都先归一到当天零点，
 * 否则"昨天 23:59 读的"会在今天早上被算成 0 天，断档判断永远不触发。
 * 解析不了就返回 null——宁可说"不知道几天"，也不编一个数字。
 */
function daysBetween(day: string, now: number): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (m === null) return null;
  const then = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  const d = new Date(now);
  const today = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((today - then) / 86_400_000);
  if (!Number.isFinite(diff)) return null;
  // 负数意味着记录日期在今天之后（时钟回拨、换时区、手工改过系统时间）。
  // 界面上写成"-2 天前"只会让人以为坏了；按 0 处理，结论仍然是"最近有记录"。
  return Math.max(0, diff);
}

async function recentBooks(ids: readonly string[]): Promise<RecentBook[]> {
  const titles = new Map<string, string>();
  for (const b of SEED_BOOKS) titles.set(b.book_id, b.title);
  try {
    for (const b of await listBooks()) titles.set(b.book_id, b.title);
  } catch {
    /* 本机书读不出来不算失败：核心库标题够用，实在没有就显示 id */
  }
  // 空 id 一律丢掉：2026-12-06 之前落库的会话可能带空 book_id，
  // 那种条目没有可确认的对象，摆出来只会得到一个空白按钮
  return ids
    .filter((id) => id.length > 0)
    .map((id) => ({ book_id: id, title: titles.get(id) || id }));
}

export async function recentActivity(_args: Record<string, unknown>, ctx: ToolContext): Promise<Envelope> {
  const now = ctx.now ?? Date.now();
  const sessions = await listSessions();
  const minutes = Math.round(sessions.reduce((n, s) => n + s.duration_ms, 0) / 60000);
  const last = sessions.at(-1) ?? null;
  const lastDay = last?.day ?? null;
  // 去重后取最近三本：同一本书读五次，候选里也只该出现一次
  const ids: string[] = [];
  for (let i = sessions.length - 1; i >= 0 && ids.length < RECENT_BOOK_LIMIT; i -= 1) {
    const id = sessions[i]!.book_id;
    if (id.length === 0 || ids.includes(id)) continue;
    ids.push(id);
  }
  return ok(
    {
      sessions: sessions.length,
      minutes,
      last_day: lastDay,
      days_since_last: lastDay === null ? null : daysBetween(lastDay, now),
      recent_books: await recentBooks(ids),
    },
    {
      equiv_class: 'record',
      handle: ctx.handle,
      evidence: [
        { field: 'sessions', value: sessions.length },
        { field: 'minutes', value: minutes },
      ],
      confidence: 1,
    },
  );
}

export async function logProgress(args: Record<string, unknown>, ctx: ToolContext): Promise<Envelope> {
  if (args['confirm'] !== true) {
    return fail(
      'rule_blocked',
      'log_progress 是写操作，需要用户确认',
      '在界面上摆出"记哪一本、记多少分钟"，拿到明确确认后带 confirm:true 再调',
      'record',
      ctx.handle,
    );
  }
  const bookId = args['book_id'];
  const minutes = args['minutes'];
  if (typeof bookId !== 'string' || bookId.length === 0 || typeof minutes !== 'number' || minutes <= 0) {
    return fail(
      'arg_error',
      'log_progress 需要 book_id 与正数 minutes',
      'book_id 用候选书目里的 id；minutes 是这次实际读的分钟数',
      'record',
      ctx.handle,
    );
  }
  const now = ctx.now ?? Date.now();
  const d = new Date(now);
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  await putSession({
    session_id: `${bookId}:${now}`,
    book_id: bookId,
    day,
    started_at: now - minutes * 60000,
    ended_at: now,
    duration_ms: minutes * 60000,
  });
  return ok(
    { book_id: bookId, minutes, day },
    {
      equiv_class: 'record',
      handle: ctx.handle,
      evidence: [{ field: 'minutes', value: minutes }],
      confidence: 1,
    },
  );
}
