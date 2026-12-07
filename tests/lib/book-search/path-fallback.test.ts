// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetCandidateCacheForTests } from '@/data/candidates.js';
import { resetSubjectCacheForTests } from '@/data/subjects.js';
import { currentStep, sameAuthorSteps } from '@/lib/book-search/path-search.js';
import type { CandidateBook } from '@/data/candidates.js';
import type { CandidateHit } from '@/engine/search.js';

/**
 * 同作者兜底：路径图给不出边时，「看完这本读什么」的最后一条实在回答。
 *
 * 为什么需要它：路径图只覆盖 TP/O 两类共 51 本，用户手里这本
 * （《活着》）压根不在图里。修之前界面上只有一句「先看看同一本的方向」，
 * 而页面上一本书都没有——那句话是空的。
 *
 * 这条兜底敢用的原因：作者名是书自带的硬事实，不需要推断，也就不会编。
 */

const ALL = JSON.parse(readFileSync('public/catalog/candidates/all.json', 'utf8')) as CandidateBook[];

function hit(b: CandidateBook): CandidateHit {
  return { book: b, field: 'title', snippet: b.title, editions: 0 };
}

function stubBooks(): void {
  vi.stubGlobal('fetch', async (url: string) => {
    const u = String(url);
    if (u.includes('candidates/all.json')) return { ok: true, json: async () => ALL };
    return { ok: false, json: async () => null };
  });
}

const ALIVE = ALL.find((b) => b.title === '活着' && (b.authors ?? []).some((a) => a.includes('余华')))!;

describe('同作者兜底', () => {
  beforeEach(() => {
    resetCandidateCacheForTests();
    resetSubjectCacheForTests();
    stubBooks();
  });

  it('《活着》没有路径边时，退到余华的另一本', async () => {
    const steps = await sameAuthorSteps(hit(ALIVE));
    expect(steps.length).toBeGreaterThan(0);
    expect(steps.every((s) => s.role === 'author')).toBe(true);
    expect(steps.some((s) => s.hit.book.title.includes('十八岁出门远行'))).toBe(true);
    expect(steps[0]?.label).toBe('同一个作者');
  });

  it('不把自己算进「其他书」', async () => {
    const steps = await sameAuthorSteps(hit(ALIVE));
    expect(steps.some((s) => String(s.hit.book.id) === String(ALIVE.id))).toBe(false);
  });

  it('出版社不被当成作者（豆瓣把出版社塞进了 authors 字段）', async () => {
    const steps = await sameAuthorSteps(hit(ALIVE));
    // 出版社若被当作者，同社出的书会全被捞进来——那样结果里必然混着非余华的书
    for (const s of steps) {
      expect((s.hit.book.authors ?? []).join(' '), `《${s.hit.book.title}》不该因为出版社相同而入选`)
        .toContain('余华');
    }
  });

  it('库里没有同作者的其他书：返回空数组，由调用方如实说明', async () => {
    const lonely: CandidateBook = { ...ALIVE, id: 'lonely-1', title: '孤本', authors: ['某位没写过第二本的作者'] };
    expect(await sameAuthorSteps(hit(lonely))).toEqual([]);
  });

  it('作者只有出版社（authors 全是出版社）：返回空，不硬凑', async () => {
    const noAuthor: CandidateBook = { ...ALIVE, id: 'no-author-1', title: '无作者', authors: ['某某出版社'] };
    expect(await sameAuthorSteps(hit(noAuthor))).toEqual([]);
  });

  it('currentStep 把锚点标成「你现在这本」', () => {
    const step = currentStep(hit(ALIVE));
    expect(step.role).toBe('current');
    expect(step.label).toBe('你现在这本');
    expect(step.hit.book.title).toBe('活着');
  });
});
