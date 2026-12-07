// @vitest-environment happy-dom
import { readFileSync, readdirSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetCandidateCacheForTests } from '@/data/candidates.js';
import { resetSubjectCacheForTests } from '@/data/subjects.js';
import { resetPathGraphForTests } from '@/data/path-graph.js';
import { classifyIntent } from '@/lib/book-search/intent.js';
import { matchSubjectTags } from '@/data/subject-tags.js';
import { outsideSearchTerm } from '@/lib/book-search/outside-term.js';
import { searchPool } from '@/lib/book-search/pool-search.js';
import { searchSubjects } from '@/lib/book-search/subject-search.js';

/**
 * 真实口语查询回归集（2026-12-07 立）。
 *
 * 为什么要有这个文件：上一轮我跑通 741 条用例、发布上线，用户一试就发现
 * 「学代码」返回《维摩诘经》、「学完 X 接下来读什么」给 5 本《活着》。
 * 根因不是某一行代码写错，是**测试语料全是自己造的句子**——自己造的句子
 * 恰好绕开了真实用户最常用的句式。门禁全绿证明不了产品能用。
 *
 * 这个文件里的每一句都是用户真打过的话，期望行为由实测确定。
 * 任何一条退化（意图分错、学科查不到、结果出噪声、外链词是整句），
 * 这里立刻红。
 */

interface Case {
  query: string;
  intent: string;
  subject_tags_any?: string[];
  min_subject_hits?: number;
  outside?: string;
  anchor_title?: string;
  pool_must_contain?: string[];
  pool_must_contain_any?: string[];
  note?: string;
}

interface Fixture {
  forbidden_pool_titles: string[];
  cases: Case[];
}

const FIXTURE = JSON.parse(readFileSync('tests/fixtures/real-queries.json', 'utf8')) as Fixture;

const CANDIDATES = JSON.parse(readFileSync('public/catalog/candidates/all.json', 'utf8'));
const SHARDS: Record<string, unknown> = {};
for (const f of readdirSync('public/catalog/subjects')) {
  if (!f.endsWith('.json') || f === 'index.json') continue;
  SHARDS[`subjects/${f}`] = JSON.parse(readFileSync(`public/catalog/subjects/${f}`, 'utf8'));
}
const SUBJECT_INDEX = JSON.parse(readFileSync('public/catalog/subjects/index.json', 'utf8'));

/** 只回本站数据，外部检索一律失败——测试不依赖网络 */
function stubFetch(): void {
  vi.stubGlobal('fetch', async (url: string) => {
    const u = String(url);
    if (u.includes('openlibrary.org') || u.includes('googleapis.com')) {
      return { ok: false, json: async () => null };
    }
    let body: unknown = CANDIDATES;
    if (u.includes('path/graph.json')) {
      body = { generated_at: 'x', model: 'x', embedding_model: 'x', edges: [] };
    } else if (u.includes('subjects/index.json')) {
      body = SUBJECT_INDEX;
    } else {
      for (const [k, v] of Object.entries(SHARDS)) {
        if (u.includes(k)) {
          body = v;
          break;
        }
      }
    }
    return { ok: true, json: async () => body };
  });
}

beforeEach(() => {
  resetCandidateCacheForTests();
  resetSubjectCacheForTests();
  resetPathGraphForTests();
  stubFetch();
});

describe('真实口语查询回归集', () => {
  it('回归集本身不是空的（避免测试被悄悄跳过）', () => {
    expect(FIXTURE.cases.length).toBeGreaterThanOrEqual(15);
  });

  for (const c of FIXTURE.cases) {
    it(`${c.query}`, async () => {
      const intent = classifyIntent(c.query);
      expect(intent.primary, `意图应判成 ${c.intent}`).toBe(c.intent);

      if (c.subject_tags_any !== undefined) {
        const tags = matchSubjectTags(c.query).map((t) => t.tag);
        expect(
          tags.some((t) => c.subject_tags_any!.includes(t)),
          `应命中学科标签之一 ${JSON.stringify(c.subject_tags_any)}，实际 ${JSON.stringify(tags)}`,
        ).toBe(true);
      }

      if (c.min_subject_hits !== undefined) {
        const outcome = await searchSubjects(c.query, matchSubjectTags(c.query));
        expect(outcome.hits.length, '学科结果不应为空').toBeGreaterThanOrEqual(c.min_subject_hits);
        // 学科书只浏览不打分：界面必须标「未入库」
        expect(outcome.empty).toBe(false);
      }

      if (c.outside !== undefined) {
        expect(outsideSearchTerm(c.query), '外链兜底词应是名词短语，不是整句').toBe(c.outside);
      }

      if (c.anchor_title !== undefined) {
        expect(intent.anchorTitle, '路径意图应带上锚点书名').toBe(c.anchor_title);
      }

      // 外围池里绝不能出现已知误报的书
      const pool = await searchPool(c.query);
      const titles = pool.map((h) => h.book.title);
      for (const bad of FIXTURE.forbidden_pool_titles) {
        expect(
          titles.some((t) => t.includes(bad)),
          `外围结果里出现了已知误报《${bad}》`,
        ).toBe(false);
      }

      // 学科 / 路径意图下，外围池不参与（它是心理成长类书库，会出噪声）
      if (intent.primary === 'subject') {
        expect(titles, '学科意图不该由外围池出结果').toHaveLength(0);
      }

      if (c.pool_must_contain !== undefined) {
        for (const want of c.pool_must_contain) {
          expect(titles.some((t) => t.includes(want)), `外围结果应包含《${want}》`).toBe(true);
        }
      }
      if (c.pool_must_contain_any !== undefined) {
        expect(
          titles.some((t) => c.pool_must_contain_any!.some((w) => t.includes(w))),
          `外围结果应包含 ${JSON.stringify(c.pool_must_contain_any)} 之一`,
        ).toBe(true);
      }
    });
  }
});
