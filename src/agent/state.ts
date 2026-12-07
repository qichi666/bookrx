/**
 * Agent 状态：三类，分开存，只有一类能影响判断。
 *
 *   run     —— 这次跑到第几步、每个工具返回了什么。**只读**，不参与下次决策。
 *   session —— 已经澄清过的维度、已经排除的书。翻页、刷新不丢；关标签页即消失。
 *   pref    —— 界面偏好（上次用了哪个意图）。**永不进打分**。
 *
 * 为什么 session 用 sessionStorage、pref 用 localStorage，而不开一个新的
 * IndexedDB 表：这两份数据都是**KB 级**，为它加一张表就要动 `DB_VERSION`，
 * 而版本升级要写幂等建表、要覆盖"老库升级到一半失败"的路径，
 * 代价远大于收益（`goal-prefs.ts` 当初也是这个理由）。真正的大块数据
 * （书目、正文、进度、会话记录）本来就在 IndexedDB 里，这里只做索引与记忆。
 *
 * 没有浏览器存储时（node 测试、隐私模式）退回内存：**功能照跑，只是不跨刷新**。
 */

import type { QuizAnswers } from '@/engine/diagnose.js';
import type { AgentRun } from './contracts.js';

const SESSION_KEY = 'bookrx.agent.session.v1';
const PREF_KEY = 'bookrx.agent.pref.v1';
export const PREF_SCHEMA_VERSION = 1;

export interface AgentSession {
  /** 跨步骤传递的句柄。显式带着走，不靠全局变量 */
  handle: string;
  created_at: number;
  /** 已问过几轮澄清。到上限就不再问 */
  rounds: number;
  answers: Partial<QuizAnswers>;
}

export interface AgentPref {
  schema_version: number;
  updated_at: number;
  last_intent: string | null;
}

let memSession: AgentSession | null = null;
let memPref: AgentPref | null = null;

function sessionStore(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

function prefStore(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function loadSession(now: number): AgentSession {
  if (memSession !== null) return memSession;
  const store = sessionStore();
  if (store === null) {
    memSession = { handle: `sess_${now}`, created_at: now, rounds: 0, answers: {} };
    return memSession;
  }
  try {
    const raw = store.getItem(SESSION_KEY);
    if (raw !== null) {
      const parsed: unknown = JSON.parse(raw);
      if (isRecord(parsed) && typeof parsed['handle'] === 'string') {
        const s: AgentSession = {
          handle: parsed['handle'],
          created_at: typeof parsed['created_at'] === 'number' ? parsed['created_at'] : now,
          rounds: typeof parsed['rounds'] === 'number' ? parsed['rounds'] : 0,
          answers: isRecord(parsed['answers']) ? (parsed['answers'] as Partial<QuizAnswers>) : {},
        };
        memSession = s;
        return s;
      }
    }
  } catch {
    /* 旧值坏了就当没有：记忆可以丢，白屏不行 */
  }
  memSession = { handle: `sess_${now}`, created_at: now, rounds: 0, answers: {} };
  return memSession;
}

export function saveSession(s: AgentSession): void {
  memSession = s;
  const store = sessionStore();
  if (store === null) return;
  try {
    store.setItem(SESSION_KEY, JSON.stringify(s));
  } catch {
    /* 隐私模式写不进去：内存里还有一份，本次会话不受影响 */
  }
}

export function loadPref(): AgentPref {
  if (memPref !== null) return memPref;
  const store = prefStore();
  if (store === null) {
    memPref = { schema_version: PREF_SCHEMA_VERSION, updated_at: 0, last_intent: null };
    return memPref;
  }
  try {
    const raw = store.getItem(PREF_KEY);
    if (raw !== null) {
      const parsed: unknown = JSON.parse(raw);
      if (isRecord(parsed) && parsed['schema_version'] === PREF_SCHEMA_VERSION) {
        const p: AgentPref = {
          schema_version: PREF_SCHEMA_VERSION,
          updated_at: typeof parsed['updated_at'] === 'number' ? parsed['updated_at'] : 0,
          last_intent: typeof parsed['last_intent'] === 'string' ? parsed['last_intent'] : null,
        };
        memPref = p;
        return p;
      }
    }
  } catch {
    /* 同上 */
  }
  memPref = { schema_version: PREF_SCHEMA_VERSION, updated_at: 0, last_intent: null };
  return memPref;
}

export function savePref(p: AgentPref): void {
  memPref = p;
  const store = prefStore();
  if (store === null) return;
  try {
    store.setItem(PREF_KEY, JSON.stringify(p));
  } catch {
    /* 同上 */
  }
}

/** 清空 agent 记忆。回到"从没用过"，且结果必须与首次使用逐字段一致。 */
export function clearAgentState(): void {
  memSession = null;
  memPref = null;
  for (const store of [sessionStore(), prefStore()]) {
    if (store === null) continue;
    try {
      store.removeItem(SESSION_KEY);
      store.removeItem(PREF_KEY);
    } catch {
      /* 同上 */
    }
  }
}

/** 测试与"换一个档案"时清内存副本（不动浏览器存储）。 */
export function resetAgentMemory(): void {
  memSession = null;
  memPref = null;
  runs.length = 0;
}

/**
 * 指纹：冻结输入 + 冻结偏好版本 → 同一个字符串。
 * 两个 run 的 snapshot_id 相同，它们的书目、分数、排序必须逐字段一致。
 * 这就是"可复现"的可执行定义，而不是"温度 0"。
 *
 * **边界**：它覆盖的是**推荐路径**（输入只有 answers）。
 * `progress` / `replan` 还会读本机会话记录、想读队列、每周可用小时——
 * 这三样是外部状态，指纹看不见。同一指纹两次 run 的排期/卡点可以不同，
 * 那不是不可复现，是"数据真的变了"。要覆盖它们，就得把整份队列算进指纹，
 * 而那样每次想读变动都会让上一份 trace 失效，得不偿失。
 */
export function snapshotId(answers: Partial<QuizAnswers>, pref: AgentPref): string {
  const keys = [
    'domain',
    'tags',
    'primary',
    'time_budget',
    'difficulty_pref',
    'urgency',
    'form_pref',
    'depth_pref',
    'include_heavy',
    'free_text',
  ] as const;
  const parts: string[] = [];
  for (const k of keys) {
    const v = answers[k];
    parts.push(`${k}=${v === undefined ? '' : JSON.stringify(v)}`);
  }
  parts.push(`pref=${pref.schema_version}`);
  return `snap_${fnv1a(parts.join('|'))}`;
}

/** FNV-1a 32 位。不用 crypto：这里只要"短且稳定"，不需要抗碰撞。 */
function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/* ── 运行记录：只在内存里，靠导出带走 ─────────────────────────────── */

const runs: AgentRun[] = [];
const RUN_KEEP = 20;

export function appendRun(run: AgentRun): void {
  runs.push(run);
  if (runs.length > RUN_KEEP) runs.splice(0, runs.length - RUN_KEEP);
}

export function listRuns(): readonly AgentRun[] {
  return runs;
}

export function clearRuns(): void {
  runs.length = 0;
}
