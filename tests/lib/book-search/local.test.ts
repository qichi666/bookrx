import { describe, expect, it } from 'vitest';
import { searchLocalTopic } from '@/lib/book-search/local.js';
import type { CandidateBook } from '@/data/candidates.js';

/**
 * 本地主题检索的通道用例。
 * 重点是「毛概 → 毛泽东」这类**语义等价**：字面匹配永远命中不了，
 * 只能靠词典通道接住；拼音通道是最后兜底，且必须限量、限质、如实标注。
 */

function book(overrides: Partial<CandidateBook>): CandidateBook {
  return {
    id: '1',
    title: '毛泽东选集',
    subtitle: '',
    authors: ['毛泽东'],
    publisher: '人民出版社',
    year: 1967,
    q: 0.96,
    bucket: 'high',
    votes: 40167,
    tags: ['哲学', '思维'],
    domains: [],
    url: 'https://book.douban.com/subject/1/',
    ...overrides,
  };
}

const POOL: CandidateBook[] = [
  book({}),
  book({ id: '2', title: '矛盾论', authors: ['毛泽东'], q: 0.927, votes: 2613, tags: ['哲学'] }),
  book({ id: '3', title: '毛泽东传', authors: ['[美] 罗斯·特里尔'], q: 0.82, votes: 14994, tags: ['人生'] }),
  book({ id: '4', title: '富爸爸穷爸爸', authors: ['罗伯特·清崎'], q: 0.8, votes: 3000, tags: ['经济'] }),
  book({ id: '5', title: '茅台传', authors: ['某作者'], q: 0.4, votes: 20, tags: [] }),
];

describe('searchLocalTopic', () => {
  it('词典通道：俗称「毛概」能命中《毛泽东选集》（字面匹配做不到这件事）', async () => {
    const hits = await searchLocalTopic('给我推荐一本毛概', POOL);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.book.title).toBe('毛泽东选集');
    expect(['author', 'title']).toContain(hits[0]!.field);
  });

  it('精确通道：书名完整命中排最前', async () => {
    const hits = await searchLocalTopic('毛泽东选集', POOL);
    expect(hits[0]!.book.title).toBe('毛泽东选集');
    expect(hits[0]!.field).toBe('title');
  });

  it('标签通道：主题词命中豆瓣标签', async () => {
    const hits = await searchLocalTopic('哲学', POOL);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.some((h) => h.field === 'tags')).toBe(true);
  });

  it('读音兜底：不在词典的拼音串也能碰到，且标为「可能相关」', async () => {
    const hits = await searchLocalTopic('maozed', POOL);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.fuzzy).toBe(true);
    expect(hits[0]!.fuzzyNote).toContain('读音相近');
  });

  it('读音兜底有质量门槛：低分冷书不进这一档', async () => {
    const hits = await searchLocalTopic('maogai', POOL.filter((b) => b.title === '茅台传'));
    expect(hits).toHaveLength(0);
  });

  /**
   * 静态演示站上的真实复现：池子里没有《三体》，于是走到读音兜底，
   * `santi` 的前三个字母 `san` 同时命中《三个火枪手》《三生万物》《三观易碎》。
   * 三本都是高分高评价，质量门槛一个都拦不住——用户搜一本具体的书，
   * 得到三本毫不相干的书，还被告知「读音相近」。两个汉字的词基本都是完整书名，
   * 这一档在这里只剩噪声。
   */
  it('两个汉字的查询不走读音兜底：「三体」不该撞出《三个火枪手》', async () => {
    const pool = [
      book({ id: 'p1', title: '三个火枪手', authors: ['大仲马'], q: 0.91, votes: 52000, tags: [] }),
      book({ id: 'p2', title: '三生万物', authors: ['宁高宁'], q: 0.88, votes: 3000, tags: [] }),
    ];
    const hits = await searchLocalTopic('三体', pool);
    expect(hits).toHaveLength(0);
  });

  it('同名同作者只出现一次，其余记成「另有 N 个版本」', async () => {
    const dup = [book({ id: 'a' }), book({ id: 'b' })];
    const hits = await searchLocalTopic('毛泽东选集', dup);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.editions).toBe(1);
  });

  it('空输入或纯闲聊不返回任何结果', async () => {
    expect(await searchLocalTopic('', POOL)).toHaveLength(0);
    expect(await searchLocalTopic('有没有什么好书读一下', POOL)).toHaveLength(0);
  });

  it('无命中时返回空数组，不硬凑', async () => {
    expect(await searchLocalTopic('zzz不存在zzz', POOL)).toHaveLength(0);
  });
});
