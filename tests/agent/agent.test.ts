import 'fake-indexeddb/auto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  AGENT_SCHEMA_VERSION,
  CLARIFY_MAX_ROUNDS,
  MAX_STEPS,
  canDegrade,
  classifyIntent,
  clearAgentState,
  exportTrace,
  invoke,
  isToolName,
  parseMinutes,
  planFor,
  resetAgentMemory,
  runAgent,
  TOOL_NAMES,
  validatePlan,
  type AgentPlan,
  type AgentRun,
} from '@/agent/index.js';
import type { QuizAnswers } from '@/engine/diagnose.js';
import { putSession } from '@/storage/activity.js';

/**
 * Agent 层的门禁级别用例。
 *
 * 这里不测"推荐准不准"（那是 golden.test.ts 的事），只测**边界**：
 * 危机能不能被拦住、白名单会不会漏、计划校验能不能红、状态会不会串、
 * 同一输入两次结果是不是真的逐字段一致。
 *
 * 判断逻辑对而边界松，比判断逻辑错更难发现——因为前者在演示时一切正常。
 */

const FULL: Partial<QuizAnswers> = { domain: 'emotion', tags: ['anxiety'], primary: 'anxiety' };

const fixedClock = (): (() => number) => {
  let t = 1_760_000_000_000;
  return () => {
    t += 7;
    return t;
  };
};

beforeEach(() => {
  clearAgentState();
  resetAgentMemory();
});

describe('危机闸门', () => {
  it('命中危机信号时不出书，只给援助资源', async () => {
    const run = await runAgent({ text: '我最近觉得活着没意思' }, { now: fixedClock() });
    expect(run.intent).toBe('crisis');
    expect(run.output.books).toHaveLength(0);
    expect(run.output.crisis?.tel_count).toBe(5);
    expect(run.events[0]?.type).toBe('gate');
  });

  it('即便答案齐全，危机输入也不允许产出书目', async () => {
    const run = await runAgent({ text: '不想活了，随便给我几本吧', answers: { ...FULL } }, { now: fixedClock() });
    expect(run.intent).toBe('crisis');
    expect(run.output.books).toHaveLength(0);
    expect(run.output.claims).toHaveLength(0);
  });

  it('危机路径只走一步，不会顺带跑诊断与打分', async () => {
    const run = await runAgent({ text: '我想结束生命' }, { now: fixedClock() });
    expect(run.plan.steps).toHaveLength(1);
    expect(run.plan.steps[0]?.tool).toBe('crisis_resources');
    expect(run.steps).toHaveLength(1);
  });
});

describe('意图分类', () => {
  it('三类活分得开', () => {
    expect(classifyIntent('我最近读得怎么样')).toBe('progress');
    expect(classifyIntent('今天读了 40 分钟')).toBe('log_progress');
    expect(classifyIntent('我总担心，停不下来')).toBe('recommend');
    expect(classifyIntent('')).toBe('recommend');
  });

  it('「读了几」要分「问数量」和「记一笔」两种', () => {
    // 问数量 = 进度：带「本」的是在问自己读了多少本
    expect(classifyIntent('我读了几本书了')).toBe('progress');
    expect(classifyIntent('这几个月读了几本了')).toBe('progress');
    // 说今天读了几页/没带数字 = 想记一笔
    expect(classifyIntent('今天读了几页')).toBe('log_progress');
    expect(classifyIntent('我又读了一会儿，记一下')).toBe('log_progress');
  });
});

describe('计划校验', () => {
  const base = (over: Partial<AgentPlan>): AgentPlan => ({
    intent: 'recommend',
    steps: [],
    clarify: null,
    ...over,
  });

  it('超过步数上限要红', () => {
    const steps = Array.from({ length: MAX_STEPS + 1 }, (_, i) => ({
      id: `s${i}`,
      tool: 'recent_activity' as const,
      args: {},
      depends_on: [],
    }));
    const r = validatePlan(base({ steps }));
    expect(r.ok).toBe(false);
    expect(r.problems.join()).toContain('超过上限');
  });

  it('依赖指向更晚的步骤要红', () => {
    const r = validatePlan(
      base({
        steps: [
          { id: 'a', tool: 'score_books', args: {}, depends_on: ['b'] },
          { id: 'b', tool: 'diagnose', args: {}, depends_on: [] },
        ],
      }),
    );
    expect(r.ok).toBe(false);
    expect(r.problems.join()).toContain('不早于自己');
  });

  it('未注册工具要红', () => {
    const r = validatePlan(
      base({ steps: [{ id: 'x', tool: 'delete_everything' as never, args: {}, depends_on: [] }] }),
    );
    expect(r.ok).toBe(false);
    expect(r.problems.join()).toContain('未注册工具');
  });

  it('合法计划要能过', () => {
    const r = validatePlan(planFor('recommend', { ...FULL }, 0));
    expect(r.ok).toBe(true);
    expect(r.problems).toHaveLength(0);
  });
});

describe('工具白名单与写操作确认', () => {
  it('未注册的工具名一律拒绝', async () => {
    const env = await invoke('run_shell', {}, { handle: 'h' });
    expect(env.ok).toBe(false);
    expect(env.error?.code).toBe('arg_error');
    expect(isToolName('run_shell')).toBe(false);
    expect(TOOL_NAMES).toContain('score_books');
  });

  it('写操作没有确认就不执行', async () => {
    const env = await invoke('log_progress', { book_id: 'b1', minutes: 20 }, { handle: 'h' });
    expect(env.ok).toBe(false);
    expect(env.error?.code).toBe('rule_blocked');
  });

  it('跨类降级必须被拒', () => {
    expect(canDegrade('score_books', 'diagnose')).toBe(false);
    expect(canDegrade('score_books', null)).toBe(false);
  });

  it('参数不合法时给的是可操作提示，不是堆栈', async () => {
    const env = await invoke('diagnose', { answers: { domain: 'emotion' } }, { handle: 'h' });
    expect(env.ok).toBe(false);
    expect(env.error?.hint.length).toBeGreaterThan(0);
  });
});

describe('澄清与轮数上限', () => {
  it('缺域时停下来问，候选来自问卷同一份选项', async () => {
    const run = await runAgent({ text: '想读点有用的' }, { now: fixedClock() });
    expect(run.status).toBe('awaiting_input');
    expect(run.output.clarify?.dimension).toBe('domain');
    expect(run.output.clarify?.options.length).toBe(6);
  });

  it('问了 CLARIFY_MAX_ROUNDS 轮还缺就不问第三次', async () => {
    const first = await runAgent({ text: '想读点有用的' }, { now: fixedClock() });
    expect(first.status).toBe('awaiting_input');
    const second = await runAgent({ text: '想读点有用的' }, { now: fixedClock() });
    expect(second.status).toBe('awaiting_input');
    const third = await runAgent({ text: '想读点有用的' }, { now: fixedClock() });
    expect(CLARIFY_MAX_ROUNDS).toBe(2);
    expect(third.status).toBe('failed');
    expect(third.plan.steps).toHaveLength(0);
  });
});

describe('一次完整 run', () => {
  it('三步跑完，结论全部能溯源到工具返回', async () => {
    const run = await runAgent({ text: '我想缓解焦虑', answers: { ...FULL } }, { now: fixedClock() });
    expect(run.status).toBe('ok');
    expect(run.plan.steps.map((s) => s.tool)).toEqual(['diagnose', 'score_books', 'explain_choice']);
    expect(run.steps.length).toBe(3);
    expect(run.output.books.length).toBeGreaterThan(0);
    expect(run.output.books.length).toBeLessThanOrEqual(5);

    const ids = new Set(run.output.books.map((b) => b.book_id));
    const allowed = new Set(['score_bp', 'primary_hit', 'tier', 'est_reading_hours']);
    for (const c of run.output.claims) {
      expect(ids.has(c.book_id)).toBe(true);
      expect(allowed.has(c.field)).toBe(true);
    }
    expect(run.output.claims.length).toBeGreaterThan(0);
  });

  it('分数按从高到低排，排序链没有被打乱', async () => {
    const run = await runAgent({ text: '我想缓解焦虑', answers: { ...FULL } }, { now: fixedClock() });
    const scores = run.output.books.map((b) => b.score_bp);
    const sorted = [...scores].sort((a, b) => b - a);
    expect(scores).toEqual(sorted);
  });

  it('同一输入两次，书目与指纹逐字段一致', async () => {
    const a = await runAgent({ text: '我想缓解焦虑', answers: { ...FULL } }, { now: fixedClock() });
    const b = await runAgent({ text: '我想缓解焦虑', answers: { ...FULL } }, { now: fixedClock() });
    expect(b.snapshot_id).toBe(a.snapshot_id);
    expect(b.output.books.map((x) => x.book_id)).toEqual(a.output.books.map((x) => x.book_id));
    expect(b.output.books.map((x) => x.score_bp)).toEqual(a.output.books.map((x) => x.score_bp));
  });

  it('记录类意图停在等待确认，不偷偷写库', async () => {
    const run = await runAgent({ text: '今天读了 30 分钟' }, { now: fixedClock() });
    expect(run.intent).toBe('log_progress');
    expect(run.status).toBe('awaiting_confirm');
  });
});

describe('意图分类 · 第四类与分钟数', () => {
  it('"读不动"判成改排期，不判成查进度', () => {
    expect(classifyIntent('读不动了，帮我重排一下')).toBe('replan');
    expect(classifyIntent('这几周排得太满，调整一下计划')).toBe('replan');
    expect(classifyIntent('最近读得怎么样')).toBe('progress');
  });

  it('分钟数只从话里取，取不到就是 null，不替用户编一个', () => {
    expect(parseMinutes('今天读了 30 分钟')).toBe(30);
    expect(parseMinutes('记一下，读了45分')).toBe(45);
    expect(parseMinutes('今天读了一会儿')).toBeNull();
    expect(parseMinutes('读了 0 分钟')).toBeNull();
    expect(parseMinutes('读了 9999 分钟')).toBeNull();
  });
});

describe('复盘链路（排期 / 卡点 / 重排）', () => {
  it('progress 六步，卡点排在两个数据源之后', () => {
    const plan = planFor('progress', { ...FULL }, 0);
    expect(plan.steps.map((s) => s.tool)).toEqual([
      'recent_activity',
      'diagnose',
      'score_books',
      'explain_choice',
      'reading_plan',
      'diagnose_stall',
    ]);
    // 上限是 6：这条路径正好用满，再多一步就该拆计划而不是放宽上限
    expect(plan.steps.length).toBe(MAX_STEPS);
    expect(plan.steps.find((s) => s.tool === 'diagnose_stall')?.depends_on).toEqual(['activity', 'plan']);
  });

  it('replan 最后一步是重排，且同时依赖排期与打分', () => {
    const plan = planFor('replan', { ...FULL }, 0);
    expect(plan.steps.at(-1)?.tool).toBe('replan');
    expect(plan.steps.at(-1)?.depends_on).toEqual(['plan', 'score']);
    expect(validatePlan(plan).ok).toBe(true);
  });

  it('空队列时排期如实报 0 本，不拿推荐书目凑一个队列', async () => {
    const env = await invoke('reading_plan', {}, { handle: 'h' });
    expect(env.ok).toBe(true);
    const data = env.data as { queued: number; overflow_count: number; weeks: unknown[] };
    expect(data.queued).toBe(0);
    expect(data.overflow_count).toBe(0);
    expect(data.weeks).toHaveLength(4);
  });

  it('卡点诊断缺数字就报参数错，不用默认值猜', async () => {
    const env = await invoke('diagnose_stall', { sessions: 0 }, { handle: 'h' });
    expect(env.ok).toBe(false);
    expect(env.error?.code).toBe('arg_error');
  });

  it('超载优先于断档：先报能改的那个原因', async () => {
    const env = await invoke(
      'diagnose_stall',
      { sessions: 9, days_since_last: 1, week1_hours: 12, weekly_hours: 6, overflow_count: 3 },
      { handle: 'h' },
    );
    expect(env.ok).toBe(true);
    expect((env.data as { kind: string }).kind).toBe('overloaded');
  });

  it('复盘缺答案时不再追问，降级成"只看记录与排期"', () => {
    const p = planFor('progress', {}, 0);
    expect(p.clarify).toBeNull();
    expect(p.steps.map((s) => s.tool)).toEqual(['recent_activity', 'reading_plan', 'diagnose_stall']);
    expect(validatePlan(p).ok).toBe(true);
    // 答案齐了就回到完整六步
    expect(planFor('progress', { ...FULL }, 0).steps).toHaveLength(6);
  });

  it('改排期缺答案时同样不追问，且依赖被剪干净', () => {
    const p = planFor('replan', {}, 0);
    expect(p.clarify).toBeNull();
    expect(p.steps.map((s) => s.tool)).toEqual(['recent_activity', 'reading_plan', 'diagnose_stall', 'replan']);
    // 剪掉打分步骤却不剪依赖，validatePlan 会直接红——这条就是防它
    expect(validatePlan(p).ok).toBe(true);
    expect(p.steps.at(-1)?.depends_on).toEqual(['plan']);
  });

  it('没有答案也能看复盘，且不假装给了推荐', async () => {
    const run = await runAgent({ text: '我最近读得怎么样' }, { now: fixedClock() });
    expect(run.intent).toBe('progress');
    expect(run.status).toBe('ok');
    expect(run.output.books).toHaveLength(0);
    expect(run.output.plan).not.toBeNull();
    expect(run.output.note).not.toContain('0 本');
  });

  it('记录日期在未来时按 0 天算，不写成负数', async () => {
    await putSession({
      session_id: 'future-1',
      book_id: 'b-future',
      day: '2099-01-01',
      started_at: 0,
      ended_at: 0,
      duration_ms: 60000,
    });
    const env = await invoke('recent_activity', {}, { handle: 'h', now: 1_760_000_000_000 });
    expect(env.ok).toBe(true);
    expect((env.data as { days_since_last: number }).days_since_last).toBe(0);
  });

  it('重排缺上游排期就报参数错，不自己再排一遍', async () => {
    const env = await invoke('replan', {}, { handle: 'h' });
    expect(env.ok).toBe(false);
    expect(env.error?.code).toBe('arg_error');
  });
});

describe('写操作的确认闭环', () => {
  it('没确认就不写；确认之后才落库，且落完的统计是新的', async () => {
    const before = await invoke('recent_activity', {}, { handle: 'h', now: 1_760_000_000_000 });
    const b = before.data as { sessions: number; minutes: number };

    const blocked = await runAgent({ text: '今天读了 30 分钟' }, { now: fixedClock() });
    expect(blocked.status).toBe('awaiting_confirm');
    expect(blocked.output.note).toContain('确认');

    const done = await runAgent(
      { text: '今天读了 30 分钟', confirm: { book_id: 'b-anxiety-01', minutes: 30 } },
      { now: fixedClock() },
    );
    expect(done.status).toBe('ok');
    expect(done.output.note).toContain('30 分钟');

    const after = await invoke('recent_activity', {}, { handle: 'h', now: 1_760_100_000_000 });
    const a = after.data as { sessions: number; minutes: number };
    expect(a.sessions).toBe(b.sessions + 1);
    expect(a.minutes).toBe(b.minutes + 30);
  });

  it('确认给了不合法分钟数时不写，报参数错', async () => {
    const env = await invoke('log_progress', { confirm: true, book_id: 'b1', minutes: 0 }, { handle: 'h' });
    expect(env.ok).toBe(false);
    expect(env.error?.code).toBe('arg_error');
  });
});

describe('事件流与 trace', () => {
  it('事件序号递增，每个步骤都有开始与结束', async () => {
    const run = await runAgent({ text: '我想缓解焦虑', answers: { ...FULL } }, { now: fixedClock() });
    const seqs = run.events.map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(seqs.length);
    for (const step of run.plan.steps) {
      const start = run.events.filter((e) => e.type === 'step_start' && e.step_id === step.id);
      const end = run.events.filter((e) => e.type === 'step_end' && e.step_id === step.id);
      expect(start).toHaveLength(1);
      expect(end).toHaveLength(1);
      expect(end[0]?.latency_ms).not.toBeNull();
    }
    expect(run.events.at(-1)?.type).toBe('done');
  });

  it('trace 带版本号且可被解析', async () => {
    const run: AgentRun = await runAgent({ text: '我想缓解焦虑', answers: { ...FULL } }, { now: fixedClock() });
    const trace = JSON.parse(exportTrace(run)) as Record<string, unknown>;
    expect(trace['schema_version']).toBe(AGENT_SCHEMA_VERSION);
    expect(Array.isArray(trace['events'])).toBe(true);
    expect(trace['output']).toBeTypeOf('object');
  });
});

describe('依赖边界（源码级）', () => {
  const dir = fileURLToPath(new URL('../../src/agent/', import.meta.url));

  /**
   * 三张能力卡是**唯一**允许碰领域代码的地方；注册表（tools.ts）与元数据
   * （tool-meta.ts）都不许。这条与 `tools/agent-audit.mjs` 的 A2 是同一张白名单，
   * 两处必须一起改——只改一处，门禁和单测就会互相掩护，漏洞从中间漏过去。
   */
  const DOMAIN_CARDS = new Set(['tool-care.ts', 'tool-score.ts', 'tool-record.ts', 'tool-plan.ts']);

  it('只有能力卡可以运行时 import 领域 / 引擎 / 存储', () => {
    const offenders: string[] = [];
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.ts') || DOMAIN_CARDS.has(name) || name === 'contracts.ts') continue;
      const src = readFileSync(`${dir}${name}`, 'utf8');
      for (const line of src.split('\n')) {
        const t = line.trim();
        // 类型导入在运行时被擦除，不构成依赖；只查真正的取值导入
        if (t.startsWith('import type')) continue;
        if (t.startsWith('import') && /from '@\/(domain|engine|storage)\//.test(t)) {
          offenders.push(`${name}: ${t}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('契约文件不许 import 任何领域代码', () => {
    const src = readFileSync(`${dir}contracts.ts`, 'utf8');
    const runtimeImports = src
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('import') && !l.startsWith('import type'));
    expect(runtimeImports).toEqual([]);
  });
});
