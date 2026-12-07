import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { matchSubjectTags } from '@/data/subject-tags.js';
import { resetSubjectCacheForTests } from '@/data/subjects.js';
import { searchSubjects } from '@/lib/book-search/subject-search.js';

/**
 * 学科检索的真实数据回归。
 *
 * 守的是「用户真会打出来的那句话能不能被接住」：
 * 「我要学代码」「我要学美术」「想学日语」「想了解人工智能」——
 * 这四句在扩词表之前全都搜不到任何学科书。
 *
 * 为什么必须是真实分片数据，不能用 fixture：
 * fixture 只能证明词表里有这几个别名，证明不了分片里真有书。
 * 词表扩了、分片没扩，界面照样是空的，而测试全绿 —— 那是最坏的假绿。
 * 所以这里直接读 public/catalog/subjects/*.json 断言条目与 subject_tags。
 *
 * 两层断言：
 * ① 词表层：口语 → 命中哪个学科标签、归到哪个中图法大类；
 * ② 数据层：该大类的分片里真的有这个标签的书，并且检索能取到书。
 */

interface ShardBook {
  id: string;
  title: string;
  subject_tags: string[];
}

const DIR = 'public/catalog/subjects';

const INDEX = JSON.parse(readFileSync(`${DIR}/index.json`, 'utf8')) as {
  by_clc: Record<string, { clc_label: string; file: string; count: number }>;
};

function readShard(clc: string): ShardBook[] {
  return JSON.parse(readFileSync(`${DIR}/${clc}.json`, 'utf8')) as ShardBook[];
}

/** 把真实分片喂给运行时的 fetch（不打公网） */
function stubShardFetch(): void {
  vi.stubGlobal('fetch', async (url: string) => {
    const u = String(url);
    const m = u.match(/subjects\/([^/]+)\.json$/);
    const clc = m?.[1];
    if (clc === undefined) return { ok: false, json: async () => null };
    const body = clc === 'index' ? INDEX : readShard(clc);
    return { ok: true, json: async () => body };
  });
}

describe('学科词表：真实口语 → 学科标签', () => {
  it('「我要学代码」→ 编程类标签，落在计算机科学', () => {
    const hit = matchSubjectTags('我要学代码');
    expect(hit.map((t) => t.tag)).toContain('编程');
    expect(hit[0]?.clc).toBe('TP');
    expect(hit[0]?.clcLabel).toBe('计算机科学');
  });

  it('「我要学美术」→ 绘画类标签，落在艺术', () => {
    const hit = matchSubjectTags('我要学美术');
    expect(hit.map((t) => t.tag)).toContain('美术');
    expect(hit[0]?.clc).toBe('J');
    expect(hit[0]?.clcLabel).toBe('艺术');
  });

  it('「想学日语」→ 日语类标签，落在语言', () => {
    const hit = matchSubjectTags('想学日语');
    expect(hit.map((t) => t.tag)).toContain('日语');
    expect(hit[0]?.clc).toBe('H');
    expect(hit[0]?.clcLabel).toBe('语言');
  });

  it('「想了解人工智能」→ 机器学习类标签，落在计算机科学', () => {
    const hit = matchSubjectTags('想了解人工智能');
    expect(hit.map((t) => t.tag)).toContain('机器学习');
    expect(hit[0]?.clc).toBe('TP');
  });

  it('「想学投资理财入门」→ 投资类标签，落在经济', () => {
    const hit = matchSubjectTags('想学投资理财入门');
    expect(hit.map((t) => t.tag)).toContain('投资');
    expect(hit[0]?.clc).toBe('F');
  });

  it('「想了解哲学」→ 哲学类标签，落在哲宗', () => {
    const hit = matchSubjectTags('想了解哲学');
    expect(hit.map((t) => t.tag)).toContain('哲学');
    expect(hit[0]?.clc).toBe('B');
  });

  it('「我想了解历史」→ 历史类标签，落在历史地理', () => {
    const hit = matchSubjectTags('我想了解历史');
    expect(hit.map((t) => t.tag)).toContain('历史');
    expect(hit[0]?.clc).toBe('K');
  });
});

describe('学科分片：真实数据里真的有这些书', () => {
  it('索引里有新增的大类：艺术 / 文学 / 哲宗 / 工业技术 / 历史地理', () => {
    for (const clc of ['J', 'I', 'B', 'T', 'K']) {
      expect(INDEX.by_clc[clc], `分片 ${clc} 缺失`).toBeDefined();
      expect(INDEX.by_clc[clc]?.count ?? 0).toBeGreaterThan(0);
    }
  });

  it('TP 分片里有编程与机器学习的书', () => {
    const tp = readShard('TP');
    expect(tp.some((b) => b.subject_tags.includes('编程'))).toBe(true);
    expect(tp.some((b) => b.subject_tags.includes('机器学习'))).toBe(true);
  });

  it('J 分片里有美术、摄影、音乐的书', () => {
    const j = readShard('J');
    expect(j.some((b) => b.subject_tags.includes('美术'))).toBe(true);
    expect(j.some((b) => b.subject_tags.includes('摄影'))).toBe(true);
    expect(j.some((b) => b.subject_tags.includes('音乐'))).toBe(true);
  });

  it('H 分片里有日语的书', () => {
    const h = readShard('H');
    expect(h.some((b) => b.subject_tags.includes('日语'))).toBe(true);
  });

  it('分片体积都在 300KB 以内（首屏体积闸门）', () => {
    for (const [clc, info] of Object.entries(INDEX.by_clc)) {
      const bytes = readFileSync(`${DIR}/${info.file}`).byteLength;
      expect(bytes, `${clc}.json 太大`).toBeLessThan(300 * 1024);
    }
  });
});

describe('学科检索：接住真实口语，并且真的取得到书', () => {
  beforeEach(() => {
    resetSubjectCacheForTests();
  });

  it('「我要学代码」→ 取得到计算机科学的书', async () => {
    stubShardFetch();
    const out = await searchSubjects('我要学代码', matchSubjectTags('我要学代码'));
    expect(out.empty).toBe(false);
    expect(out.clcLabels).toContain('计算机科学');
    expect(out.hits.length).toBeGreaterThan(0);
  });

  it('「我要学美术」→ 取得到艺术类的书', async () => {
    stubShardFetch();
    const out = await searchSubjects('我要学美术', matchSubjectTags('我要学美术'));
    expect(out.empty).toBe(false);
    expect(out.clcLabels).toContain('艺术');
    expect(out.hits.length).toBeGreaterThan(0);
  });

  it('「想学日语」→ 取得到语言类的书', async () => {
    stubShardFetch();
    const out = await searchSubjects('想学日语', matchSubjectTags('想学日语'));
    expect(out.empty).toBe(false);
    expect(out.clcLabels).toContain('语言');
    expect(out.hits.length).toBeGreaterThan(0);
  });

  it('「想了解人工智能」→ 取得到计算机科学的书', async () => {
    stubShardFetch();
    const out = await searchSubjects('想了解人工智能', matchSubjectTags('想了解人工智能'));
    expect(out.empty).toBe(false);
    expect(out.clcLabels).toContain('计算机科学');
    expect(out.hits.length).toBeGreaterThan(0);
  });

  it('「想学投资理财入门」→ 取得到经济类的书', async () => {
    stubShardFetch();
    const out = await searchSubjects('想学投资理财入门', matchSubjectTags('想学投资理财入门'));
    expect(out.empty).toBe(false);
    expect(out.clcLabels).toContain('经济');
    expect(out.hits.length).toBeGreaterThan(0);
  });

  it('「想了解哲学」→ 取得到哲宗类的书', async () => {
    stubShardFetch();
    const out = await searchSubjects('想了解哲学', matchSubjectTags('想了解哲学'));
    expect(out.empty).toBe(false);
    expect(out.clcLabels).toContain('哲宗');
    expect(out.hits.length).toBeGreaterThan(0);
  });
});
