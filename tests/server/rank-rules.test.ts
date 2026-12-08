import { describe, expect, it } from 'vitest';
import type { DoubanBook } from '../../server/providers/douban.d.mts';
import { collapseEditions, coreQuery, rankByRules, scoreCandidate } from '../../server/rank/rules.mjs';

function book(over: Partial<DoubanBook> & { title: string }): DoubanBook {
  return {
    source: 'douban',
    sourceId: over.sourceId ?? '1',
    title: over.title,
    authors: over.authors ?? [],
    publisher: over.publisher ?? '某出版社',
    year: over.year ?? 2020,
    rating: over.rating ?? null,
    ratingCount: over.ratingCount ?? null,
    url: over.url ?? 'https://book.douban.com/subject/1/',
    abstract: over.abstract ?? '',
  };
}

const SANTI = book({
  sourceId: '3066477',
  title: '三体Ⅱ : 黑暗森林',
  authors: ['刘慈欣'],
  publisher: '重庆出版社',
  year: 2008,
  rating: 9.3,
  ratingCount: 320089,
});
const SANTI_1 = book({
  sourceId: '2567698',
  title: '三体',
  authors: ['刘慈欣'],
  publisher: '重庆出版社',
  year: 2008,
  rating: 9.0,
  ratingCount: 480000,
});
const GUNS = book({
  sourceId: '1000',
  title: '三个火枪手',
  authors: ['大仲马'],
  publisher: '上海译文出版社',
  year: 2011,
  rating: 8.4,
  ratingCount: 20000,
});

describe('问句外壳剥离', () => {
  it('「余华有什么书」留下「余华」', () => {
    expect(coreQuery('余华有什么书')).toBe('余华');
  });

  it('「看完《三体》看什么」不会被误剥书名', () => {
    expect(coreQuery('看完《三体》看什么')).toContain('三体');
  });

  it('「给我一本8岁小孩读的书」剥成「8岁小孩」：套话不进检索词', () => {
    expect(coreQuery('给我一本8岁小孩读的书')).toBe('8岁小孩');
  });

  it('「求一本适合孕妇看的书」剥成「适合孕妇」或更短，绝不留下「求一本」', () => {
    const out = coreQuery('求一本适合孕妇看的书');
    expect(out.startsWith('求')).toBe(false);
    expect(out).toContain('孕妇');
  });

  it('书名本身以这些字开头时不能误剥：「老人与海怎么样」留下「老人与海」', () => {
    expect(coreQuery('老人与海怎么样')).toBe('老人与海');
  });
});

describe('作者模式：查作者时书名不算分', () => {
  const SHU = book({ sourceId: 'y1', title: '活着', authors: ['余华'], rating: 9.4, ratingCount: 932036 });
  const COLLECTION = book({ sourceId: 'y2', title: '余华长篇小说', authors: ['余华'], rating: 9.7, ratingCount: 713 });

  it('普通查询下：书名带作者名的合集排前面（这是旧行为，也是要修的问题）', () => {
    const a = scoreCandidate(SHU, '余华');
    const b = scoreCandidate(COLLECTION, '余华');
    expect(b.score).toBeGreaterThan(a.score);
  });

  it('作者模式下：合集不再靠书名加分，代表作排前面', () => {
    const a = scoreCandidate(SHU, '余华', [], '余华');
    const b = scoreCandidate(COLLECTION, '余华', [], '余华');
    expect(a.score).toBeGreaterThan(b.score);
  });

  it('作者模式下不给「书名开头就是它」这类理由', () => {
    const b = scoreCandidate(COLLECTION, '余华', [], '余华');
    expect(b.why.join(' ')).not.toContain('书名');
  });

  it('作者模式下理由仍然要说清凭什么：《活着》说「作者对得上」', () => {
    const a = scoreCandidate(SHU, '余华', [], '余华');
    expect(a.why.join(' ')).toContain('作者对得上');
  });
});

describe('规则排序', () => {
  it('书名完全对上的排第一，不被评分更高的大众书挤下去', () => {
    const out = rankByRules([SANTI, SANTI_1, GUNS], '三体');
    expect(out[0]?.sourceId).toBe('2567698'); // 《三体》完全匹配
  });

  it('书名只对上一部分时，评分与评价人数决定先后', () => {
    const out = rankByRules([GUNS, SANTI], '三体');
    expect(out[0]?.sourceId).toBe('3066477');
    expect(out[0]?.score).toBeGreaterThan(out[1]?.score ?? 0);
  });

  it('0 人评价的精确同名书，不该压过有人读过的同主题书', () => {
    const nobody = book({ sourceId: 'n1', title: '失恋', authors: ['某作者'], rating: 0, ratingCount: 0 });
    const famous = book({ sourceId: 'n2', title: '失恋33天', authors: ['鲍鲸鲸'], rating: 8, ratingCount: 41271 });
    const out = rankByRules([nobody, famous], '失恋');
    expect(out[0]?.sourceId).toBe('n2');
  });

  it('作者命中能救回书名对不上的书', () => {
    const out = rankByRules([GUNS, SANTI], '刘慈欣');
    expect(out[0]?.sourceId).toBe('3066477');
    expect(out[0]?.why.join('')).toContain('作者');
  });

  it('每条都给得出人话证据，不给「契合度」这种空词', () => {
    const { why } = scoreCandidate(SANTI_1, '三体');
    expect(why.length).toBeGreaterThan(0);
    expect(why.join('')).toContain('书名');
  });

  it('同分时按评价人数、再按 id 排，保证同输入同输出', () => {
    const a = book({ sourceId: '9', title: '同名书', rating: 8, ratingCount: 100 });
    const b = book({ sourceId: '8', title: '同名书', rating: 8, ratingCount: 100 });
    const one = rankByRules([a, b], '同名书').map((x) => x.sourceId);
    const two = rankByRules([b, a], '同名书').map((x) => x.sourceId);
    expect(one).toEqual(two);
  });

  it('同一本书的多个版本只留评价人数最多的那版', () => {
    const newEdition = book({ sourceId: '2022', title: '三体', authors: ['刘慈欣'], rating: 9.3, ratingCount: 1248 });
    const classic = book({ sourceId: '2008', title: '三体', authors: ['刘慈欣'], rating: 9.0, ratingCount: 480000 });
    const out = collapseEditions([newEdition, classic]);
    expect(out).toHaveLength(1);
    expect(out[0]?.sourceId).toBe('2008');
  });

  it('作者解析失败时不合并同名书，宁多勿错', () => {
    const a = book({ sourceId: 'a', title: '同名书', authors: [] });
    const b = book({ sourceId: 'b', title: '同名书', authors: [] });
    expect(collapseEditions([a, b])).toHaveLength(2);
  });

  it('limit 生效，不会把整页结果都吐出去', () => {
    const many = Array.from({ length: 30 }, (_, i) =>
      book({ sourceId: String(i), title: `三体外传${i}` }),
    );
    expect(rankByRules(many, '三体', 10)).toHaveLength(10);
  });
});
