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

/**
 * 真实口语用例：这六句都来自线上实测的用户输入。
 *
 * 验收标准只有一条：**抽出来的词能直接当搜索词用**——
 * 塞进豆瓣搜索框得回得来书，不是 0 结果。
 * 老实现会把整句或半句话塞进去（「我要学美术」「看 书」「有 讲沟通表达的书」），
 * 搜出去必然 0 结果，等于把系统自己的失败转嫁给用户。
 */
describe('outsideSearchTerm（真实口语：抽名词短语，不是整句）', () => {
  it('「我要学美术，请给我推荐一本」→ 美术', () => {
    expect(outsideSearchTerm('我要学美术，请给我推荐一本')).toBe('美术');
  });

  it('「学摄影的入门书」→ 摄影（剥掉「的入门书」尾巴）', () => {
    expect(outsideSearchTerm('学摄影的入门书')).toBe('摄影');
  });

  it('「准备考研英语，该看什么书」→ 考研英语（后半句是问句壳，整段丢掉）', () => {
    expect(outsideSearchTerm('准备考研英语，该看什么书')).toBe('考研英语');
  });

  it('「我想学习代码，但是不知道怎么学，给我推荐一下」→ 代码', () => {
    expect(outsideSearchTerm('我想学习代码，但是不知道怎么学，给我推荐一下')).toBe('代码');
  });

  it('「有什么讲沟通表达的书」→ 沟通表达', () => {
    expect(outsideSearchTerm('有什么讲沟通表达的书')).toBe('沟通表达');
  });

  it('「我刚学完漫画书记3000英语单词…」→ 英语单词（主题在数量词后面）', () => {
    const s = '我刚学完漫画书记3000英语单词，请给我推荐下一本书';
    expect(outsideSearchTerm(s)).toBe('英语单词');
  });

  it('抽出来的词一定够长、能搜：不是整句也不是半句话', () => {
    const cases = [
      '我要学美术，请给我推荐一本',
      '学摄影的入门书',
      '准备考研英语，该看什么书',
      '我想学习代码，但是不知道怎么学，给我推荐一下',
      '有什么讲沟通表达的书',
      '我刚学完漫画书记3000英语单词，请给我推荐下一本书',
    ];
    for (const c of cases) {
      const t = outsideSearchTerm(c);
      expect(t.length).toBeGreaterThanOrEqual(2);
      expect(t.length).toBeLessThanOrEqual(12);
      expect(t).not.toBe(c);
      expect(t).not.toMatch(/[，。？！；、]/); // 不许留标点
      expect(t.trim()).toBe(t); // 不许留空格
      expect(/[\u4e00-\u9fff]/.test(t) || /\d/.test(t)).toBe(true);
    }
  });

  it('书名号剥掉：拿书名去外面搜，不带《》', () => {
    expect(outsideSearchTerm('《活着》')).toBe('活着');
  });

  it('同一个正则反复用不串味（老实现的 lastIndex 隐患）', () => {
    // 连着调用多次，结果必须稳定：切段用的正则不得带全局状态
    const s = '我刚学完高等数学2，但是我想继续专研下去，接下来该学什么书？';
    expect(outsideSearchTerm(s)).toBe('高等数学2');
    expect(outsideSearchTerm(s)).toBe('高等数学2');
    expect(outsideSearchTerm('我要学美术，请给我推荐一本')).toBe('美术');
    expect(outsideSearchTerm(s)).toBe('高等数学2');
  });
});
