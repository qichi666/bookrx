#!/usr/bin/env node
/**
 * 路径图语义审计：把「哪些边说得通、哪些边自相矛盾、误伤风险在哪」摊开给人看。
 *
 * 用法：node tools/path-edge-audit.mjs
 *
 * 与 verify-path-graph.mjs 的分工：
 *  - verify 是闸门（有问题就退出 1），供 npm run check 用；
 *  - audit 是报告（只打印，不失败），用来核对词表校准、看清误伤在哪一档。
 *
 * 三档判定的误伤基线（2026-12 用 39 条真实边回放校准）：
 *  - strong 档（同级 / 可互相替代）：8 条命中全是真矛盾，误伤 0；
 *  - borderline 档（水平相近 / 姊妹篇）：需要理由里没有推进信号词才成立；
 *  - weak 档（巩固 / 同为…教材）：还要两本书标题同族才成立。
 */
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBooks } from './infer-path-graph.mjs';
import {
  claimsSameLevel, findContradictions, sameLevelDegree, sameLevelShare, weakSameLevel,
  SAME_LEVEL_MAX_PER_NODE, SAME_LEVEL_MAX_SHARE,
} from './path-edge-rules.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GRAPH_FILE = join(ROOT, 'public', 'catalog', 'path', 'graph.json');

async function main() {
  const graph = JSON.parse(await readFile(GRAPH_FILE, 'utf8'));
  const books = await loadBooks();
  const title = new Map(books.map((b) => [String(b.id), String(b.title ?? '')]));
  const titleOf = (id) => title.get(String(id)) ?? '';
  const edges = Array.isArray(graph.edges) ? graph.edges : [];

  const kindCount = {};
  for (const e of edges) kindCount[e.kind] = (kindCount[e.kind] || 0) + 1;
  console.log('总边数 ' + edges.length + '｜关系分布 ' + JSON.stringify(kindCount));

  const cons = findContradictions(edges, titleOf);
  const tier = { strong: 0, borderline: 0, weak: 0 };
  for (const c of cons) tier[c.tier] = (tier[c.tier] || 0) + 1;
  console.log('\n[1] 语义矛盾边 ' + cons.length + ' 条（strong=' + tier.strong +
    ' borderline=' + tier.borderline + ' weak=' + tier.weak + '）');
  for (const c of cons) {
    console.log('  [' + c.tier + '] ' + titleOf(c.from) + ' → ' + titleOf(c.to));
    console.log('        理由 ' + c.rationale);
    console.log('        命中 ' + c.words.join('、'));
  }

  console.log('\n[2] 弱档词命中但未判同级的边（误伤候选，逐条看理由里有没有推进信号）');
  let risk = 0;
  for (const e of edges) {
    const words = weakSameLevel(e.rationale);
    if (words.length === 0) continue;
    const claim = claimsSameLevel(e.rationale, titleOf(e.from), titleOf(e.to));
    if (claim.claimed) continue;
    risk += 1;
    console.log('  ' + titleOf(e.from) + ' → ' + titleOf(e.to));
    console.log('        理由 ' + e.rationale);
    console.log('        弱词 ' + words.join('、') + '｜推进信号 ' +
      (claim.progression.length ? claim.progression.join('、') : '无'));
  }
  if (risk === 0) console.log('  （无）');

  console.log('\n[3] 同层边（互相替代，不是先后）');
  for (const e of edges) {
    if (e.kind !== 'same-level') continue;
    console.log('  ' + titleOf(e.from) + ' ↔ ' + titleOf(e.to) + '｜' + e.rationale);
  }

  const degree = sameLevelDegree(edges);
  let max = 0, maxId = '';
  for (const [id, n] of degree) if (n > max) { max = n; maxId = id; }
  const share = sameLevelShare(edges);
  console.log('\n[4] 同层配额：占比 ' + (share * 100).toFixed(1) + '%（上限 ' +
    (SAME_LEVEL_MAX_SHARE * 100) + '%），单本最多 ' + max + ' 个（上限 ' + SAME_LEVEL_MAX_PER_NODE +
    '）' + (maxId ? '｜最多的一本：' + titleOf(maxId) : ''));
  console.log('[audit] 矛盾 ' + cons.length + ' 条；误伤候选 ' + risk + ' 条（候选≠误伤，需人看理由）');
}

main().catch((e) => {
  console.error('[fail] ' + e.message);
  process.exit(1);
});
