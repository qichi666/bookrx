#!/usr/bin/env node
/**
 * Agent 层边界门禁。
 *
 * 为什么需要它：`src/agent/` 里"谁能碰领域代码"这条规矩，靠注释是守不住的。
 * 一次着急加功能，视图就会直接 import `domain/scoring` 拿分数，
 * 于是"判断层只有一个入口"这件事当天就没了，而且不报错。
 *
 * 查七条，任何一条不过就红：
 *   A1 agent 层文件齐全（缺文件说明被删了或被改名了）
 *   A2 只有能力卡（tool-*）允许运行时 import @/domain | @/engine | @/storage
 *   A3 contracts.ts 不许有任何运行时 import（它只能有类型）
 *   A4 runtime 里危机闸门必须出现在 planFor 之前（顺序错了就等于没有闸门）
 *   A5 步数与澄清轮数的上限常量必须被 runtime / planner 真正引用
 *   A6 写操作工具必须标 requires_confirmation
 *   A8 危机号码只允许由 CrisisContacts.vue 渲染（`tel:` 链接单一来源）
 *
 * 扫到 0 个文件直接判失败：空目录也要算红，不能"没东西可查就通过"。
 */

import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const AGENT_DIR = join(ROOT, 'src', 'agent');
const REQUIRED = [
  'contracts.ts',
  'tools.ts',
  'tool-meta.ts',
  'tool-care.ts',
  'tool-score.ts',
  'tool-record.ts',
  'tool-plan.ts',
  'planner.ts',
  'runtime.ts',
  'collect.ts',
  'state.ts',
  'index.ts',
];

/**
 * 允许 import 领域代码的白名单：只有能力卡。
 * `tools.ts` 是注册表，`tool-meta.ts` 只有元数据，两者都不该知道业务。
 */
const DOMAIN_CARDS = new Set(['tool-care.ts', 'tool-score.ts', 'tool-record.ts', 'tool-plan.ts']);
const FORBIDDEN_PREFIX = /from '@\/(domain|engine|storage)\//;

const problems = [];
const note = (id, msg) => problems.push(`[${id}] ${msg}`);

function read(file) {
  return readFileSync(join(AGENT_DIR, file), 'utf8');
}

/** 只取"真的会在运行时产生依赖"的 import 行；`import type` 在编译后被擦除，不算。 */
function runtimeImportLines(src) {
  return src
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('import') && !l.startsWith('import type'));
}

if (!existsSync(AGENT_DIR)) {
  console.error('[A1] src/agent 目录不存在 —— Agent 层被删了？');
  process.exit(1);
}

const files = readdirSync(AGENT_DIR).filter((f) => f.endsWith('.ts'));
if (files.length === 0) {
  console.error('[A1] src/agent 下没有任何 .ts 文件 —— 空目录不算通过');
  process.exit(1);
}

for (const f of REQUIRED) {
  if (!files.includes(f)) note('A1', `缺少必需文件 ${f}`);
}

for (const f of files) {
  const src = read(f);
  const imports = runtimeImportLines(src).filter((l) => FORBIDDEN_PREFIX.test(l));
  if (!DOMAIN_CARDS.has(f) && imports.length > 0) {
    note('A2', `${f} 直接 import 了领域代码（只允许 ${[...DOMAIN_CARDS].join(' / ')}）：\n    ${imports.join('\n    ')}`);
  }
  if (f === 'contracts.ts' && runtimeImportLines(src).length > 0) {
    note('A3', `contracts.ts 出现了运行时 import：\n    ${runtimeImportLines(src).join('\n    ')}`);
  }
}

const runtimeSrc = read('runtime.ts');
const gateAt = runtimeSrc.indexOf('detectCrisis(');
const planAt = runtimeSrc.indexOf('planFor(');
if (gateAt < 0) note('A4', 'runtime.ts 里找不到 detectCrisis —— 危机闸门不见了');
if (planAt < 0) note('A4', 'runtime.ts 里找不到 planFor —— 计划没有生成点？');
if (gateAt >= 0 && planAt >= 0 && gateAt > planAt) {
  note('A4', '危机闸门出现在 planFor 之后：这等于把闸门做成了计划的一个分支');
}

const plannerSrc = read('planner.ts');
if (!/MAX_STEPS/.test(runtimeSrc)) note('A5', 'runtime.ts 没有引用 MAX_STEPS —— 步数上限形同虚设');
if (!/CLARIFY_MAX_ROUNDS/.test(plannerSrc)) note('A5', 'planner.ts 没有引用 CLARIFY_MAX_ROUNDS —— 澄清可能无限问下去');

const toolsSrc = read('tool-meta.ts');
for (const name of ['log_progress']) {
  if (!new RegExp(`name: '${name}'[\\s\\S]{0,240}requires_confirmation: true`).test(toolsSrc)) {
    note('A6', `写操作工具 ${name} 没有标 requires_confirmation: true`);
  }
}

/* 只允许视图层从 index.ts 进；直接摸 runtime / tools 会让边界又变回约定。 */
const viewsDir = join(ROOT, 'src', 'views');
if (existsSync(viewsDir)) {
  for (const f of readdirSync(viewsDir).filter((x) => x.endsWith('.vue'))) {
    const src = readFileSync(join(viewsDir, f), 'utf8');
    if (/from '@\/agent\/(?!index\.js)/.test(src)) {
      note('A7', `src/views/${f} 绕过了 agent/index.ts 直接 import 内部模块`);
    }
    if (FORBIDDEN_PREFIX.test(src) && /agent/.test(src)) {
      note('A7', `src/views/${f} 同时 import 了 agent 与领域代码，边界失效`);
    }
  }
}

/*
 * A8：危机号码的渲染只能有一处。
 *
 * 起因是一个真实缺陷：Agent 结果页自己写了一版 `v-for` 生成 `tel:` 链接，
 * 漏掉分隔符，把「120」「110」拼成了「120110」——看着像第三个号码。
 * 危机号码写错不是排版问题，所以这条不靠自觉，靠门禁数。
 *
 * 判据两条，缺一不可：
 *   a) 文件里出现了 `tel:` 链接的拼接（`tel:${…}` / `'tel:' + …` / `href="tel:`）；
 *   b) 文件渲染了危机通道（`.channels`）却没有引用 `CrisisContacts`。
 * (b) 是给 (a) 兜底的：`telHref(t)` 这种"号码拼在函数里"的写法绕得过正则，
 * 但只要它还在遍历危机通道，就得复用那个组件。
 *
 * 这条是**启发式**（fail-closed）：注释里写一句 `href="tel:` 也会红。
 * 宁可误报一次让人改注释，也不要漏掉一个真把号码拼错的页面。
 */
const TEL_ALLOWED = join('src', 'components', 'CrisisContacts.vue');
const TEL_LINK = /tel:\$?\{|href\s*=\s*["']tel:|["']tel:["']\s*\+|`tel:`\s*\+/;
const CRISIS_CHANNELS = /\.channels\b/;
const USES_CONTACTS = /CrisisContacts/;

function walkVue(dir, out = []) {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, ent.name);
    if (ent.isDirectory()) walkVue(full, out);
    else if (ent.name.endsWith('.vue')) out.push(full);
  }
  return out;
}

const srcDir = join(ROOT, 'src');
const vueFiles = existsSync(srcDir) ? walkVue(srcDir) : [];
if (vueFiles.length === 0) {
  // 三态纪律：扫到 0 个文件不是"通过"，是"扫错了地方"
  note('A8', 'src 下没有扫到任何 .vue 文件 —— 目录结构变了？这条门禁现在是空跑');
} else {
  for (const full of vueFiles) {
    const rel = relative(ROOT, full);
    if (rel === TEL_ALLOWED) continue;
    const src = readFileSync(full, 'utf8');
    if (TEL_LINK.test(src)) {
      note('A8', `${rel} 自己拼了 tel: 链接 —— 危机号码只允许 CrisisContacts.vue 渲染（否则分隔符迟早漏一个）`);
    } else if (CRISIS_CHANNELS.test(src) && !USES_CONTACTS.test(src)) {
      note('A8', `${rel} 渲染了危机通道却没复用 CrisisContacts —— 号码的渲染方式应收敛在一处`);
    }
  }
}

if (problems.length > 0) {
  console.error('Agent 边界门禁未通过：');
  for (const p of problems) console.error('  ' + p);
  console.error(`\n检查范围：${relative(ROOT, AGENT_DIR)}（${files.length} 个文件）`);
  process.exit(1);
}

console.log(
  `Agent 边界门禁通过：${files.length} 个文件，6 条规则（A1–A6）+ 视图入口 A7 + 危机号码单一来源 A8（${vueFiles.length} 个 .vue）`,
);
