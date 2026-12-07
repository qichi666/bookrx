#!/usr/bin/env node
/**
 * 学科书目原始抓取 -> 按中图法大类分片（构建期工具）。
 *
 * 输入：catalog/raw/douban-subjects.jsonl + catalog/subject-tag-map.json
 * 输出：public/catalog/subjects/<clc>.json + index.json
 *
 * 评分口径完全沿用 build-candidates.mjs（m=50, C=全库均值, votes<10 -> null）。
 * 每条记录是 CandidateBook 兼容结构，另加 clc / clc_label / subject_tags。
 * 一本书跨多个大类时，每个大类各留一份（subject_tags 只列该大类的标签）。
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isInvalid, mergeRecords, qualityOf, bucketOf } from './build-candidates.mjs';

// 与 build-candidates.mjs 的评分口径保持一致（该工具未导出常量，此处镜像声明）。
const M_PRIOR = 50;
const MIN_VOTES = 10;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW_FILE = path.join(ROOT, 'catalog', 'raw', 'douban-subjects.jsonl');
const TAG_MAP = path.join(ROOT, 'catalog', 'subject-tag-map.json');
const OUT_DIR = path.join(ROOT, 'public', 'catalog', 'subjects');

async function main() {
  let raw;
  try {
    raw = await readFile(RAW_FILE, 'utf8');
  } catch {
    console.log(`[跳过] 找不到 ${path.relative(ROOT, RAW_FILE)}；先跑 node tools/fetch-subject-books.mjs`);
    return;
  }
  const map = JSON.parse(await readFile(TAG_MAP, 'utf8'));
  const tagToClc = new Map(map.tags.map((t) => [t.tag, t]));
  const sourceSha = createHash('sha256').update(raw).digest('hex');
  const lines = raw.split('\n').filter((l) => l.trim());

  const parsed = [];
  let badJson = 0;
  for (const line of lines) {
    try {
      parsed.push(JSON.parse(line));
    } catch {
      badJson += 1;
    }
  }

  const merged = mergeRecords(parsed);
  const valid = merged.filter((r) => !isInvalid(r));
  const dropped = merged.length - valid.length;

  const rated = valid.filter((r) => typeof r.rating === 'number');
  const cMean = rated.length
    ? rated.reduce((s, r) => s + r.rating / 10, 0) / rated.length
    : 0.75;

  const byClc = new Map();
  const byTag = {};
  const byDomainGroup = {};
  let unknownTagHits = 0;
  let booksInShard = 0;
  for (const r of valid) {
    const q = qualityOf(r.rating, r.votes, cMean);
    const base = {
      id: r.subject_id,
      title: r.title,
      subtitle: r.subtitle || '',
      authors: (r.authors || []).slice(0, 2),
      publisher: r.publisher || '',
      year: r.year,
      q,
      bucket: bucketOf(q),
      votes: r.votes,
      tags: r.tags,
      domains: r.domains,
      url: `https://book.douban.com/subject/${r.subject_id}/`,
    };
    const perClc = new Map();
    const domainGroups = new Set();
    for (const tag of r.tags) {
      const meta = tagToClc.get(tag);
      if (!meta) {
        unknownTagHits += 1;
        continue;
      }
      byTag[tag] = (byTag[tag] || 0) + 1;
      domainGroups.add(meta.domain_group);
      if (!perClc.has(meta.clc)) perClc.set(meta.clc, { clc_label: meta.clc_label, tags: [] });
      perClc.get(meta.clc).tags.push(tag);
    }
    for (const d of domainGroups) byDomainGroup[d] = (byDomainGroup[d] || 0) + 1;
    // 一本书的标签全都不在词表里（改过词表、留下了旧标签的抓取记录），
    // 它就不属于任何分片。这种书不进本层，total 也不该把它算进来——
    // 否则 index.total 与分片里的唯一书数对不上，校验器会红。
    if (perClc.size > 0) booksInShard += 1;
    for (const [clc, info] of perClc) {
      if (!byClc.has(clc)) byClc.set(clc, []);
      byClc.get(clc).push({
        ...base,
        clc,
        clc_label: info.clc_label,
        subject_tags: [...new Set(info.tags)],
      });
    }
  }

  await mkdir(OUT_DIR, { recursive: true });
  const expected = new Set([...byClc.keys()].map((clc) => `${clc}.json`));
  for (const file of await readdir(OUT_DIR)) {
    if (file.endsWith('.json') && file !== 'index.json' && !expected.has(file)) {
      await unlink(path.join(OUT_DIR, file));
    }
  }

  const shardIndex = {};
  for (const [clc, recs] of [...byClc.entries()].sort()) {
    recs.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    await writeFile(path.join(OUT_DIR, `${clc}.json`), JSON.stringify(recs), 'utf8');
    shardIndex[clc] = {
      clc_label: map.clc_labels[clc] || recs[0].clc_label,
      file: `${clc}.json`,
      count: recs.length,
    };
  }

  const index = {
    generated_at: new Date().toISOString().slice(0, 10),
    source_file: 'catalog/raw/douban-subjects.jsonl',
    source_sha256: sourceSha,
    source_lines: lines.length,
    total: booksInShard,
    shard_total: [...byClc.values()].reduce((s, recs) => s + recs.length, 0),
    by_clc: shardIndex,
    by_tag: byTag,
    by_domain_group: byDomainGroup,
    dropped: {
      invalid: dropped,
      bad_json: badJson,
      tag_not_in_map: unknownTagHits,
      books_without_mapped_tag: valid.length - booksInShard,
    },
    prior: { m: M_PRIOR, c_mean: Math.round(cMean * 1000) / 1000, min_votes: MIN_VOTES },
  };
  await writeFile(path.join(OUT_DIR, 'index.json'), `${JSON.stringify(index, null, 2)}\n`, 'utf8');

  console.log('学科书目层构建完成');
  console.log(`  原始行 ${lines.length}（坏行 ${badJson}）-> 合并去重 ${merged.length} -> 有效 ${valid.length}（丢弃 ${dropped}）`);
  console.log(`  进分片 ${booksInShard} 本（标签不在词表、不属于任何分片 ${valid.length - booksInShard} 本）`);
  console.log(`  全库均分 C=${index.prior.c_mean}，先验 m=${M_PRIOR}`);
  console.log(`  分片：${Object.entries(shardIndex).map(([c, v]) => `${c}=${v.count}`).join(' ')}`);
  console.log(`  索引：${path.relative(ROOT, path.join(OUT_DIR, 'index.json'))}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
