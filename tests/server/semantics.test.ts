import { describe, expect, it } from 'vitest';
import {
  dictionaryKeys,
  expandQuery,
  MAX_TERMS,
  semanticHit,
  splitBlocks,
} from '../../server/rank/semantics.mjs';

/**
 * 语义扩展的验收。
 *
 * 这一层是「增强档」的发动机，也是它唯一可能翻车的地方：一个没校准好的
 * 近义词表会让人以为找到了相关的书，其实找回来的是另一类书。所以这里的
 * 用例盯的不是「能不能扩」，而是「扩得对不对、会不会乱扩」。
 */

describe('词典', () => {
  it('长键优先：「考驾照」不能被「驾照」截胡', () => {
    const keys = dictionaryKeys('学车考驾照要看什么书');
    expect(keys[0]).toBe('考驾照');
    expect(keys).toContain('学车');
  });

  it('没收录的词不该硬凑', () => {
    expect(dictionaryKeys('量子力学导论')).toEqual([]);
  });
});

describe('切块', () => {
  it('把连在一起的两块切开', () => {
    const blocks = splitBlocks('学车考驾照');
    expect(blocks.map((b) => b.text)).toEqual(['学车', '考驾照']);
    expect(blocks.every((b) => b.kind === 'dict')).toBe(true);
  });

  it('词典没命中的部分留成字面块，不假装它有语义', () => {
    const blocks = splitBlocks('量子力学入门');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.kind).toBe('literal');
  });
});

describe('扩展', () => {
  it('一个词都没命中时：检索式就是原词，不额外打上游', () => {
    const r = expandQuery('量子力学');
    expect(r.terms).toEqual(['量子力学']);
    expect(r.extras).toEqual([]);
    expect(r.via).toEqual([]);
  });

  it('命中词典时：扩成几句，via 说清按什么扩的', () => {
    const r = expandQuery('学车');
    expect(r.terms).toContain('学车');
    expect(r.terms).toContain('驾照');
    expect(r.via).toContain('学车');
  });

  it('扩展词不超过上限：再多就是往豆瓣身上压请求', () => {
    const r = expandQuery('学车考驾照');
    expect(r.terms.length).toBeLessThanOrEqual(MAX_TERMS);
  });

  it('extras 只装「原句里没有」的词：原句有的字面匹配已经算过分了', () => {
    const r = expandQuery('学车考驾照');
    // 「驾照」本来就在原句里，不算新增信息
    expect(r.extras).not.toContain('驾照');
    // 「驾驶」是扩出来的，算
    expect(r.extras).toContain('驾驶');
  });

  it('互相包含的扩展不算新增：焦虑→焦虑症只是同义变形', () => {
    const r = expandQuery('焦虑');
    expect(r.extras).not.toContain('焦虑症');
  });

  it('扩展词与检索词都不重复', () => {
    const r = expandQuery('简历');
    expect(new Set(r.terms).size).toBe(r.terms.length);
  });
});

describe('语义命中', () => {
  it('书名里有扩展词：算命中', () => {
    expect(semanticHit({ title: '驾驶的心理学', authors: [] }, ['驾驶'])).toBe('驾驶');
  });

  it('作者里有扩展词：也算命中', () => {
    expect(semanticHit({ title: '随笔集', authors: ['李 Driving'] }, ['driving'])).toBe('driving');
  });

  it('都不在：不命中', () => {
    expect(semanticHit({ title: '三体', authors: ['刘慈欣'] }, ['驾驶'])).toBeNull();
  });

  it('extras 为空时永远不命中', () => {
    expect(semanticHit({ title: '三体', authors: [] }, [])).toBeNull();
  });
});
