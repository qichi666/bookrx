import { describe, expect, it, vi } from 'vitest';
import type { DoubanBook } from '../../server/providers/douban.d.mts';
import {
  collectAuthorWorks,
  detectAuthor,
  matchesAuthor,
} from '../../server/rank/author-collect.mjs';

/**
 * 作者作品采集的验收。
 *
 * 这一层最容易出的错是「把评论集当成作者作品」：搜「余华」会捞回
 * 《余华评传》《余华论》——那是别人写的余华。所以作者归属过滤是硬要求，
 * 不是优化项。
 */

function book(over: Partial<DoubanBook> & { sourceId: string; title: string }): DoubanBook {
  return {
    source: 'douban',
    sourceId: over.sourceId,
    title: over.title,
    authors: over.authors ?? [],
    publisher: over.publisher ?? '作家出版社',
    year: over.year ?? 2012,
    rating: over.rating ?? 9.4,
    ratingCount: over.ratingCount ?? 800000,
    url: over.url ?? `https://book.douban.com/subject/${over.sourceId}/`,
    abstract: over.abstract ?? '',
  };
}

const YUHUA = [
  book({ sourceId: '1', title: '活着', authors: ['余华'] }),
  book({ sourceId: '2', title: '在细雨中呼喊', authors: ['余华'] }),
  book({ sourceId: '3', title: '许三观卖血记', authors: ['余华'] }),
];
/** 别人写的余华 */
const ABOUT_YUHUA = [
  book({ sourceId: '4', title: '余华评传', authors: ['王光远'] }),
  book({ sourceId: '5', title: '余华论', authors: ['张新颖'] }),
];

describe('识别作者意图', () => {
  it('核心词就是作者名：判定为作者查询', () => {
    const d = detectAuthor('余华', YUHUA);
    expect(d?.author).toBe('余华');
    expect(d?.hits).toBe(3);
  });

  it('核心词是书名：不是作者查询', () => {
    expect(detectAuthor('活着', YUHUA)).toBeNull();
  });

  it('核心词与任何作者都对不上：不是作者查询', () => {
    expect(detectAuthor('三体', YUHUA)).toBeNull();
  });

  it('单字核心词不判定：太容易撞上同名作者', () => {
    expect(detectAuthor('余', YUHUA)).toBeNull();
  });

  it('只有一本对得上时不判定：可能只是碰巧', () => {
    expect(detectAuthor('余华', [YUHUA[0]!, ABOUT_YUHUA[0]!, ABOUT_YUHUA[1]!])).toBeNull();
  });

  it('判定结果可复现：同样的输入永远同一个作者', () => {
    const a = detectAuthor('余华', YUHUA);
    const b = detectAuthor('余华', YUHUA);
    expect(a).toEqual(b);
  });
});

describe('作者归属', () => {
  it('作者名对得上就是', () => {
    expect(matchesAuthor(YUHUA[0]!, '余华')).toBe(true);
  });

  it('别人写的余华不算', () => {
    expect(matchesAuthor(ABOUT_YUHUA[0]!, '余华')).toBe(false);
  });

  it('没有作者信息时不算', () => {
    expect(matchesAuthor(book({ sourceId: '9', title: '无名' }), '余华')).toBe(false);
  });
});

describe('翻页收集', () => {
  it('翻页把该作者的作品收集齐', async () => {
    const provider = vi.fn(async (_q: string, opts?: { start?: number }) => {
      const start = opts?.start ?? 0;
      if (start === 0) return YUHUA;
      if (start === 15) return [book({ sourceId: '6', title: '第七天', authors: ['余华'] })];
      return [book({ sourceId: '7', title: '文城', authors: ['余华'] })];
    });
    const out = await collectAuthorWorks({ provider, query: '余华', author: '余华' });
    expect(out.books.map((b) => b.sourceId)).toEqual(['6', '7']);
    expect(provider).toHaveBeenCalledTimes(3);
  });

  it('别人写的余华被过滤掉', async () => {
    const provider = vi.fn(async (_q: string, opts?: { start?: number }) =>
      (opts?.start ?? 0) === 0 ? YUHUA : ABOUT_YUHUA,
    );
    const out = await collectAuthorWorks({ provider, query: '余华', author: '余华' });
    expect(out.books).toEqual([]);
  });

  it('一页失败就停：前面几页的结果照用，不整次崩', async () => {
    const provider = vi.fn(async (_q: string, opts?: { start?: number }) => {
      const start = opts?.start ?? 0;
      if (start === 0) return YUHUA;
      throw new Error('boom');
    });
    const out = await collectAuthorWorks({ provider, query: '余华', author: '余华' });
    expect(out.pages).toBe(0);
    expect(out.books).toEqual([]);
  });

  it('翻够上限就停：不多压豆瓣', async () => {
    const provider = vi.fn(async () => [book({ sourceId: `x${Math.random()}`, title: '新书', authors: ['余华'] })]);
    const out = await collectAuthorWorks({ provider, query: '余华', author: '余华', maxPages: 2 });
    expect(provider).toHaveBeenCalledTimes(2);
    expect(out.pages).toBe(2);
  });

  it('这一页没有新作品就停：后面也不会有', async () => {
    // 第 1 次带来新作品，第 2 次全是重复 → 停
    let n = 0;
    const provider = vi.fn(async () => {
      n += 1;
      return YUHUA;
    });
    const out = await collectAuthorWorks({ provider, query: '余华', author: '余华' });
    expect(provider).toHaveBeenCalledTimes(2);
    expect(out.pages).toBe(2);
    expect(out.books).toHaveLength(3);
  });

  it('翻到空白页就停', async () => {
    const provider = vi.fn(async () => []);
    const out = await collectAuthorWorks({ provider, query: '余华', author: '余华' });
    expect(provider).toHaveBeenCalledTimes(1);
    expect(out.pages).toBe(0);
    expect(out.books).toEqual([]);
  });
});
