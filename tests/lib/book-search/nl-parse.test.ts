import { describe, expect, it } from 'vitest';
import { isVague, outsideSearchTerm, parseBookQuery, queryTerms } from '@/lib/book-search/nl-parse.js';

/**
 * 规则解析的用例表：每个口语输入都要拆出可预测的结构。
 * 规则解析是 LLM 不可用时的兜底，确定性是它的底线。
 */
describe('parseBookQuery', () => {
  it('ISBN-13 连写直接识别', () => {
    const q = parseBookQuery('9787115428028');
    expect(q.isbn).toBe('9787115428028');
    expect(isVague(q)).toBe(false);
  });

  it('ISBN-13 带连字符与空格识别并归一化', () => {
    expect(parseBookQuery('978-7-115-42802-8').isbn).toBe('9787115428028');
  });

  it('ISBN-10 识别为大写校验位', () => {
    expect(parseBookQuery('0306406152').isbn).toBe('0306406152');
  });

  it('书名号 → title', () => {
    const q = parseBookQuery('《被讨厌的勇气》');
    expect(q.title).toBe('被讨厌的勇气');
    expect(q.keywords).toBeUndefined();
  });

  it('「X 的书」→ 作者，且不残留关键词', () => {
    const q = parseBookQuery('村上春树的书');
    expect(q.author).toBe('村上春树');
    expect(q.keywords).toBeUndefined();
  });

  it('「关于 X 的书」→ 主题', () => {
    const q = parseBookQuery('关于焦虑的书');
    expect(q.subject).toBe('焦虑');
    expect(q.author).toBeUndefined();
  });

  it('主题优先于作者尾缀：「X 方面的书」不被抢成作者', () => {
    const q = parseBookQuery('找几本亲子沟通方面的书');
    expect(q.subject).toBe('亲子沟通');
    expect(q.author).toBeUndefined();
  });

  it('组合：「作者：科恩 亲子」→ 作者 + 关键词', () => {
    const q = parseBookQuery('作者：科恩 亲子');
    expect(q.author).toBe('科恩');
    expect(q.keywords).toBe('亲子');
  });

  it('纯闲聊 → 全空，isVague 必须说真话', () => {
    const q = parseBookQuery('有没有什么好书读一下');
    expect(isVague(q)).toBe(true);
  });

  it('普通书名 → 关键词', () => {
    const q = parseBookQuery('被讨厌的勇气');
    expect(q.keywords).toBe('被讨厌的勇气');
    expect(q.author).toBeUndefined();
  });

  it('带前缀的作者：「作者：X」', () => {
    const q = parseBookQuery('想找 作者：东野圭吾 的推理小说');
    expect(q.author).toBe('东野圭吾');
    expect(q.keywords).toContain('推理小说');
  });

  it('错字噪声：「一本」打成「一边」不能污染作者名', () => {
    // 实测案例：「推荐一边王阳明的书」曾被抽成 author=「一边王阳明」，
    // 整串匹配必然 0 命中，页面只能给出「连不上 + 库里没找到」。
    expect(parseBookQuery('推荐一边王阳明的书').author).toBe('王阳明');
    expect(parseBookQuery('推荐一本王阳明的书').author).toBe('王阳明');
  });
});

describe('queryTerms', () => {
  it('整句之外还要拆出结构化词与去尾巴词', () => {
    const terms = queryTerms('推荐一本王阳明的书');
    expect(terms[0]).toBe('王阳明的书'); // 整句清洗结果，最接近用户原话
    expect(terms).toContain('王阳明'); // 作者，剥掉「的书」尾巴
  });

  it('错字版同样拆得出「王阳明」', () => {
    expect(queryTerms('推荐一边王阳明的书')).toContain('王阳明');
  });

  it('纯主题词不产生多余的词', () => {
    expect(queryTerms('给我推荐一本毛概')).toEqual(['毛概']);
  });
});

describe('outsideSearchTerm（外链兜底专用）', () => {
  it('长句只抽核心词，不把整句塞进豆瓣搜索框', () => {
    const s = '我刚学完高等数学2，但是我想继续专研下去，接下来该学什么书？';
    expect(outsideSearchTerm(s)).toBe('高等数学2');
    expect(outsideSearchTerm(s).length).toBeLessThan(s.length);
  });

  it('短查询原样返回', () => {
    expect(outsideSearchTerm('给我推荐一本毛概')).toBe('毛概');
    expect(outsideSearchTerm('zzzz不存在zzzz')).toBe('zzzz不存在zzzz');
  });
});
