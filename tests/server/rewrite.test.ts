import { describe, expect, it } from 'vitest';
import { coreQuery } from '../../server/rank/rules.mjs';
import {
  audienceKeys,
  localRewrite,
  looksLikeMedicalQuestion,
  rewriteLookups,
} from '../../server/rank/rewrite.mjs';

describe('受众词 → 题材词', () => {
  it('8岁小孩 → 绘本/童书/儿童文学：书名里真会出现的题材词', () => {
    const r = localRewrite(coreQuery('给我一本8岁小孩读的书'));
    expect(r.via).toContain('小孩');
    expect(r.terms).toContain('绘本');
    expect(r.terms).toContain('童书');
    expect(r.terms).not.toContain('8岁小孩');
  });

  it('孕妇 → 怀孕/孕期/胎教，而不是「孕妇」本身', () => {
    const r = localRewrite(coreQuery('求一本适合孕妇看的书'));
    expect(r.via).toContain('孕妇');
    expect(r.terms).toContain('怀孕');
    expect(r.terms).not.toContain('孕妇');
  });

  it('老人 → 养生/老年/保健：绝不能保留「老人」，否则《老人与海》混进来', () => {
    const r = localRewrite(coreQuery('推荐几本老人看的书'));
    expect(r.via).toContain('老人');
    expect(r.terms).toContain('养生');
    expect(r.terms).not.toContain('老人');
  });

  it('长键优先：「新手妈妈」不被「妈妈」或「孩子」截胡', () => {
    expect(audienceKeys('新手妈妈看什么')).toContain('新手妈妈');
    const r = localRewrite('新手妈妈');
    expect(r.terms).toContain('育儿');
  });

  it('没命中受众词时不硬改写：交给原词检索', () => {
    const r = localRewrite('三体');
    expect(r).toEqual({ terms: [], extras: [], via: [] });
    expect(rewriteLookups('三体', r)).toEqual(['三体']);
  });

  it('命中后原词不再单独进检索式（换掉，不是追加）', () => {
    const core = coreQuery('给我一本8岁小孩读的书');
    const lookups = rewriteLookups(core, localRewrite(core));
    expect(lookups).not.toContain(core);
    expect(lookups.length).toBeLessThanOrEqual(3);
  });

  it('extras 只收原话里没有的词：排序时不给字面已命中的词重复加分', () => {
    const r = localRewrite('怀孕');
    // 「怀孕」原话里就有，不算扩展出来的
    expect(r.extras).not.toContain('怀孕');
  });
});

describe('非找书的意图分流', () => {
  it('「我昨天拉屎拉出血了怎么办」判为问诊，不是找书', () => {
    expect(looksLikeMedicalQuestion('我昨天拉屎拉出血了怎么办')).toBe(true);
  });

  it('只有症状没有求助句式时不误判：「失眠」本身可以找书', () => {
    expect(looksLikeMedicalQuestion('失眠')).toBe(false);
    expect(looksLikeMedicalQuestion('失眠怎么办')).toBe(false); // 没有身体症状词则放过
  });

  it('只有求助句式没有症状时不误判：「考研怎么办」可以找书', () => {
    expect(looksLikeMedicalQuestion('考研怎么办')).toBe(false);
  });

  it('「大便出血要紧吗」也算问诊', () => {
    expect(looksLikeMedicalQuestion('大便出血要紧吗')).toBe(true);
  });
});
