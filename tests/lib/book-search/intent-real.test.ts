import { describe, expect, it } from 'vitest';
import { classifyIntent } from '@/lib/book-search/intent.js';

/**
 * 意图分类的真实口语用例。
 *
 * 背景：线上实测里「刚看完《活着》，接下来读什么」被判成 exact，
 * 页面只列出《活着》《活着多好呀》这一串同名词书，把「下一个」这个诉求
 * 整个无视了——因为老口径要求「路径信号 + 学科标签」同时命中。
 *
 * 新口径（见 intent.ts 文件头）：
 * ① 顺序型路径信号（学完 / 接下来 / 下一步 …）光凭它就判 path，
 *    学科标签有就带上、没有也不拦；
 * ② 书名是「起点」不是「要找的那本」→ path 优先于 exact；
 * ③ 但《》里的内容不算路径信号（《Python编程入门》是在找一本书）；
 * ④ 程度型信号（入门 / 进阶）没有学科标签时仍不判 path。
 */
describe('意图分类：路径意图（真实口语）', () => {
  it('「刚看完《活着》，接下来读什么」→ path（书名是锚点，不是目标）', () => {
    const r = classifyIntent('刚看完《活着》，接下来读什么');
    expect(r.primary).toBe('path');
    expect(r.pathSignal).toBe('接下来');
    expect(r.anchorTitle).toBe('活着');
    expect(r.subjects).toEqual([]);
  });

  it('「我刚学完…英语单词…下一本书」→ path（不是英语书列表）', () => {
    const r = classifyIntent('我刚学完漫画书记3000英语单词，请给我推荐下一本书');
    expect(r.primary).toBe('path');
    expect(r.pathSignal).toBe('学完');
    // 学科标签仍要带上：路径层要靠它定位分片
    expect(r.subjects.map((s) => s.tag)).toContain('英语');
  });

  it('路径信号 + 学科标签同时命中时以 path 为主', () => {
    const r = classifyIntent('我刚学完高等数学2，接下来该学什么书？');
    expect(r.primary).toBe('path');
    expect(r.subjects[0]?.clc).toBe('O');
  });

  it('困境词仍能被识别为 secondary', () => {
    const r = classifyIntent('我刚学完高等数学，接下来学什么，但我最近很焦虑');
    expect(r.primary).toBe('path');
    expect(r.secondary).toBe('distress');
  });

  it('《》里的顺序词不算路径信号：找一本书不会变成问顺序', () => {
    const r = classifyIntent('《摄影入门》');
    expect(r.primary).not.toBe('path');
    expect(r.pathSignal).toBeUndefined();
  });

  it('《Python编程入门》也不是 path（学科标签优先于 exact，这是老顺序）', () => {
    const r = classifyIntent('《Python编程入门》');
    expect(r.primary).not.toBe('path');
    expect(r.pathSignal).toBeUndefined();
  });

  it('程度型信号没有学科标签时不判 path（要的是一本书，不是顺序）', () => {
    expect(classifyIntent('推荐几本入门书').primary).not.toBe('path');
  });

  it('程度型信号 + 学科标签仍判 path（老行为不变）', () => {
    const r = classifyIntent('我想看Python入门的书');
    expect(r.primary).toBe('path');
  });
});

describe('意图分类：老口径不变的部分', () => {
  it('「毛概」这类纯主题词仍按原逻辑（不会被当成路径意图）', () => {
    // 断言不写死 primary：毛概是否进学科词表由学科数据侧决定，
    // 这里只盯「不被误判成路径意图」这一条不变量
    const r = classifyIntent('给我推荐一本毛概');
    expect(r.primary).not.toBe('path');
    expect(r.pathSignal).toBeUndefined();
  });

  it('命中学科词表的请求仍是 subject', () => {
    const r = classifyIntent('给我推荐一本高等数学的书');
    expect(r.primary).toBe('subject');
    expect(r.subjects[0]?.clc).toBe('O');
  });

  it('「想学 Python」→ subject', () => {
    expect(classifyIntent('想学 Python').primary).toBe('subject');
  });

  it('短句无路径信号无学科标签 → chitchat', () => {
    expect(classifyIntent('你好').primary).toBe('chitchat');
    expect(classifyIntent('').primary).toBe('chitchat');
  });

  it('困境词 → distress', () => {
    expect(classifyIntent('最近很焦虑，睡不着').primary).toBe('distress');
  });

  it('书名 / ISBN 仍是 exact', () => {
    expect(classifyIntent('《活着》').primary).toBe('exact');
    expect(classifyIntent('9787115428028').primary).toBe('exact');
  });
});
