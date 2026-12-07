#!/usr/bin/env node
/**
 * 学科书目抓取（构建期工具，不进入运行时）。
 *
 * 输入：catalog/subject-tag-map.json（学科标签 -> 中图法类目）
 * 输出：catalog/raw/douban-subjects.jsonl（新文件，追加写；原 douban.jsonl 一个字节不动）
 *       catalog/raw/douban-subjects-summary.json（每个标签抓到多少条 / 失败原因）
 *
 * 用法：
 *   node tools/fetch-subject-books.mjs                    # 全表，每标签 3 页
 *   node tools/fetch-subject-books.mjs --pages 4          # 每标签 4 页
 *   node tools/fetch-subject-books.mjs --tag 概率论       # 单标签试抓
 *   node tools/fetch-subject-books.mjs --only-new         # 只抓本地还没有的标签（续跑用）
 *
 * 纪律：每请求间隔 >=500ms；失败 3 次退避重试；单标签失败不影响其它标签。
 *
 * 状态口径（别把"早就抓过"说成"抓不到"）：
 *   ok      抓到新条目
 *   cached  本地已有该标签的数据，本次没再请求豆瓣
 *   empty   豆瓣上确实解析不出条目（标签可能不存在）
 */
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTagPage } from './fetch-douban.mjs';
import { getThroughChallenge } from './douban-challenge.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW_DIR = path.join(ROOT, 'catalog', 'raw');
const RAW_FILE = path.join(RAW_DIR, 'douban-subjects.jsonl');
const SUMMARY_FILE = path.join(RAW_DIR, 'douban-subjects-summary.json');
const TAG_MAP = path.join(ROOT, 'catalog', 'subject-tag-map.json');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const PAGE_SIZE = 20;
const MIN_GAP_MS = 500;
const MAX_GAP_MS = 800;
const MAX_ATTEMPTS = 3;
const TIMEOUT_MS = 15000;

function parseArgs(argv) {
  const out = { tag: null, pages: 3, onlyNew: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--tag') out.tag = argv[(i += 1)];
    else if (a === '--pages') out.pages = Number(argv[(i += 1)]);
    else if (a === '--only-new') out.onlyNew = true;
  }
  if (!Number.isInteger(out.pages) || out.pages < 1 || out.pages > 10) {
    throw new Error('--pages 须为 1-10 的整数');
  }
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gap = () => MIN_GAP_MS + Math.floor(Math.random() * (MAX_GAP_MS - MIN_GAP_MS + 1));

async function fetchPage(tag, start) {
  const url = `https://book.douban.com/tag/${encodeURIComponent(tag)}?start=${start}&type=T`;
  let lastErr = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      return await getThroughChallenge(url, {
        ua: UA,
        acceptLanguage: 'zh-CN,zh;q=0.9',
        timeoutMs: TIMEOUT_MS,
        onNote: (msg) => console.log(`  [质询] ${msg}`),
      });
    } catch (e) {
      lastErr = e;
      if (attempt < MAX_ATTEMPTS) await sleep(1000 * attempt);
    }
  }
  throw lastErr;
}

async function loadDone() {
  if (!existsSync(RAW_FILE)) return new Set();
  const raw = await readFile(RAW_FILE, 'utf8');
  const done = new Set();
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      if (r.tag && r.subject_id) done.add(`${r.tag}:${r.subject_id}`);
    } catch {
      /* 半行跳过 */
    }
  }
  return done;
}

/** 本地已有该标签的条目数（用于 --only-new 续跑） */
function countLocal(tag, done) {
  const prefix = `${tag}:`;
  let n = 0;
  for (const key of done) if (key.startsWith(prefix)) n += 1;
  return n;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const map = JSON.parse(await readFile(TAG_MAP, 'utf8'));
  const targets = args.tag ? map.tags.filter((t) => t.tag === args.tag) : map.tags;
  if (targets.length === 0) {
    console.error(`没有匹配的标签：${args.tag ?? '(空)'}。`);
    process.exit(1);
  }

  await mkdir(RAW_DIR, { recursive: true });
  const done = await loadDone();
  const summary = {
    generated_at: new Date().toISOString(),
    source_file: 'catalog/subject-tag-map.json',
    raw_file: 'catalog/raw/douban-subjects.jsonl',
    pages_per_tag: args.pages,
    page_size: PAGE_SIZE,
    min_gap_ms: MIN_GAP_MS,
    tags: [],
  };

  for (const target of targets) {
    const { tag, clc, clc_label, domain_group } = target;
    const stat = { tag, clc, clc_label, domain_group, pages_ok: 0, pages_empty: 0, parsed: 0, added: 0, cached: 0, status: 'ok' };
    const localCount = countLocal(tag, done);
    if (args.onlyNew && localCount > 0) {
      stat.cached = localCount;
      stat.status = 'cached';
      summary.tags.push(stat);
      console.log(`  ${tag} 本地已有 ${localCount} 条，--only-new 跳过`);
      continue;
    }
    for (let page = 0; page < args.pages; page += 1) {
      const start = page * PAGE_SIZE;
      let html;
      try {
        html = await fetchPage(tag, start);
      } catch (e) {
        stat.status = `page ${page + 1}: ${e.message}`;
        console.error(`[跳过] ${tag} start=${start}: ${e.message}`);
        break;
      }
      const items = parseTagPage(html, domain_group, tag);
      if (items.length === 0) {
        stat.pages_empty += 1;
        console.log(`${tag} start=${start} 解析 0 条（翻到底）`);
        await sleep(gap());
        continue;
      }
      stat.pages_ok += 1;
      stat.parsed += items.length;
      let fresh = 0;
      for (const it of items) {
        const key = `${tag}:${it.subject_id}`;
        if (done.has(key)) continue;
        done.add(key);
        await appendFile(
          RAW_FILE,
          `${JSON.stringify({ ...it, clc, clc_label })}\n`,
          'utf8',
        );
        fresh += 1;
      }
      stat.added += fresh;
      console.log(`${tag} start=${start} 解析 ${items.length} 条，新增 ${fresh} 条`);
      await sleep(gap());
    }
    if (stat.added === 0 && stat.status === 'ok') stat.status = stat.parsed > 0 ? 'cached' : 'empty';
    stat.cached = stat.cached || (stat.parsed > 0 ? stat.parsed - stat.added : 0);
    summary.tags.push(stat);
    console.log(`  ${tag} 合计 ${stat.added} 条（${stat.status}）`);
  }

  await writeFile(SUMMARY_FILE, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  const ok = summary.tags.filter((t) => t.status === 'ok').length;
  const failed = summary.tags.filter((t) => !['ok', 'empty', 'cached'].includes(t.status));
  console.log(`完成：${summary.tags.length} 个标签，${ok} 个成功，${failed.length} 个失败，本次新增 ${summary.tags.reduce((s, t) => s + t.added, 0)} 条`);
  if (failed.length) console.log(`失败标签：${failed.map((t) => `${t.tag}(${t.status})`).join('; ')}`);
  const cached = summary.tags.filter((t) => t.status === 'cached');
  if (cached.length) console.log(`本地已有未重抓：${cached.map((t) => `${t.tag}(${t.cached})`).join('; ')}`);
  console.log(`汇总 → ${path.relative(ROOT, SUMMARY_FILE)}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
