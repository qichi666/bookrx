#!/usr/bin/env node
/**
 * Standalone validator for catalog/path/graph.json.
 * Usage: node tools/verify-path-graph.mjs
 * Exits 1 on any violation; prints a short summary otherwise.
 *
 * 除了结构（id 存在、理由不是占位、置信度、环），还查语义一致性——
 * 结构对了不等于说得通，判边脚本当年就是「结构全过、语义全错」：
 *  ① 理由自陈同级、标签却是推进关系 → 报错（判边时的历史债）；
 *  ② 标签说同层、理由却不自证 → 报错（模型随口贴的标签）；
 *  ③ 同层配额两道闸：占比 ≤ 50%、每本书 ≤ 4 个同层替代；
 *  ④ 同一对书只能有一种关系（同层是无向的，按无序对去重）；
 *  ⑤ 运行时同层上限必须与构建期一致（两边各写一份数字，就会各自漂移）。
 *
 * 语义口径来自 tools/path-edge-rules.mjs，与判边脚本共用同一份规则。
 */
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBooks } from './infer-path-graph.mjs';
import {
  findContradictions, pairKeyOf, sameLevelDegree, sameLevelJustified, sameLevelShare,
  SAME_LEVEL_MAX_PER_NODE, SAME_LEVEL_MAX_SHARE,
} from './path-edge-rules.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GRAPH_FILE = join(ROOT, 'public', 'catalog', 'path', 'graph.json');
const RUNTIME_CAP_FILE = join(ROOT, 'src', 'data', 'path-graph.ts');
const KINDS = ['next', 'prereq', 'same-level'];
const MIN_CONF = 0.6;
/** 模型偶尔会按格式吐一句模板话当作理由，内容为空等于没解释——必须挡住 */
const PLACEHOLDER_RATIONALES = [
  'one short chinese sentence',
  '无', '略', 'n/a', 'none', 'tbd', '示例', 'test', '理由',
];
function badRationale(text) {
  const s = String(text ?? '').trim();
  if (s.length < 8) return true;
  return PLACEHOLDER_RATIONALES.includes(s.toLowerCase());
}

/** 只有推进关系有方向，同层边是无向的，不能算进环里 */
function hasCycle(edges) {
  const indeg = new Map();
  const adj = new Map();
  for (const e of edges) {
    if (e.kind === 'same-level') continue;
    if (!adj.has(e.from)) adj.set(e.from, []);
    if (!indeg.has(e.from)) indeg.set(e.from, 0);
    if (!indeg.has(e.to)) indeg.set(e.to, 0);
    adj.get(e.from).push(e.to);
    indeg.set(e.to, indeg.get(e.to) + 1);
  }
  const queue = [...indeg.entries()].filter(([, n]) => n === 0).map(([id]) => id);
  let visited = 0;
  while (queue.length) {
    const id = queue.pop();
    visited += 1;
    for (const to of adj.get(id) || []) {
      const n = indeg.get(to) - 1;
      indeg.set(to, n);
      if (n === 0) queue.push(to);
    }
  }
  return visited !== indeg.size;
}

/** 运行时上限与构建期上限必须是同一个数 */
async function runtimeCapIssues() {
  let src = '';
  try { src = await readFile(RUNTIME_CAP_FILE, 'utf8'); } catch { return ['读不到 src/data/path-graph.ts']; }
  const m = /SAME_LEVEL_MAX_PER_NODE\s*=\s*(\d+)/.exec(src);
  if (!m) return ['src/data/path-graph.ts 里没有 SAME_LEVEL_MAX_PER_NODE，运行时没有同层数量上限'];
  const n = Number(m[1]);
  if (n !== SAME_LEVEL_MAX_PER_NODE) {
    return ['运行时同层上限 ' + n + ' 与构建期 ' + SAME_LEVEL_MAX_PER_NODE + ' 不一致'];
  }
  return [];
}

async function main() {
  let graph;
  try {
    graph = JSON.parse(await readFile(GRAPH_FILE, 'utf8'));
  } catch (e) {
    console.error('[fail] cannot read graph.json: ' + e.message);
    process.exit(1);
  }
  const books = await loadBooks();
  const ids = new Set(books.map((b) => String(b.id)));
  const titleMap = new Map(books.map((b) => [String(b.id), String(b.title ?? '')]));
  const titleOf = (id) => titleMap.get(String(id)) ?? '';
  const issues = [];
  if (!graph || typeof graph !== 'object') issues.push('root is not an object');
  if (typeof graph.generated_at !== 'string' || !graph.generated_at) issues.push('missing generated_at');
  if (typeof graph.model !== 'string' || !graph.model) issues.push('missing model');
  if (!Array.isArray(graph.edges)) issues.push('edges is not an array');
  const edges = Array.isArray(graph.edges) ? graph.edges : [];
  const seen = new Set();
  const clean = [];
  for (let i = 0; i < edges.length; i += 1) {
    const e = edges[i] || {};
    const tag = 'edge[' + i + ']';
    const from = String(e.from ?? '');
    const to = String(e.to ?? '');
    const conf = Number(e.confidence);
    if (!ids.has(from)) issues.push(tag + ' from not in catalog: ' + from);
    if (!ids.has(to)) issues.push(tag + ' to not in catalog: ' + to);
    if (from === to) issues.push(tag + ' self loop');
    if (!KINDS.includes(e.kind)) issues.push(tag + ' bad kind: ' + String(e.kind));
    if (badRationale(e.rationale)) issues.push(tag + ' empty or placeholder rationale: ' + String(e.rationale).slice(0, 40));
    if (!Number.isFinite(conf) || conf < MIN_CONF || conf > 1) issues.push(tag + ' bad confidence');
    if (e.source !== 'ai' && e.source !== 'embedding') issues.push(tag + ' bad source');
    if (e.source === 'embedding' && !graph.fallback_reason) {
      issues.push(tag + ' embedding source without fallback_reason');
    }
    const key = from + '|' + to;
    if (seen.has(key)) issues.push(tag + ' duplicate pair ' + key);
    seen.add(key);
    // 同层是无向关系：A→B 与 B→A 是同一条，不能各存一遍
    const ukey = pairKeyOf({ from, to });
    if (seen.has('u:' + ukey)) issues.push(tag + ' duplicate unordered pair ' + ukey);
    seen.add('u:' + ukey);
    if (from && to && from !== to) clean.push({ from, to, kind: e.kind });
  }
  if (hasCycle(clean)) issues.push('cycle detected in directed edges');

  // ── 语义一致性 ────────────────────────────────────────────────────────
  const contradictions = findContradictions(edges, titleOf);
  for (const c of contradictions) {
    issues.push('edge[' + c.index + '] ' + c.reason + '｜' + titleOf(c.from) + ' → ' + titleOf(c.to) + '｜' + c.rationale);
  }
  let unjustified = 0;
  for (const e of edges) {
    if (String(e.kind) !== 'same-level') continue;
    if (!sameLevelJustified(e.rationale, titleOf(e.from), titleOf(e.to))) {
      unjustified += 1;
      issues.push('same-level 边理由不自证：' + titleOf(e.from) + ' ↔ ' + titleOf(e.to) + '｜' + e.rationale);
    }
  }

  // ── 同层配额 ──────────────────────────────────────────────────────────
  const share = sameLevelShare(edges);
  if (share > SAME_LEVEL_MAX_SHARE) {
    issues.push('同层边占比过高：' + (share * 100).toFixed(1) + '% > ' + (SAME_LEVEL_MAX_SHARE * 100) + '%');
  }
  const degree = sameLevelDegree(edges);
  let maxDegree = 0;
  for (const [id, n] of degree) {
    if (n > maxDegree) maxDegree = n;
    if (n > SAME_LEVEL_MAX_PER_NODE) {
      issues.push('同层替代过多：' + titleOf(id) + ' 有 ' + n + ' 个 > ' + SAME_LEVEL_MAX_PER_NODE);
    }
  }
  issues.push(...(await runtimeCapIssues()));

  const peerCount = edges.filter((e) => e.kind === 'same-level').length;
  if (issues.length) {
    console.error('[fail] ' + issues.length + ' issue(s)');
    for (const issue of issues.slice(0, 20)) console.error('  - ' + issue);
    process.exit(1);
  }
  const tier = { strong: 0, borderline: 0, weak: 0 };
  for (const c of contradictions) tier[c.tier] = (tier[c.tier] || 0) + 1;
  console.log('[semantic] checked=' + edges.length + ' edges, contradictions=' + contradictions.length +
    ' (strong=' + tier.strong + ' borderline=' + tier.borderline + ' weak=' + tier.weak +
    '), unjustified_same_level=' + unjustified);
  console.log('[quota] same-level=' + peerCount + ' share=' + (share * 100).toFixed(1) + '% (limit ' +
    (SAME_LEVEL_MAX_SHARE * 100) + '%), max_per_node=' + maxDegree + ' (limit ' + SAME_LEVEL_MAX_PER_NODE + ')');
  console.log('[ok] graph.json valid: ' + edges.length + ' edges, ' + ids.size + ' catalog books');
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((e) => {
    console.error('[fail] ' + e.message);
    process.exit(1);
  });
}
