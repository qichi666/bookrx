import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  looksLikeMobileHtml,
  parseMobileHtmlBooks,
  searchDoubanMobileHtml,
} from '../../server/providers/douban-mobile-html.mjs';
import { DoubanError } from '../../server/providers/douban-error.mjs';

const HTML = readFileSync('tests/fixtures/douban-mobile-html-pregnancy.html', 'utf8');

describe('移动 HTML 检索页解析', () => {
  it('只取「读书」模块，不把小组/电影/音乐混进来', () => {
    const books = parseMobileHtmlBooks(HTML);
    expect(books.length).toBe(10);
    for (const b of books) expect(b.url).toMatch(/book\.douban\.com\/subject\/\d+/);
  });

  it('题材词改写的目标书真被召回：怀孕 → 《怀孕圣经》《西尔斯怀孕百科》', () => {
    const titles = parseMobileHtmlBooks(HTML).map((b) => b.title);
    expect(titles.some((t) => t.includes('怀孕圣经'))).toBe(true);
    expect(titles.some((t) => t.includes('西尔斯怀孕百科'))).toBe(true);
  });

  it('评分从 data-rating 正确换算：92.0 → 9.2', () => {
    const first = parseMobileHtmlBooks(HTML)[0];
    expect(first?.title).toContain('梅奥健康怀孕全书');
    expect(first?.rating).toBeCloseTo(9.2, 1);
  });

  it('HTML 实体解码', () => {
    const mini =
      '<li class="search-module"><span class="search-results-modules-name">读书</span>' +
      '<ul class="search_results_subjects"><li><a href="/book/subject/123/">' +
      '<div class="subject-info"><span class="subject-title">怀孕&amp;育儿</span></div></a></li>' +
      '</ul></li>';
    expect(parseMobileHtmlBooks(mini)[0]?.title).toBe('怀孕&育儿');
  });

  it('SSR 块没给作者/年份时留空，不猜', () => {
    for (const b of parseMobileHtmlBooks(HTML)) {
      expect(b.authors).toEqual([]);
      expect(b.year).toBeNull();
      expect(b.ratingCount).toBeNull();
    }
  });

  it('结构不认识时识别为 false，不走解析', () => {
    expect(looksLikeMobileHtml('<html>登录跳转页</html>')).toBe(false);
  });
});

describe('在线调用', () => {
  it('打到移动版 HTML 检索页，带 query 与 type=book', async () => {
    let url = '';
    const fake = (async (u: string) => {
      url = String(u);
      return { ok: true, status: 200, text: async () => HTML };
    }) as unknown as typeof fetch;
    const books = await searchDoubanMobileHtml('怀孕', { fetchImpl: fake });
    expect(url).toContain('m.douban.com/search/');
    expect(url).toContain('query=');
    expect(url).toContain('type=book');
    expect(books.length).toBe(10);
  });

  it('被挡成登录页时抛 DoubanError（让调用方兜底/熔断）', async () => {
    const fake = (async () => ({
      ok: true,
      status: 200,
      text: async () => '<html>豆瓣 - 登录跳转页</html>',
    })) as unknown as typeof fetch;
    await expect(
      searchDoubanMobileHtml('怀孕', { fetchImpl: fake }),
    ).rejects.toBeInstanceOf(DoubanError);
  });

  it('翻页请求直接返回空，不打上游（这条通道不支持翻页）', async () => {
    const fake = (async () => {
      throw new Error('不该被调到');
    }) as unknown as typeof fetch;
    await expect(
      searchDoubanMobileHtml('怀孕', { fetchImpl: fake, start: 10 }),
    ).resolves.toEqual([]);
  });
});
