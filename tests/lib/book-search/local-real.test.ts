import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { searchLocalTerms, searchLocalTopic } from '@/lib/book-search/local.js';
import type { CandidateBook } from '@/data/candidates.js';

/**
 * 真实书单回归（不是 fixture）。
 *
 * 用真实池子跑一遍，验的是「用户真会打出来的那些话」能不能被接住：
 * 「毛概」这种简称在书名、作者、标签里一个字都没有，靠字面永远命中不了。
 * 这条用例一旦退化（词典被删、清洗规则被改），会立刻红。
 */

const books = JSON.parse(
  readFileSync('public/catalog/candidates/all.json', 'utf8'),
) as CandidateBook[];

describe('真实书单回归', () => {
  it('池子规模符合预期（避免读到空文件或坏数据）', () => {
    expect(books.length).toBeGreaterThan(5000);
  });

  it('「给我推荐一本毛概」→ 第一条就是《毛泽东选集》', async () => {
    const hits = await searchLocalTopic('给我推荐一本毛概', books);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.book.title).toContain('毛泽东选集');
    expect(hits[0]!.book.q ?? 0).toBeGreaterThan(0.9); // 豆瓣高分，不是边角料
  });

  it('「毛选」同样能接住', async () => {
    const hits = await searchLocalTopic('想读毛选', books);
    expect(hits.some((h) => h.book.title.includes('毛泽东选集'))).toBe(true);
  });

  it('书名精确查询仍然优先走字面通道', async () => {
    const hits = await searchLocalTopic('富爸爸穷爸爸', books);
    expect(hits[0]!.book.title).toContain('富爸爸');
    expect(hits[0]!.field).toBe('title');
  });

  it('查无此书时返回空，不硬凑', async () => {
    const hits = await searchLocalTopic('zzzz不存在zzzz', books);
    expect(hits).toHaveLength(0);
  });

  it('「推荐一本王阳明的书」→ 命中王阳明的书（书名或作者）', async () => {
    const hits = await searchLocalTopic('推荐一本王阳明的书', books);
    expect(hits.length).toBeGreaterThan(0);
    for (const h of hits) {
      const related =
        h.book.title.includes('王阳明') ||
        h.book.title.includes('传习录') ||
        h.book.authors.some((a) => a.includes('王阳明'));
      expect(related, h.book.title).toBe(true);
    }
  });

  it('错字版「推荐一边王阳明的书」靠人名后缀兜底接住，不带出不相关的书', async () => {
    const hits = await searchLocalTopic('推荐一边王阳明的书', books);
    expect(hits.length).toBeGreaterThan(0);
    for (const h of hits) {
      const related =
        h.book.title.includes('王阳明') ||
        h.book.title.includes('传习录') ||
        h.book.authors.some((a) => a.includes('王阳明'));
      expect(related, h.book.title).toBe(true);
    }
    // 《语言本能》教训：合著者「欧阳明亮」撞「阳明」二字——不许再出现
    expect(hits.some((h) => h.book.title.includes('语言本能'))).toBe(false);
  });

  it('污染词单独做后缀兜底也能命中（《传习录》作者就是王阳明）', async () => {
    const hits = await searchLocalTerms(['一边王阳明'], books);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.some((h) => h.book.title.includes('传习录'))).toBe(true);
  });
});
