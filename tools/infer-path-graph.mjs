#!/usr/bin/env node
/**
 * Build-time path graph inference. Runtime never calls an LLM.
 * Input: candidates/all.json and/or subjects/<clc>.json; output: public/catalog/path/graph.json.
 * Cache: catalog/path/.cache/. AI only links existing ids; never creates books.
 *
 * Usage:
 *   node tools/infer-path-graph.mjs [--clc O,TP] [--limit N] [--max-pairs N] [--dry-run]
 *   node tools/infer-path-graph.mjs --repair [--add-pairs idA,idB] [--dry-run]
 *
 * 语义口径统一放在 tools/path-edge-rules.mjs：判下来的结果先对齐标签（理由说了算），
 * 再去重、拆环、过同层配额，最后才写产物。本文件只管「找候选对 → 问模型 → 写文件」。
 *
 * 提示词只有一套，same-level 是一等公民：当初那套「禁用 same-level」的变体
 * 逼着模型把同层教材硬标成 next，理由里却如实写「同级教材」——自相矛盾的边
 * 就是这么来的。改口径靠配额回收，不靠堵模型的嘴。
 */
import { readFileSync } from 'node:fs';
import { readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applySemantics, findContradictions, pairKeyOf, MIN_CONFIDENCE } from './path-edge-rules.mjs';
import {
  apiJson, bookText, ensureEmbeddings, ensureNeighbors, redact, sha256, sleep,
  readJson, writeJson, STATS, EMB_MODEL,
} from './path-candidates.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ALL_FILE = join(ROOT, 'public', 'catalog', 'candidates', 'all.json');
const SUBJECT_DIR = join(ROOT, 'public', 'catalog', 'subjects');
const PATH_DIR = join(ROOT, 'catalog', 'path'), CACHE_DIR = join(PATH_DIR, '.cache');
// 产物必须在 public/ 下，否则 vite build 不会复制进 dist，
// 运行时 fetch('catalog/path/graph.json') 会拿到 SPA 的 index.html。
const OUT_DIR = join(ROOT, 'public', 'catalog', 'path');
const OUT_FILE = join(OUT_DIR, 'graph.json');
const EDGE_CACHE = join(CACHE_DIR, 'llm-edges.json');

const PAIR_BATCH = 5, PROMPT_VERSION = 'v2';

export function parseArgs(argv) {
  const out = { limit: 0, dryRun: false, maxPairs: 0, clc: [], mergeOnly: false, repair: false, addPairs: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--limit') out.limit = Math.max(0, Number(argv[++i]) || 0);
    else if (a === '--max-pairs') out.maxPairs = Math.max(0, Number(argv[++i]) || 0);
    else if (a === '--clc') out.clc = String(argv[++i] || '').split(',').map((s) => s.trim()).filter((s) => /^[A-Z0-9_]+$/i.test(s));
    else if (a === '--dry-run') out.dryRun = true;
    else if (a === '--merge-only') out.mergeOnly = true;
    else if (a === '--repair') out.repair = true;
    else if (a === '--add-pairs') out.addPairs.push(String(argv[++i] || ''));
  }
  return out;
}

/** Read .env without overwriting real environment variables. Never print values. */
export function loadEnv() {
  let text = '';
  try { text = readFileSync(join(ROOT, '.env'), 'utf8'); } catch { /* injected env */ }
  for (const line of text.split('\n')) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  const key = process.env.ZHIPU_API_KEY || '';
  if (!key) throw new Error('missing ZHIPU_API_KEY in .env');
  const base = (process.env.ZHIPU_BASE_URL || 'https://open.bigmodel.cn/api/paas/v4').replace(/\/$/, '');
  return { key, base, model: process.env.ZHIPU_MODEL || 'glm-5.3-flash' };
}

/** Load all.json plus all subject shards, or only the requested clc shards. */
export async function loadBooks(clcCodes = []) {
  const files = clcCodes.length ? clcCodes.map((c) => join(SUBJECT_DIR, c + '.json')) : [ALL_FILE];
  if (!clcCodes.length) {
    try { for (const n of await readdir(SUBJECT_DIR)) if (n.endsWith('.json')) files.push(join(SUBJECT_DIR, n)); } catch { /* optional */ }
  }
  const byId = new Map();
  for (const file of files) {
    const rows = await readJson(file, null);
    if (!Array.isArray(rows)) continue;
    for (const b of rows) {
      const id = String(b?.id ?? b?.isbn ?? '').trim();
      if (!id || !b?.title || byId.has(id)) continue;
      byId.set(id, { ...b, id });
    }
  }
  return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

const SYSTEM = [
  'You edit learning paths for a book app. Judge each pair using only the supplied book text.',
  'For pair (from, to): next = after reading from, read to as the further/deeper step;',
  'prereq = from must be read before to, to builds on from;',
  'same-level = both books sit at the same level and can replace each other, neither is a prerequisite of the other.',
  'same-level is a first-class answer: two peer textbooks on the same topic, two books covering the same ground at the same depth,',
  'or two editions of the same work are all same-level. Never invent a reading order when no real order exists.',
  'For same-level write a symmetric rationale (the two are at the same level / interchangeable), never "read A then read B".',
  'For next/prereq write a rationale that states the step relation (what the second book adds, or what it depends on).',
  'Return strict JSON only: {"edges":[{"i":0,"kind":"next","rationale":"one short Chinese sentence","confidence":0.8}]}.',
  'One item per input pair, i must match the input index. Do not add markdown or extra keys.',
].join('\n');

function judgeUser(pairs, byId) {
  const rows = pairs.map((p, i) => ({ i,
    from: { id: p.a, text: bookText(byId.get(p.a)) },
    to: { id: p.b, text: bookText(byId.get(p.b)) } }));
  return 'PAIRS ' + JSON.stringify(rows);
}

function extractJson(text) {
  const s = String(text || '');
  const start = Math.min(...['{', '['].map((c) => s.indexOf(c)).filter((n) => n >= 0));
  const end = Math.max(s.lastIndexOf('}'), s.lastIndexOf(']'));
  if (!Number.isFinite(start) || end <= start) throw new Error('no JSON object in response');
  return s.slice(start, end + 1);
}

async function judgeBatch(pairs, byId, env) {
  const body = { model: env.model,
    messages: [{ role: 'system', content: SYSTEM },
      { role: 'user', content: judgeUser(pairs, byId) }],
    max_tokens: 4096, temperature: 0 };
  let last;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const j = await apiJson(env.base + '/chat/completions', body, env.key, 'chat', 2);
      STATS.chatCalls += 1;
      const msg = j.choices?.[0]?.message ?? {};
      const parsed = JSON.parse(extractJson(msg.content || msg.reasoning_content || ''));
      if (!Array.isArray(parsed.edges)) throw new Error('missing edges array');
      return parsed.edges;
    } catch (e) {
      last = e;
      if (attempt === 1) await sleep(800);
    }
  }
  throw last;
}

/**
 * 判一批书对。返回 Map<全局下标, 原始判边结果>。
 *
 * 模型偶尔会漏掉几项或把下标写乱，所以：先按下标对齐，缺的下标再单独问一次
 * （小批重试，比整批重问便宜得多，也比「缺了就丢」可靠）。
 */
export async function judgeAll(pairs, byId, env, onProgress) {
  const out = new Map();
  let failed = 0, firstError = '';
  for (let i = 0; i < pairs.length; i += PAIR_BATCH) {
    const batch = pairs.slice(i, i + PAIR_BATCH);
    const found = new Map();
    try {
      const results = await judgeBatch(batch, byId, env);
      for (const r of results) {
        const idx = Number(r?.i);
        if (Number.isInteger(idx) && idx >= 0 && idx < batch.length) found.set(idx, r);
      }
      for (let k = 0; k < batch.length; k += 1) if (!found.has(k) && results[k]) found.set(k, results[k]);
    } catch (e) {
      firstError ||= redact(e.message, env.key);
    }
    const gap = batch.map((_, k) => k).filter((k) => !found.has(k));
    if (gap.length > 0 && gap.length < batch.length) {
      try {
        const sub = gap.map((k) => batch[k]);
        const results = await judgeBatch(sub, byId, env);
        for (const r of results) {
          const idx = Number(r?.i);
          if (Number.isInteger(idx) && idx >= 0 && idx < sub.length) found.set(gap[idx], r);
        }
      } catch (e) {
        firstError ||= redact(e.message, env.key);
      }
    }
    for (let k = 0; k < batch.length; k += 1) {
      const r = found.get(k);
      if (!r) { failed += 1; continue; }
      out.set(i + k, { ...r, from: batch[k].a, to: batch[k].b });
    }
    if (onProgress) onProgress(out.size, pairs.length, failed);
    await sleep(150);
  }
  return { judged: out, failed, firstError };
}

/** 原始判边结果 → 图里的边（字段对齐 + 置信度门槛） */
export function toEdge(raw, source = 'ai') {
  const kind = String(raw?.kind ?? '');
  const rationale = String(raw?.rationale ?? '').trim();
  const confidence = Number(raw?.confidence);
  if (!['next', 'prereq', 'same-level'].includes(kind)) return null;
  if (!rationale || /one short Chinese sentence|strict JSON/i.test(rationale)) return null;
  if (!Number.isFinite(confidence) || confidence < MIN_CONFIDENCE || confidence > 1) return null;
  return { from: String(raw.from ?? ''), to: String(raw.to ?? ''), kind, rationale,
    confidence: Math.round(confidence * 1000) / 1000, source };
}

/**
 * 把新判出来的边并进旧图：新判的边覆盖同一对书的旧边（理由更新鲜），
 * 覆盖用无序对做键——同层关系本来就是无向的。
 */
export function mergeByPair(prevEdges, freshEdges) {
  const fresh = new Map();
  for (const e of freshEdges) fresh.set(pairKeyOf(e), e);
  const kept = prevEdges.filter((e) => !fresh.has(pairKeyOf(e)));
  return [...kept, ...fresh.values()];
}

export async function writeGraph(edges, model, embModel, fallbackReason) {
  const out = { generated_at: new Date().toISOString(), model, embedding_model: embModel, edges };
  if (fallbackReason) out.fallback_reason = fallbackReason;
  await writeJson(OUT_FILE, JSON.stringify(out, null, 2) + '\n');
  return out;
}

/** 找出图里「理由自陈同级、标签却是推进关系」的边，只重判这些对 + 手工指定的补充对 */
async function runRepair(args, env, started) {
  const books = await loadBooks([]);
  const byId = new Map(books.map((b) => [b.id, b]));
  const titleOf = (id) => String(byId.get(String(id))?.title ?? '');
  const prev = await readJson(OUT_FILE, null);
  const prevEdges = Array.isArray(prev?.edges) ? prev.edges : [];
  if (prevEdges.length === 0) throw new Error('graph.json has no edges to repair');

  const bad = findContradictions(prevEdges, titleOf);
  const targets = new Map();
  for (const c of bad) {
    const key = pairKeyOf(c);
    if (!targets.has(key)) targets.set(key, { a: c.from, b: c.to, why: c.reason });
  }
  for (const spec of args.addPairs) {
    const [a, b] = String(spec).split(',').map((x) => x.trim()).filter(Boolean);
    if (!a || !b) throw new Error('--add-pairs needs idA,idB');
    if (!byId.has(a) || !byId.has(b)) throw new Error('--add-pairs ids not in catalog: ' + a + ',' + b);
    targets.set(pairKeyOf({ from: a, to: b }), { a, b, why: 'manual add-pairs' });
  }
  const pairs = [...targets.values()];
  console.log('repair: books=' + books.length + ' edges=' + prevEdges.length +
    ' contradictions=' + bad.length + ' pairs_to_judge=' + pairs.length +
    ' elapsed_ms=' + (Date.now() - started));
  for (const p of pairs) {
    console.log('  ' + titleOf(p.a) + ' => ' + titleOf(p.b) + '  [' + p.why + ']');
  }
  if (args.dryRun) { console.log('[dry-run] no LLM calls, graph.json untouched'); return; }

  const run = await judgeAll(pairs, byId, env,
    (n, total, f) => console.log('  judged=' + n + '/' + total + ' failed=' + f + ' elapsed_ms=' + (Date.now() - started)));
  const fresh = [];
  for (const r of run.judged.values()) {
    const e = toEdge(r);
    if (e) fresh.push(e);
  }
  for (const e of fresh) {
    console.log('  fresh ' + e.kind + '｜' + titleOf(e.from) + ' → ' + titleOf(e.to) + '｜' + e.rationale);
  }
  const applied = applySemantics(mergeByPair(prevEdges, fresh), titleOf);
  const out = await writeGraph(applied.edges, env.model, EMB_MODEL,
    run.failed > 0 ? 'some pairs failed to judge: ' + (run.firstError || 'unknown error') : '');
  console.log('repair: edges=' + out.edges.length + ' fresh=' + fresh.length +
    ' failed=' + run.failed + ' stats=' + JSON.stringify(applied.stats) +
    ' chat_calls=' + STATS.chatCalls + ' elapsed_ms=' + (Date.now() - started));
}

async function main() {
  const started = Date.now();
  const args = parseArgs(process.argv.slice(2));
  const env = loadEnv();
  if (args.repair) { await runRepair(args, env, started); return; }

  // --clc 只影响「候选对怎么挑」（同 subject_tags 的邻居优先），不再影响标签口径。
  const preferTags = args.clc.length > 0;
  let books = await loadBooks(args.clc);
  if (args.limit) books = books.slice(0, args.limit);
  if (!books.length) throw new Error('no books found in catalog');
  const emb = await ensureEmbeddings(books, env);
  const pairs = await ensureNeighbors(books, emb, preferTags);
  console.log('clc=' + (args.clc.join(',') || 'all') + ' books=' + books.length +
    ' candidate_pairs=' + pairs.length + ' retries=' + STATS.retries + ' elapsed_ms=' + (Date.now() - started));
  if (args.dryRun) {
    for (const p of pairs.slice(0, 10)) console.log('  ' + p.a + ' -> ' + p.b + ' sim=' + p.sim.toFixed(3));
    console.log('[dry-run] no LLM calls, no graph.json written');
    return;
  }
  const edgeCache = await readJson(EDGE_CACHE, { model: env.model, prompt: PROMPT_VERSION, entries: {} });
  if (edgeCache.model !== env.model || edgeCache.prompt !== PROMPT_VERSION) edgeCache.entries = {};
  const byId = new Map(books.map((b) => [b.id, b]));
  const raw = [], pending = [];
  const targets = args.maxPairs ? pairs.slice(0, args.maxPairs) : pairs;
  for (const p of targets) {
    const key = pairKeyOf(p.a, p.b);
    const fp = sha256(key + ':' + emb.entries[p.a].hash + ':' + emb.entries[p.b].hash);
    const hit = edgeCache.entries[key];
    if (hit && hit.fp === fp && hit.result) raw.push({ ...hit.result, from: p.a, to: p.b });
    else pending.push({ ...p, key, fp });
  }
  if (args.mergeOnly) pending.length = 0;
  const run = await judgeAll(pending, byId, env, (n, total, f) => {
    console.log('  judged=' + n + '/' + total + ' failed=' + f + ' elapsed_ms=' + (Date.now() - started));
  });
  for (const [idx, r] of run.judged) {
    const p = pending[idx];
    const result = { kind: String(r.kind ?? ''), rationale: String(r.rationale ?? '').trim(),
      confidence: Number(r.confidence), source: 'ai' };
    edgeCache.entries[p.key] = { fp: p.fp, result };
    raw.push({ ...result, from: p.a, to: p.b });
  }
  await writeJson(EDGE_CACHE, edgeCache);
  let fallbackReason = '';
  if (pending.length && run.judged.size === 0) {
    fallbackReason = 'chat judgments all failed: ' + (run.firstError || 'unknown error');
    for (const p of pending) raw.push({ from: p.a, to: p.b, kind: 'same-level',
      rationale: 'semantic similarity ' + p.sim.toFixed(2) + ', LLM unavailable',
      confidence: Math.max(MIN_CONFIDENCE, Math.min(0.95, p.sim)), source: 'embedding' });
  }
  const fresh = [];
  for (const r of raw) { const e = toEdge(r, r.source === 'embedding' ? 'embedding' : 'ai'); if (e) fresh.push(e); }
  const prev = await readJson(OUT_FILE, null);
  const prevEdges = Array.isArray(prev?.edges) ? prev.edges : [];
  // 书名查找要用全量目录：本次只跑了某个类目，旧边里的别的类目也得能判语义。
  const allBooks = await loadBooks([]);
  const titleMap = new Map(allBooks.map((b) => [b.id, b.title]));
  const titleOf = (id) => String(titleMap.get(String(id)) ?? '');
  const applied = applySemantics(mergeByPair(prevEdges, fresh), titleOf);
  const out = await writeGraph(applied.edges, env.model, EMB_MODEL, fallbackReason);
  console.log('edges=' + out.edges.length + ' judged=' + run.judged.size + ' failed=' + run.failed +
    ' stats=' + JSON.stringify(applied.stats) + ' chat_calls=' + STATS.chatCalls +
    ' emb_calls=' + STATS.embCalls + ' retries=' + STATS.retries + ' elapsed_ms=' + (Date.now() - started));
  if (fallbackReason) console.log('[fallback] ' + fallbackReason);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((e) => {
    console.error('[error] ' + e.message);
    process.exit(1);
  });
}
