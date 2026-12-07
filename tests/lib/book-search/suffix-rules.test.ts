import { describe, expect, it } from 'vitest';
import {
  hasQuestionWord,
  stripStructuralTail,
  suffixBatches,
} from '@/lib/book-search/suffix-rules.js';

/**
 * 后缀兜底的切分规则单独回归。
 *
 * 这条通道是为「推荐一边王阳明的书」加的，但它也制造过最招眼的误报：
 * 「……该看什么书」切出末 2 字 " 书"，归一化后只剩单字「书」，
 * 于是命中所有作者名里带「书店 / 书局」的书——《维摩诘经》《苏轼十讲》
 * 曾被当成「想学代码」的推荐推给用户。
 *
 * 规则任何一条被改回去，这里立刻红（变异测试验证过）。
 */

describe('后缀兜底的切分规则', () => {
  it('末 2 字退化成单字时直接丢掉（「……什么书」→「书」）', () => {
    expect(suffixBatches(['我要看什么书'])).toEqual([]);
    expect(suffixBatches(['学车考驾照要看什么书'])).toEqual([]);
  });

  it('疑问词不许做后缀（「怎么学」「什么书」「哪本书」）', () => {
    expect(suffixBatches(['我不知道怎么学'])).toEqual([]);
    expect(suffixBatches(['推荐几本什么书'])).toEqual([]);
    expect(hasQuestionWord('怎么学')).toBe(true);
    expect(hasQuestionWord('王阳明')).toBe(false);
  });

  it('整词是问法时整条都不切（「看哪本书比较好」→ 尾巴不是要找的东西）', () => {
    expect(suffixBatches(['看哪本书比较好'])).toEqual([]);
  });

  it('结构尾巴先剥再切：切出「王阳明」而不是「明的书」', () => {
    expect(stripStructuralTail('王阳明的书')).toBe('王阳明');
    const batches = suffixBatches(['王阳明的书']);
    expect(batches[0]).toContain('王阳明');
    for (const batch of batches) {
      for (const s of batch) {
        expect(s).not.toMatch(/[的书本]$/);
      }
    }
  });

  it('人名后缀照常可用（「一边王阳明」→「王阳明」）', () => {
    const batches = suffixBatches(['一边王阳明']);
    expect(batches[0]).toContain('王阳明');
  });

  it('短词不做后缀（切完只剩噪声）', () => {
    expect(suffixBatches(['毛概'])).toEqual([]);
    expect(suffixBatches(['设计'])).toEqual([]);
  });

  it('切分前先归一化：带空格的原串不会切出带空格的后缀', () => {
    for (const batch of suffixBatches(['我刚学完漫画书记3000英语单词，   下 书'])) {
      for (const s of batch) {
        expect(s).not.toContain(' ');
        expect(s).toMatch(/^[一-鿿]+$/);
        expect(s.length).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('任何后缀都不许带结构助词尾巴', () => {
    const inputs = [
      '王阳明的书', '一边王阳明', '我刚学完漫画书记3000英语单词，   下 书',
      '想学日语的入门书', '推荐几本毛概类',
    ];
    for (const input of inputs) {
      for (const batch of suffixBatches([input])) {
        for (const s of batch) {
          expect(s, `「${input}」切出了带结构尾巴的后缀`).not.toMatch(/[的书本]$/);
          expect(hasQuestionWord(s)).toBe(false);
        }
      }
    }
  });
});
