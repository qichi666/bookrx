import { describe, expect, it } from 'vitest';
import { filterNonBooks, mergeOnlineHits, rankBooks } from '@/lib/book-search/merge.js';
import type { OnlineBook } from '@/lib/book-search/types.js';

/** 合并层三件事的用例：非书过滤、去重、排序确定性。 */

function book(overrides: Partial<OnlineBook>): OnlineBook {
  return {
    source: 'openlibrary',
    book_id: 'OL1',
    title: '被讨厌的勇气',
    authors: ['岸见一郎'],
    publisher: '机械工业出版社',
    source_url: 'https://openlibrary.org/works/OL1W',
    score: 0,
    ...overrides,
  };
}

describe('filterNonBooks', () => {
  it('ISBN / 出版社 / 出版年三样全无的条目丢弃', () => {
    const junk = book({ book_id: 'J', title: '某种地图册', publisher: undefined, published_year: undefined, isbn13: undefined });
    const ok = book({ book_id: 'K', publisher: '机械工业出版社' });
    expect(filterNonBooks([junk, ok]).map((b) => b.book_id)).toEqual(['K']);
  });
});

describe('mergeOnlineHits 去重', () => {
  it('相同 ISBN-13 只留一条（跨源撞车）', () => {
    const a = book({ book_id: 'A', isbn13: '9787510837358' });
    const b = book({ book_id: 'B', source: 'googlebooks', isbn13: '9787510837358' });
    const out = mergeOnlineHits([[a, b]], {});
    expect(out).toHaveLength(1);
    expect(out[0]!.book_id).toBe('A'); // 先到先得：源顺序即可信度顺序
  });

  it('没有 ISBN 时按「书名 + 作者」归一化合并', () => {
    const a = book({ book_id: 'A', title: '被讨厌的勇气', authors: ['岸见一郎'] });
    const b = book({ book_id: 'B', title: '被讨厌的 勇气', authors: ['[日] 岸见一郎'] });
    const out = mergeOnlineHits([[a, b]], {});
    expect(out).toHaveLength(1);
    expect(out[0]!.book_id).toBe('A');
  });
});

describe('mergeOnlineHits 排序', () => {
  it('书名命中的排在没命中的前面', () => {
    const hit = book({ book_id: 'H', title: '被讨厌的勇气' });
    const miss = book({ book_id: 'M', title: '幸福的勇气' });
    const out = mergeOnlineHits([[hit, miss]], { keywords: '被讨厌的勇气' });
    expect(out[0]!.book_id).toBe('H');
    expect(out[0]!.score).toBeGreaterThan(out[1]!.score);
  });

  it('结果截断到 limit，同分按 book_id 升序保证同输入同输出', () => {
    const many = [1, 2, 3].map((i) => book({ book_id: `X${i}`, title: `被讨厌的勇气之${i}` }));
    const out = mergeOnlineHits([many], { keywords: '被讨厌的勇气' }, 2);
    expect(out).toHaveLength(2);
    expect(out.map((b) => b.book_id)).toEqual(['X1', 'X2']);
  });
});

describe('rankBooks', () => {
  it('score 写回每一条，不会出现 0 分漏算', () => {
    const out = rankBooks([book({ book_id: 'A' })], {});
    expect(out[0]!.score).toBeGreaterThan(0); // 至少有源可信度分
  });
});
