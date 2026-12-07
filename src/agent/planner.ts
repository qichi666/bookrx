/**
 * 计划层：把"用户说了一句话"变成"先做什么、再做什么"。
 *
 * 这里**没有模型**，也没有自由生成的 DAG。原因是可验证：
 * 这个项目的判断层是确定性打分，一次任务最多三步（诊断→打分→解释），
 * 用一个开放的计划生成器去产生三步，只会引入"这次顺序不一样"的风险，
 * 换不来任何能力。所以计划是**闭集模板**，意图分类是**关键词 + 结构判定**。
 *
 * 什么时候它该变复杂？当任务真的需要多步且步骤间有观察反馈时
 * （例如"读完一半卡住了，改排期"），那时加的是 B-1 的两个纯函数工具，
 * 不是把模板换成自由规划。
 *
 * `validatePlan` 与生成逻辑分开写：生成可以粗糙，校验必须严格。
 */

import { CLARIFY_MAX_ROUNDS, MAX_STEPS, type AgentIntent, type AgentPlan, type ClarifyPrompt, type StepSpec } from './contracts.js';
import { isToolName, TOOL_NAMES } from './tools.js';
import { DOMAIN_OPTIONS, TAG_OPTIONS } from '@/data/quiz.js';
import type { QuizAnswers } from '@/engine/diagnose.js';

export type PartialAnswers = Partial<QuizAnswers>;

export interface PlanCheck {
  ok: boolean;
  problems: string[];
}

/**
 * 意图分类：只认四类活 + 一个兜底。
 *
 * 关键词表故意写得很窄。宽了会把"我最近读不进去"当成"查进度"，
 * 用户想要的是推荐，系统却回了一段统计——这比不回答更糟。
 * 所以顺序是：先判危机（在 runtime 里、比这里更早），再判明确的"记录"，
 * 再判明确的"改排期"，最后才判"进度"，其余一律走推荐。
 *
 * 为什么 `replan` 排在 `progress` 前面：前者带着**动作**（改、重排、调整），
 * 后者只是**看状态**。一句话里同时出现"最近读得"和"帮我重排"时，
 * 用户要的是后者；倒过来判，他得到的是一份报告，还得再问一次。
 */
export function classifyIntent(text: string): AgentIntent {
  const t = text.trim();
  if (t.length === 0) return 'recommend';
  /**
   * `读了几(?!本)` 的否定预查是 2026-12-06 体检补的：原来只写 `读了几`，
   * 于是「我读了几本书了」被判成"记一笔"——用户想看进度，系统却弹出确认卡要他填分钟数。
   * 带「本」的是**问数量**（进度），不带的是**说今天读了几页/几分钟**（记录）。
   * 少一个字符的差别，是两种完全相反的意图。
   */
  if (/(读了几(?!本)|记一下|记一笔|打卡|读了\s*\d+\s*分钟|看完了)/.test(t)) return 'log_progress';
  if (/(读不动|读不下去|坚持不下|卡住|排得太满|排不下|重排|重新排|改一下(这次的)?(计划|排期)|调整(一下)?(计划|排期))/.test(t)) {
    return 'replan';
  }
  if (
    /(最近|这周|上周).{0,6}(读得|坚持|怎么样|进度)/.test(t) ||
    /(我)?(读得怎么样|坚持得怎么样)/.test(t) ||
    /读了几本/.test(t)
  ) {
    return 'progress';
  }
  return 'recommend';
}

/**
 * 从一句话里取分钟数。取不到就返回 null，**不替用户填一个数**——
 * 预填是界面的事（给个默认值并让人改），解析层编一个数就成了"系统记错了"。
 */
export function parseMinutes(text: string): number | null {
  const m = /(\d{1,3})\s*分(?:钟)?/.exec(text);
  if (m === null) return null;
  const n = Number(m[1]);
  // 上界 600 分钟：超过十小时的单次阅读几乎一定是把书名或页码当成了时长
  return Number.isInteger(n) && n > 0 && n <= 600 ? n : null;
}

/**
 * 缺什么问什么。**只问两个维度**：域、标签。
 *
 * 第 3 屏那五个偏好不问——它们有"跳答"这个合法状态，缺了不影响打分；
 * 而缺域或缺标签会让打分直接失去靶子。把"可跳答"和"必须答"混为一谈，
 * 就是让用户为系统的方便多填五屏。
 */
export function clarifyFor(answers: PartialAnswers): ClarifyPrompt | null {
  if (answers.domain === undefined) {
    return {
      dimension: 'domain',
      question: '你这次主要想解决哪一类事？',
      options: DOMAIN_OPTIONS.map((o) => ({ value: o.domain, label: o.label })),
    };
  }
  const tags = answers.tags ?? [];
  if (tags.length === 0) {
    const group = TAG_OPTIONS[answers.domain] ?? [];
    return {
      dimension: 'tags',
      question: '更接近哪一种？选一个最贴的就行。',
      options: group.slice(0, 6).map((o) => ({ value: o.tag, label: o.label })),
    };
  }
  return null;
}

const STEPS: Record<AgentIntent, readonly StepSpec[]> = {
  crisis: [{ id: 'care', tool: 'crisis_resources', args: {}, depends_on: [] }],
  recommend: [
    { id: 'diagnose', tool: 'diagnose', args: {}, depends_on: [] },
    { id: 'score', tool: 'score_books', args: {}, depends_on: ['diagnose'] },
    { id: 'explain', tool: 'explain_choice', args: {}, depends_on: ['score'] },
  ],
  /**
   * "读得怎么样"要回答四件事：读了多少、下一本该读什么、这几周怎么排、卡在哪。
   * 六步正好用满 `MAX_STEPS`，且每一步都有独立去处——没有哪一步是为"显得智能"加的。
   *
   * 顺序上 `activity` 必须在 `stall` 之前、`plan` 也必须在 `stall` 之前：
   * 卡点诊断用的两个数字（几天没读、第一周排了几小时）分别来自这两个工具，
   * 它自己不读时钟也不读队列——否则面板显示的天数和判断依据就会是两套口径。
   */
  progress: [
    { id: 'activity', tool: 'recent_activity', args: {}, depends_on: [] },
    { id: 'diagnose', tool: 'diagnose', args: {}, depends_on: [] },
    { id: 'score', tool: 'score_books', args: {}, depends_on: ['diagnose'] },
    { id: 'explain', tool: 'explain_choice', args: {}, depends_on: ['score'] },
    { id: 'plan', tool: 'reading_plan', args: {}, depends_on: [] },
    { id: 'stall', tool: 'diagnose_stall', args: {}, depends_on: ['activity', 'plan'] },
  ],
  /**
   * 重排少一步"把理由讲成人话"：用户要的是"改完是什么样"，
   * 不是"为什么给你这几本"。省下的这一步正好让 `replan` 落在上限之内。
   */
  replan: [
    { id: 'activity', tool: 'recent_activity', args: {}, depends_on: [] },
    { id: 'diagnose', tool: 'diagnose', args: {}, depends_on: [] },
    { id: 'score', tool: 'score_books', args: {}, depends_on: ['diagnose'] },
    { id: 'plan', tool: 'reading_plan', args: {}, depends_on: [] },
    { id: 'stall', tool: 'diagnose_stall', args: {}, depends_on: ['activity', 'plan'] },
    { id: 'replan', tool: 'replan', args: {}, depends_on: ['plan', 'score'] },
  ],
  /**
   * 写操作排在读之前：确认成功时，后面那次 `recent_activity` 拿到的是**写入之后**的数字，
   * 界面上不会出现"刚记完，统计还是旧的"。没确认时它照样会跑，正好给确认卡提供候选书目。
   */
  log_progress: [
    { id: 'log', tool: 'log_progress', args: {}, depends_on: [] },
    { id: 'activity', tool: 'recent_activity', args: {}, depends_on: [] },
  ],
};

/**
 * 去掉"需要答案才能跑"的三步，并把指向它们的依赖一并剪掉。
 *
 * 剪依赖不是顺手：`replan` 的 `depends_on` 里写着 `score`，把步骤删了却不剪依赖，
 * `validatePlan` 会立刻报"依赖了不存在的步骤"，整个 run 直接 failed——
 * 症状是"用户只想看一眼排期，系统说没跑成"。
 */
function withoutScoring(steps: readonly StepSpec[]): StepSpec[] {
  const drop = new Set(['diagnose', 'score_books', 'explain_choice']);
  const kept = steps.filter((s) => !drop.has(s.tool));
  const ids = new Set(kept.map((s) => s.id));
  return kept.map((s) => ({ ...s, depends_on: s.depends_on.filter((d) => ids.has(d)) }));
}

/**
 * 生成计划。
 *
 * `rounds` 是**已经问过的轮数**。到 `CLARIFY_MAX_ROUNDS` 还缺关键项，
 * 就不再问第三次——返回空计划，由 runtime 收束成"需要你从问卷入口进"。
 * 反复追问是另一种形式的失败：用户不知道还要答几轮。
 *
 * `text` 只用来给写操作预填分钟数（"今天读了 30 分钟"里的 30）。
 * 它**不参与**任何判断，也不改计划形状——一个入口带进来的自由文本，
 * 不该有能力改变要跑哪几步。
 */
export function planFor(intent: AgentIntent, answers: PartialAnswers, rounds: number, text = ''): AgentPlan {
  if (intent === 'crisis') {
    return { intent, steps: [...STEPS.crisis], clarify: null };
  }
  // 记录时长不需要知道"你想解决什么"。给写操作加一道与它无关的澄清，
  // 用户会以为系统在故意刁难——澄清只该问"缺了就做不下去"的东西。
  if (intent === 'log_progress') {
    const minutes = parseMinutes(text);
    const steps = STEPS.log_progress.map((s) =>
      s.tool === 'log_progress' && minutes !== null ? { ...s, args: { minutes } } : { ...s },
    );
    return { intent, steps, clarify: null };
  }
  /**
   * 复盘与改排期**不问域和标签**。
   *
   * 用户问"我最近读得怎么样"，答案在记录、想读队列和排期里，与"你想解决哪类事"
   * 没有关系；拿两道选择题挡在报告前面，等于告诉他"先填问卷才准看自己的数据"。
   * 缺答案时就把那三步（诊断/打分/解释）去掉，其余照跑——降级，不追问。
   *
   * 这也让 `progress` 从"必须答完两题"变成"随时能看"，而推荐部分仍然要求答案。
   */
  if (intent === 'progress' || intent === 'replan') {
    const full = STEPS[intent];
    const ready = clarifyFor(answers) === null;
    return { intent, steps: ready ? [...full] : withoutScoring(full), clarify: null };
  }
  const clarify = clarifyFor(answers);
  if (clarify !== null) {
    const exhausted = rounds >= CLARIFY_MAX_ROUNDS;
    return { intent, steps: exhausted ? [] : [...STEPS[intent]], clarify: exhausted ? null : clarify };
  }
  return { intent, steps: [...STEPS[intent]], clarify: null };
}

/**
 * 计划校验。四个条件全过才算合法计划：
 * 1. 步数不超上限；2. id 不重复；3. 工具在白名单里；4. 依赖只指向更早的步骤。
 *
 * 第 4 条最容易被忽略，也最容易出真事故：`depends_on` 指向后面的步骤，
 * 执行器会在"参数还没算出来"的时候去调工具，然后拿到一个类型正确、
 * 语义为空的结果——不报错，但答案全错。
 */
export function validatePlan(plan: AgentPlan): PlanCheck {
  const problems: string[] = [];
  if (plan.steps.length > MAX_STEPS) {
    problems.push(`步数 ${plan.steps.length} 超过上限 ${MAX_STEPS}`);
  }
  const seen = new Set<string>();
  for (const [i, s] of plan.steps.entries()) {
    if (seen.has(s.id)) problems.push(`步骤 id 重复：${s.id}`);
    seen.add(s.id);
    if (!isToolName(s.tool)) {
      problems.push(`步骤 ${s.id} 用了未注册工具 ${String(s.tool)}（白名单：${TOOL_NAMES.join('/')}）`);
    }
    for (const dep of s.depends_on) {
      const at = plan.steps.findIndex((x) => x.id === dep);
      if (at < 0) problems.push(`步骤 ${s.id} 依赖了不存在的步骤 ${dep}`);
      else if (at >= i) problems.push(`步骤 ${s.id} 依赖了不早于自己的步骤 ${dep}`);
    }
  }
  if (plan.clarify !== null && plan.clarify.options.length === 0) {
    problems.push(`澄清维度 ${plan.clarify.dimension} 没有任何候选，等于问了个空问题`);
  }
  return { ok: problems.length === 0, problems };
}
