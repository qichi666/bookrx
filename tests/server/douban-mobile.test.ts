import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  parseCardSubtitle,
  parseMobileBooks,
  searchDoubanMobile,
} from '../../server/providers/douban-mobile.mjs';
import { DoubanError, searchDouban } from '../../server/providers/douban.mjs';

/**
 * 豆瓣移动版通道（rexxar 接口）的契约测试。
 *
 * 这条通道存在的理由：桌面版检索页在**机房 IP** 上会被豆瓣换成「登录跳转页」
 * （实测 2026-12-08：云端出口腾讯云广州 403，同一份代码在本机 200）。
 * 移动版在同一出口实测 200，所以它是桌面通道被拦时的兜底。
 *
 * 夹具 `douban-mobile-yuhua.json` 是 2026-12-08 对「余华」检索的真实响应，
 * 掐掉了讨论帖正文与人物简介，只留书目部分。
 */

const PAYLOAD = JSON.parse(readFileSync('tests/fixtures/douban-mobile-yuhua.json', 'utf8'));

describe('card_subtitle 拆字段', () => {
  it('作者 / 年份 / 出版社', () => {
    expect(parseCardSubtitle('余华 / 2012 / 作家出版社')).toEqual({
      authors: ['余华'],
      publisher: '作家出版社',
      year: 2012,
    });
  });

  it('只有作者与年份时，出版社留空而不是瞎编', () => {
    expect(parseCardSubtitle('赵红瑾 / 2010')).toEqual({
      authors: ['赵红瑾'],
      publisher: '',
      year: 2010,
    });
  });

  it('「刘慈欣 原著 超侠 编著」里的角色标记不能算进作者名', () => {
    const r = parseCardSubtitle('刘慈欣 原著 超侠 编著 / 2023 / 北京时代华文书局');
    expect(r.authors).toContain('刘慈欣');
    expect(r.authors).not.toContain('原著');
    expect(r.authors).not.toContain('编著');
    expect(r.year).toBe(2023);
  });

  it('没有年份的条目（影视改编）一律认成「不是图书」', () => {
    // 真实数据里影视条目长这样：「中国大陆 / 剧情 科幻 / 杨磊 / 张鲁一 于和伟」
    const r = parseCardSubtitle('中国大陆 / 剧情 科幻 / 杨磊 / 张鲁一 于和伟');
    expect(r.year).toBeNull();
  });
});

describe('移动版检索结果映射', () => {
  const books = parseMobileBooks(PAYLOAD);

  it('只留图书条目：人物、讨论、长评都不是书', () => {
    expect(books.length).toBe(4);
    expect(books.every((b) => b.title.length > 0)).toBe(true);
  });

  it('《活着》字段完整：作者、出版社、年份、评分、评价人数', () => {
    const alive = books.find((b) => b.sourceId === '4913064');
    expect(alive?.title).toBe('活着');
    expect(alive?.authors).toEqual(['余华']);
    expect(alive?.publisher).toBe('作家出版社');
    expect(alive?.year).toBe(2012);
    expect(alive?.rating).toBe(9.4);
    expect(alive?.ratingCount).toBeGreaterThan(100000);
  });

  it('详情页 URL 指向豆瓣图书条目，不是影视条目页', () => {
    for (const b of books) expect(b.url).toContain('book.douban.com/subject/');
  });

  it('影视改编条目（card_subtitle 没有年份）被滤掉', () => {
    const withMovie = {
      subjects: {
        items: [
          {
            layout: 'subject',
            target_id: '26647087',
            target: { title: '三体', card_subtitle: '中国大陆 / 剧情 科幻 / 杨磊 / 张鲁一 于和伟', rating: { value: 8.8, count: 5 } },
          },
        ],
      },
    };
    expect(parseMobileBooks(withMovie)).toEqual([]);
  });

  it('响应结构不认识时返回空，不抛异常（由 searchDoubanMobile 负责报错）', () => {
    expect(parseMobileBooks({ subjects: { items: '不是数组' } })).toEqual([]);
    expect(parseMobileBooks(null)).toEqual([]);
  });
});

describe('移动版检索的失败路径', () => {
  it('HTTP 非 2xx 抛 DoubanError', async () => {
    const fake = async () => ({ ok: false, status: 403, json: async () => ({}) });
    await expect(
      searchDoubanMobile('三体', { fetchImpl: fake as unknown as typeof fetch }),
    ).rejects.toBeInstanceOf(DoubanError);
  });

  it('返回的不是 JSON 时抛错，不能当成「没找到」', async () => {
    const fake = async () => ({ ok: true, status: 200, json: async () => { throw new Error('Unexpected token <'); } });
    await expect(
      searchDoubanMobile('三体', { fetchImpl: fake as unknown as typeof fetch }),
    ).rejects.toBeInstanceOf(DoubanError);
  });

  it('JSON 结构不认识时抛错，让网关熔断而不是缓存空结果', async () => {
    const fake = async () => ({ ok: true, status: 200, json: async () => ({ 换了结构: true }) });
    await expect(
      searchDoubanMobile('三体', { fetchImpl: fake as unknown as typeof fetch }),
    ).rejects.toBeInstanceOf(DoubanError);
  });

  it('空查询不发请求', async () => {
    let called = 0;
    const fake = async () => {
      called += 1;
      return { ok: true, status: 200, json: async () => PAYLOAD };
    };
    const out = await searchDoubanMobile('   ', { fetchImpl: fake as unknown as typeof fetch });
    expect(out).toEqual([]);
    expect(called).toBe(0);
  });

  it('不支持翻页：start>0 时直接返回空，不去重复打首页', async () => {
    let called = 0;
    const fake = async () => {
      called += 1;
      return { ok: true, status: 200, json: async () => PAYLOAD };
    };
    const out = await searchDoubanMobile('余华', { fetchImpl: fake as unknown as typeof fetch, start: 15 });
    expect(out).toEqual([]);
    expect(called).toBe(0);
  });
});

describe('桌面通道被拦时自动退到移动版', () => {
  it('桌面版 403 → 移动版接手，结果照常返回', async () => {
    const fake = async (url: string) => {
      if (url.includes('search.douban.com')) {
        return { ok: false, status: 403, text: async () => '豆瓣 - 登录跳转页' };
      }
      return { ok: true, status: 200, json: async () => PAYLOAD };
    };
    const books = await searchDouban('余华', { fetchImpl: fake as unknown as typeof fetch });
    expect(books.length).toBe(4);
    expect(books.find((b) => b.sourceId === '4913064')?.title).toBe('活着');
  });

  it('两条通道都不通时抛 DoubanError（网关据此熔断）', async () => {
    const fake = async () => ({ ok: false, status: 403, text: async () => '', json: async () => ({}) });
    await expect(
      searchDouban('余华', { fetchImpl: fake as unknown as typeof fetch }),
    ).rejects.toBeInstanceOf(DoubanError);
  });

  it('显式关掉兜底时，桌面版的错误原样抛出（不被兜底掩盖）', async () => {
    const fake = async () => ({ ok: false, status: 403, text: async () => '' });
    await expect(
      searchDouban('余华', { fetchImpl: fake as unknown as typeof fetch, mobileFallback: false }),
    ).rejects.toBeInstanceOf(DoubanError);
  });
});
