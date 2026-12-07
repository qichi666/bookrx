#!/usr/bin/env node
/**
 * 校验学科书目分片（构建期工具，可单独运行）。
 *
 * 用法：node tools/verify-subjects.mjs
 * 检查：schema、id 唯一、clc 合法、subject_tags 与标签表一致、index 与实际文件一致、
 *       运行时词表 src/data/subject-tags.ts 与标签表严格对齐。
 */
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bucketOf } from './build-candidates.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW_FILE = path.join(ROOT, 'catalog', 'raw', 'douban-subjects.jsonl');
const TAG_MAP = path.join(ROOT, 'catalog', 'subject-tag-map.json');
const RUNTIME_TAGS = path.join(ROOT, 'src', 'data', 'subject-tags.ts');
const DISTRESS_KEYWORDS = path.join(ROOT, 'src', 'data', 'free-text-keywords.ts');
const OUT_DIR = path.join(ROOT, 'public', 'catalog', 'subjects');
const CURRENT_YEAR = new Date().getFullYear();

const errors = [];
const fail = (msg) => {
  if (errors.length < 50) errors.push(msg);
  else errors.count = (errors.count || 50) + 1;
};

function isStrArray(v) {
  return Array.isArray(v) && v.every((x) => typeof x === 'string' && x.length > 0);
}

/**
 * 运行时词表与标签表必须严格对齐：
 * 标签集一一对应、clc / clcLabel 完全一致、别名非空。
 * 两边不一致时，浏览器端会按一个本地没有的标签去搜 —— 结果必然是空。
 */
async function checkRuntimeTags(map) {
  let src;
  try {
    src = await readFile(RUNTIME_TAGS, 'utf8');
  } catch (e) {
    fail(`运行时词表读不到: ${e.message}`);
    return;
  }
  const re = /\{\s*tag:\s*'([^']+)',\s*clc:\s*'([^']+)',\s*clcLabel:\s*'([^']+)',\s*aliases:\s*\[([^\]]*)\]\s*\}/g;
  const runtime = new Map();
  let m;
  while ((m = re.exec(src)) !== null) {
    const [, tag, clc, clcLabel, aliasBlock] = m;
    if (runtime.has(tag)) fail(`运行时词表重复标签 ${tag}`);
    const aliases = [...aliasBlock.matchAll(/'([^']*)'/g)].map((x) => x[1]);
    runtime.set(tag, { clc, clcLabel, aliases });
  }
  if (runtime.size === 0) fail('运行时词表解析不出任何条目（结构变了？）');

  for (const t of map.tags) {
    const r = runtime.get(t.tag);
    if (!r) {
      fail(`运行时词表缺少标签 ${t.tag}`);
      continue;
    }
    if (r.clc !== t.clc) fail(`运行时词表 ${t.tag}: clc=${r.clc} 与标签表 ${t.clc} 不一致`);
    if (r.clcLabel !== t.clc_label) fail(`运行时词表 ${t.tag}: clcLabel=${r.clcLabel} 与标签表 ${t.clc_label} 不一致`);
    if (r.aliases.length === 0) fail(`运行时词表 ${t.tag}: 别名为空`);
    if (r.aliases.some((a) => a.trim() === '')) fail(`运行时词表 ${t.tag}: 别名含空串`);
  }
  for (const tag of runtime.keys()) {
    if (!map.tags.some((t) => t.tag === tag)) fail(`运行时词表多出标签 ${tag}（标签表里没有）`);
  }

  await checkDistressCollision(runtime);
}

/**
 * 别名不许是困境词的子串。
 *
 * 为什么：意图分类里「命中学科词表」优先于「命中困境词」，所以一个别名
 * 只要是困境词的子串，就会把「我不会表达」这类**难受的话**抢成学科检索——
 * 用户看到的不是问卷，而是几本写作教材。这是把系统的核心能力弄丢，
 * 而且丢得很安静（测试全绿，因为没有任何用例断言「我会表达」仍走问卷）。
 */
async function checkDistressCollision(runtime) {
  let src;
  try {
    src = await readFile(DISTRESS_KEYWORDS, 'utf8');
  } catch {
    return; // 词表不在就跳过：不该因为读不到别人的文件就红
  }
  // 只取数组字面量里的字符串（键名带连字符，不参与匹配）
  const phrases = [...src.matchAll(/\[([^\]]*)\]/g)]
    .flatMap((block) => [...block[1].matchAll(/'([^']*)'/g)].map((x) => x[1]))
    .filter((s) => s.length >= 2);
  for (const [tag, r] of runtime) {
    for (const a of [tag, ...r.aliases]) {
      for (const p of phrases) {
        if (p.includes(a)) fail(`运行时词表 ${tag}: 别名「${a}」是困境词「${p}」的子串，会抢走困境提问`);
      }
    }
  }
}

function checkRecord(rec, clc, clcLabel, tagToClc, file, i) {
  const at = `${file}[${i}]`;
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) {
    fail(`${at}: 记录不是对象`);
    return null;
  }
  if (typeof rec.id !== 'string' || !/^\d{4,12}$/.test(rec.id)) fail(`${at}: id 非法`);
  if (typeof rec.title !== 'string' || !rec.title.trim()) fail(`${at}: title 非法`);
  if (typeof rec.subtitle !== 'string') fail(`${at}: subtitle 非法`);
  if (!isStrArray(rec.authors)) fail(`${at}: authors 非法`);
  if (typeof rec.publisher !== 'string') fail(`${at}: publisher 非法`);
  if (rec.year !== null && (!Number.isInteger(rec.year) || rec.year < 1800 || rec.year > CURRENT_YEAR + 1)) {
    fail(`${at}: year 非法`);
  }
  if (rec.q !== null && (typeof rec.q !== 'number' || Number.isNaN(rec.q) || rec.q < 0 || rec.q > 1)) {
    fail(`${at}: q 非法`);
  }
  if (rec.bucket !== bucketOf(rec.q)) fail(`${at}: bucket 与 q 不一致`);
  if (rec.votes !== null && (!Number.isInteger(rec.votes) || rec.votes < 0 || rec.votes > 100000000)) {
    fail(`${at}: votes 非法`);
  }
  if (!isStrArray(rec.tags)) fail(`${at}: tags 非法`);
  if (!isStrArray(rec.domains)) fail(`${at}: domains 非法`);
  if (typeof rec.url !== 'string' || rec.url !== `https://book.douban.com/subject/${rec.id}/`) {
    fail(`${at}: url 非法`);
  }
  if (rec.clc !== clc) fail(`${at}: clc=${rec.clc} 与分片 ${clc} 不一致`);
  if (rec.clc_label !== clcLabel) fail(`${at}: clc_label=${rec.clc_label} 与映射 ${clcLabel} 不一致`);
  if (!isStrArray(rec.subject_tags)) {
    fail(`${at}: subject_tags 非法`);
    return rec;
  }
  for (const tag of rec.subject_tags) {
    if (!Array.isArray(rec.tags) || !rec.tags.includes(tag)) fail(`${at}: subject_tags 含未列入 tags 的 ${tag}`);
    if (tagToClc.get(tag) !== clc) fail(`${at}: subject_tags 的 ${tag} 不属于 ${clc}`);
  }
  return rec;
}

async function main() {
  const map = JSON.parse(await readFile(TAG_MAP, 'utf8'));
  const tagToClc = new Map(map.tags.map((t) => [t.tag, t.clc]));
  // 学科分组按**标签 -> 分组**的映射算，与 build-subjects.mjs 同一口径。
  // 早先这里按书里的豆瓣 domains 字段算，两者是不同的东西：豆瓣给一本书打的
  // 标签跨学科（历史散文也会带 literature），照 domains 数出来的分组跟索引
  // 对不上——索引记的是"带这个学科标签的书有多少"，那就该照标签算。
  const domainOfTag = new Map(map.tags.map((t) => [t.tag, t.domain_group]));
  const allowedClc = new Set(Object.keys(map.clc_labels));
  for (const t of map.tags) {
    if (!allowedClc.has(t.clc)) fail(`标签表 ${t.tag}: clc=${t.clc} 未在 clc_labels 中`);
    if (t.clc_label !== map.clc_labels[t.clc]) fail(`标签表 ${t.tag}: clc_label 与 clc_labels 不一致`);
  }
  await checkRuntimeTags(map);

  let index;
  try {
    index = JSON.parse(await readFile(path.join(OUT_DIR, 'index.json'), 'utf8'));
  } catch (e) {
    fail(`index.json 无法读取: ${e.message}`);
    report();
    return;
  }
  if (typeof index.generated_at !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(index.generated_at)) {
    fail('index.generated_at 非法');
  }
  if (!Number.isInteger(index.total) || index.total < 0) fail('index.total 非法');
  if (!Number.isInteger(index.shard_total) || index.shard_total < 0) fail('index.shard_total 非法');
  if (!index.by_clc || typeof index.by_clc !== 'object' || Array.isArray(index.by_clc)) {
    fail('index.by_clc 非法');
    report();
    return;
  }

  if (existsSync(RAW_FILE)) {
    const raw = await readFile(RAW_FILE, 'utf8');
    const sha = createHash('sha256').update(raw).digest('hex');
    if (index.source_sha256 !== sha) fail('index.source_sha256 与原始数据不一致');
    const lines = raw.split('\n').filter((l) => l.trim()).length;
    if (index.source_lines !== lines) fail(`index.source_lines=${index.source_lines} 实际=${lines}`);
  } else {
    fail('原始数据文件缺失');
  }

  const expectedFiles = new Set();
  for (const [clc, info] of Object.entries(index.by_clc)) {
    if (!allowedClc.has(clc)) {
      fail(`index.by_clc 含非法 clc=${clc}`);
      continue;
    }
    if (!info || info.file !== `${clc}.json`) fail(`${clc}: file 名不匹配`);
    if (!info || !Number.isInteger(info.count) || info.count < 0) fail(`${clc}: count 非法`);
    if (info && info.clc_label !== map.clc_labels[clc]) fail(`${clc}: clc_label 与标签表不一致`);
    expectedFiles.add(`${clc}.json`);
  }
  const actualFiles = (await readdir(OUT_DIR)).filter((f) => f.endsWith('.json'));
  for (const f of actualFiles) {
    if (f !== 'index.json' && !expectedFiles.has(f)) fail(`多余分片文件 ${f}`);
  }
  for (const f of expectedFiles) {
    if (!actualFiles.includes(f)) fail(`缺少分片文件 ${f}`);
  }

  const seenIds = new Set();
  const seenPerShard = new Set();
  const tagBooks = new Map();
  const domainBooks = new Map();
  let shardTotal = 0;
  let bookCount = 0;

  for (const [clc, info] of Object.entries(index.by_clc)) {
    if (!allowedClc.has(clc) || !info || !info.file) continue;
    const file = info.file;
    let recs;
    try {
      recs = JSON.parse(await readFile(path.join(OUT_DIR, file), 'utf8'));
    } catch (e) {
      fail(`${file}: 无法解析 (${e.message})`);
      continue;
    }
    if (!Array.isArray(recs)) {
      fail(`${file}: 顶层不是数组`);
      continue;
    }
    if (recs.length !== info.count) fail(`${file}: 实际 ${recs.length} 条，index 记 ${info.count} 条`);
    shardTotal += recs.length;
    seenPerShard.clear();
    recs.forEach((rec, i) => {
      const valid = checkRecord(rec, clc, map.clc_labels[clc], tagToClc, file, i);
      if (!valid) return;
      if (seenPerShard.has(valid.id)) fail(`${file}[${i}]: 分片内 id 重复 ${valid.id}`);
      seenPerShard.add(valid.id);
      seenIds.add(valid.id);
      for (const tag of valid.subject_tags) {
        if (!tagBooks.has(tag)) tagBooks.set(tag, new Set());
        tagBooks.get(tag).add(valid.id);
      }
      for (const tag of valid.subject_tags) {
        const g = domainOfTag.get(tag);
        if (g === undefined) continue;
        if (!domainBooks.has(g)) domainBooks.set(g, new Set());
        domainBooks.get(g).add(valid.id);
      }
    });
    bookCount += seenPerShard.size;
  }

  if (shardTotal !== index.shard_total) fail(`index.shard_total=${index.shard_total} 实际=${shardTotal}`);
  if (seenIds.size !== index.total) fail(`index.total=${index.total} 实际唯一书=${seenIds.size}`);
  for (const [tag, count] of Object.entries(index.by_tag || {})) {
    const actual = tagBooks.get(tag)?.size || 0;
    if (count !== actual) fail(`index.by_tag[${tag}]=${count} 实际=${actual}`);
  }
  for (const [d, count] of Object.entries(index.by_domain_group || {})) {
    const actual = domainBooks.get(d)?.size || 0;
    if (count !== actual) fail(`index.by_domain_group[${d}]=${count} 实际=${actual}`);
  }

  report(index, shardTotal, seenIds.size);
}

function report(index, shardTotal, uniqueBooks) {
  if (errors.length) {
    console.error(`校验失败：${errors.length} 项错误`);
    for (const e of errors) console.error(`  - ${e}`);
    if (errors.count) console.error(`  ...另有 ${errors.count - 50} 项`);
    process.exitCode = 1;
    return;
  }
  console.log('学科书目分片校验通过');
  if (index) {
    console.log(`  分片 ${Object.keys(index.by_clc).length} 个，条目 ${shardTotal}，唯一书 ${uniqueBooks}`);
    console.log(`  索引：public/catalog/subjects/index.json`);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
