/**
 * 路径图的「候选对生成」层：HTTP 客户端 + embedding 缓存 + 邻居候选。
 *
 * 为什么单独抽：判边脚本（infer-path-graph.mjs）要管提示词、判边、合并、写产物，
 * 修复脚本（repair-path-graph.mjs）只要「指定几对书去问模型」。两边都要用到
 * HTTP 客户端和书目文本，塞在一起就双双超 400 行。这里放数据访问层，
 * 两个脚本只管自己的流程。
 *
 * 缓存策略：embedding 与邻居候选都按内容指纹缓存在 catalog/path/.cache/ 下，
 * 命中就直接复用——重跑判边不该再花钱调 embedding 接口。
 */
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = join(ROOT, 'catalog', 'path', '.cache');
export const EMB_CACHE = join(CACHE_DIR, 'embeddings.json');
export const NEIGH_CACHE = join(CACHE_DIR, 'neighbors.json');

export const TOP_N = 20, MIN_SIM = 0.45, EMB_BATCH = 32;
export const EMB_MODEL = 'embedding-3', EMB_DIM = 512;
export const API_TIMEOUT = 120000;

/** 三个脚本共用一个计数：接口调用次数与重试次数，进日志用 */
export const STATS = { retries: 0, chatCalls: 0, embCalls: 0 };

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const sha256 = (s) => createHash('sha256').update(s).digest('hex');

export async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { return fallback; }
}

export async function writeJson(file, value) {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, typeof value === 'string' ? value : JSON.stringify(value));
}

/** 日志与错误里不能出现 key */
export const redact = (text, key) => String(text ?? '').split(key).join('<redacted>').slice(0, 240);

export function words(v) {
  return Array.isArray(v) ? v.map((x) => String(x ?? '')).filter(Boolean).join(' ') : String(v ?? '');
}

const tagSet = (b) => new Set([...words(b.subject_tags).split(' '), ...words(b.tags).split(' '), words(b.clc_label)].filter(Boolean));

/** CandidateBook fields plus optional subject-shard fields. */
export function bookText(b) {
  if (!b) return '';
  const parts = [b.title, words(b.authors), words(b.publisher),
    words(b.tags), words(b.clc_label), words(b.subject_tags)];
  return parts.filter(Boolean).join(' ').slice(0, 400);
}

/** POST JSON with bounded retries, timeout and no key leakage in errors. */
export async function apiJson(url, body, key, label, attempts = 2) {
  let last = new Error('no attempt');
  for (let i = 1; i <= attempts; i += 1) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), API_TIMEOUT);
    try {
      const res = await fetch(url, { method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
        body: JSON.stringify(body), signal: ctrl.signal });
      const text = await res.text();
      if (!res.ok) throw new Error(label + ' HTTP ' + res.status + ' ' + text.slice(0, 160));
      return JSON.parse(text);
    } catch (e) {
      last = e;
      if (i < attempts) { STATS.retries += 1; await sleep(600 * i); }
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(label + ' failed: ' + redact(last.message, key));
}

/** 逐本算 embedding，按内容哈希缓存；命中缓存的绝不重算 */
export async function ensureEmbeddings(books, env) {
  const cache = await readJson(EMB_CACHE, { model: EMB_MODEL, dim: EMB_DIM, entries: {} });
  if (cache.model !== EMB_MODEL || cache.dim !== EMB_DIM) cache.entries = {};
  const pending = [];
  for (const b of books) {
    const hash = sha256(bookText(b));
    const hit = cache.entries[b.id];
    if (!hit || hit.hash !== hash || !Array.isArray(hit.vector)) pending.push({ id: b.id, hash, text: bookText(b) });
  }
  for (let i = 0; i < pending.length; i += EMB_BATCH) {
    const chunk = pending.slice(i, i + EMB_BATCH);
    const j = await apiJson(env.base + '/embeddings', {
      model: EMB_MODEL, input: chunk.map((c) => c.text), dimensions: EMB_DIM,
    }, env.key, 'embeddings', 3);
    if (!Array.isArray(j.data) || j.data.length !== chunk.length) throw new Error('embeddings returned unexpected data length');
    STATS.embCalls += 1;
    for (let k = 0; k < j.data.length; k += 1) {
      const row = chunk[j.data[k].index ?? k];
      const vec = j.data[k].embedding.map((x) => Math.round(x * 10000) / 10000);
      if (vec.length !== EMB_DIM) throw new Error('embeddings returned wrong dimension');
      cache.entries[row.id] = { hash: row.hash, vector: vec };
    }
    await writeJson(EMB_CACHE, cache);
    await sleep(120);
  }
  return cache;
}

/** GLM embeddings are not unit-length; cosine must divide by both norms. */
function cosine(a, b) {
  let s = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i += 1) { s += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return s / Math.sqrt(na * nb || 1);
}

/**
 * 候选对：语义相近的两本书。
 *
 * preferTags=true 时按 subject_tags 重叠度优先（跑某个学科类目时用，
 * 免得候选全是「计算机」这种大类里的泛用书）。
 */
export async function ensureNeighbors(books, emb, preferTags = false) {
  const fp = sha256((preferTags ? 'tag:' : '') + books.map((b) => b.id + ':' + emb.entries[b.id].hash).join('|'));
  const cached = await readJson(NEIGH_CACHE, null);
  if (cached && cached.fingerprint === fp && Array.isArray(cached.pairs)) return cached.pairs;
  const vecs = books.map((b) => Float32Array.from(emb.entries[b.id].vector));
  const sets = preferTags ? books.map(tagSet) : [];
  const overlap = (j, k) => { let n = 0; for (const t of sets[j]) if (sets[k].has(t)) n += 1; return n; };
  const found = new Map();
  for (let i = 0; i < books.length; i += 1) {
    const near = [];
    for (let j = 0; j < books.length; j += 1) {
      if (i === j) continue;
      const sim = cosine(vecs[i], vecs[j]);
      if (sim >= MIN_SIM) near.push({ j, sim });
    }
    near.sort((x, y) => (preferTags ? overlap(y.j, i) - overlap(x.j, i) : 0) || y.sim - x.sim);
    for (const item of near.slice(0, TOP_N)) {
      const key = pairKeyOf(books[i].id, books[item.j].id);
      const prev = found.get(key);
      if (!prev || item.sim > prev.sim) found.set(key, { a: key.split('|')[0], b: key.split('|')[1], sim: item.sim });
    }
  }
  const pairs = [...found.values()].sort((x, y) => y.sim - x.sim);
  await writeJson(NEIGH_CACHE, { fingerprint: fp, count: pairs.length, pairs });
  return pairs;
}

/** 同一对书的无序键：同层关系本来就是无向的 */
export function pairKeyOf(a, b) {
  const x = String(a ?? ''), y = String(b ?? '');
  return x <= y ? x + '|' + y : y + '|' + x;
}
