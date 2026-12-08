import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DoubanError,
  extractWindowData,
  parseDoubanPage,
  parseDoubanSearch,
  searchDouban,
  splitAbstract,
} from '../../server/providers/douban.mjs';

/**
 * 豆瓣 provider 的契约测试。
 *
 * 夹具 `douban-search-santi.html` 是 2026-12-07 对「三体」检索的**真实响应**，
 * 不是手写的样例：豆瓣改版（字段改名、JSON 换个变量挂、结果改成前端渲染）
 * 时这里会立刻变红，而不是等线上空白才发现。
 */

const HTML = readFileSync('tests/fixtures/douban-search-santi.html', 'utf8');

describe('window.__DATA__ 提取', () => {
  it('真实页面能取出 JSON，且不会把尾部的脚本吃进来', () => {
    const data = extractWindowData(HTML) as { count?: number; items?: unknown[] } | null;
    expect(data).not.toBeNull();
    expect(Array.isArray(data?.items)).toBe(true);
    // 尾部有非空白字符：贪婪正则会解析失败，这里必须成功
    expect((data?.items ?? []).length).toBeGreaterThan(5);
  });

  it('没有 __DATA__ 的页面返回 null，不抛异常', () => {
    expect(extractWindowData('<html><body>没有内嵌数据</body></html>')).toBeNull();
  });

  it('JSON 里含花括号与转义引号也能正确截断', () => {
    const html = '<script>window.__DATA__ = {"a":{"b":"} 不是结尾"}, "c":1};其他脚本</script>';
    const data = extractWindowData(html) as { a?: { b?: string }; c?: number } | null;
    expect(data?.c).toBe(1);
    expect(data?.a?.b).toBe('} 不是结尾');
  });
});

describe('abstract 拆字段', () => {
  it('作者 / 出版社 / 年-月 / 价格', () => {
    expect(splitAbstract('刘慈欣 / 重庆出版社 / 2008-5 / 32.00')).toEqual({
      authors: ['刘慈欣'],
      publisher: '重庆出版社',
      year: 2008,
    });
  });

  it('没有价格时照样能取到出版社与年份', () => {
    expect(splitAbstract('余华 / 作家出版社 / 2012-8')).toEqual({
      authors: ['余华'],
      publisher: '作家出版社',
      year: 2012,
    });
  });

  it('三段日期（2021-1-1）也要认，否则作者和出版社一起丢', () => {
    expect(splitAbstract('刘慈欣 / 重庆出版社 / 2021-1-1 / 23.00元')).toEqual({
      authors: ['刘慈欣'],
      publisher: '重庆出版社',
      year: 2021,
    });
  });

  it('没有年份的串（丛书说明）不瞎猜，返回空', () => {
    expect(splitAbstract('貓頭鷹 / 共4册')).toEqual({ authors: [], publisher: '', year: null });
  });
});

describe('检索结果映射', () => {
  const books = parseDoubanSearch(HTML);

  it('只留书籍详情页，丛书页被剔除', () => {
    expect(books.length).toBeGreaterThan(0);
    for (const b of books) expect(b.url).toContain('/subject/');
    expect(books.some((b) => b.url.includes('/series/'))).toBe(false);
  });

  it('《三体Ⅱ 黑暗森林》字段完整：作者、出版社、年份、评分、评价人数', () => {
    const dark = books.find((b) => b.sourceId === '3066477');
    expect(dark).toBeDefined();
    expect(dark?.title).toContain('三体');
    expect(dark?.authors).toEqual(['刘慈欣']);
    expect(dark?.publisher).toBe('重庆出版社');
    expect(dark?.year).toBe(2008);
    expect(dark?.rating).toBe(9.3);
    expect(dark?.ratingCount).toBe(320089);
  });

  it('每条都有 sourceId，可作缓存主键与去重键', () => {
    for (const b of books) expect(b.sourceId).toMatch(/^\d+$/);
  });
});

describe('残缺页（限流）不能被当成「没有这本书」', () => {
  // 真实形态：count 是本页容量（15），total 是总命中数。限流时豆瓣明说有 382 本，
  // 却一条都不给——total>0 而 items 空才是「不可信」的判据。
  const partial = '<script>window.__DATA__ = {"count":15,"total":382,"items":[{"tpl_name":"search_more"}]}</script>';

  it('总数有值但一条书都没解析出来时，标记为残缺而不是空结果', () => {
    const page = parseDoubanPage(partial);
    expect(page.understood).toBe(true);
    expect(page.total).toBe(15);
    expect(page.resultTotal).toBe(382);
    expect(page.books).toEqual([]);
  });

  it('遇到残缺页抛 DoubanError，让网关去熔断而不是缓存空结果', async () => {
    const fake = async () => ({ ok: true, status: 200, text: async () => partial });
    await expect(
      searchDouban('失恋', { fetchImpl: fake as unknown as typeof fetch }),
    ).rejects.toBeInstanceOf(DoubanError);
  });

  /**
   * 反例锁死这一轮的病根：「给我一本8岁小孩」剥壳后 total=0、items=[] 是
   * **诚实的空**。旧判据拿 count（恒 15）当依据，把它误报成网络故障，
   * 用户看到「检索没成功」而不是「没找到」。
   */
  it('真没结果（total=0、items 空）返回空数组，不抛错、不当限流', async () => {
    const honestEmpty = '<script>window.__DATA__ = {"count":15,"total":0,"start":0,"items":[]}</script>';
    const fake = async () => ({ ok: true, status: 200, text: async () => honestEmpty });
    await expect(
      searchDouban('给我一本8岁小孩', { fetchImpl: fake as unknown as typeof fetch }),
    ).resolves.toEqual([]);
  });

  it('页面结构完全看不懂时也抛错，不静默返回空', async () => {
    const fake = async () => ({ ok: true, status: 200, text: async () => '<html>nothing</html>' });
    await expect(
      searchDouban('三体', { fetchImpl: fake as unknown as typeof fetch }),
    ).rejects.toBeInstanceOf(DoubanError);
  });
});

describe('在线检索的失败路径', () => {
  it('HTTP 非 2xx 抛 DoubanError，带上状态码（网关据此熔断）', async () => {
    const fake = async () => ({ ok: false, status: 403, text: async () => '' });
    await expect(
      searchDouban('三体', { fetchImpl: fake as unknown as typeof fetch }),
    ).rejects.toBeInstanceOf(DoubanError);
  });

  it('空查询不发请求，直接返回空', async () => {
    let called = 0;
    const fake = async () => {
      called += 1;
      return { ok: true, text: async () => HTML };
    };
    const out = await searchDouban('   ', { fetchImpl: fake as unknown as typeof fetch });
    expect(out).toEqual([]);
    expect(called).toBe(0);
  });
});
