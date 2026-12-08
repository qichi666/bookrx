/**
 * 豆瓣移动版 **HTML 检索页**通道。
 *
 * 与 douban-mobile.mjs（rexxar JSON 接口）是两条不同的通道，别混：
 *
 * - rexxar 的 `/search?q=…` 只做书名/人名匹配，题材词基本搜不到
 *   （实测「怀孕」「绘本」「养生」全是 0 条），但作者查询很准。
 * - 这个 HTML 页 `/search/?query=…&type=book` 的 SSR 结果按**题材**召回：
 *   实测「怀孕」45 条，前几本是《怀孕圣经》《西尔斯怀孕百科》——正是
 *   「给我一本孕妇看的书」改写后要找的书。
 *
 * 为什么两条都要：受众改写产出的是题材词（绘本/怀孕/养生），只有这条通道
 * 接得住；rexxar 那条继续负责作者与人名。网关按检索词分别选通道。
 *
 * 短板如实写：这个 SSR 块**没有作者、年份、出版社、评价人数**，只有书名、
 * 评分、封面。所以它只是「题材检索」的补充通道，字段少但书是真存在。
 * 排序时作者/年份缺席不会出错，只是少一路加分。
 *
 * 页面还混着「小组 / 电影 / 音乐 / 游戏」模块，只取「读书」那一段。
 */

import { DoubanError } from './douban-error.mjs';

const MOBILE_HTML_SEARCH = 'https://m.douban.com/search/';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** 只取「读书」模块：后面的小组/电影/音乐模块里也有 subject-title，不能混进来 */
function isolateBookModule(html) {
  const modules = String(html ?? '').split(/<li class="search-module">/);
  for (const mod of modules) {
    if (mod.includes('search-results-modules-name')) {
      const name = /search-results-modules-name">([\s\S]*?)<\/span>/.exec(mod);
      if (name !== null && name[1].trim() === '读书') return mod;
    }
  }
  return '';
}

/** 解码 HTML 实体：书名里有 `&amp;` 这类字符（实测「怀孕&amp;育儿」） */
function decodeEntities(s) {
  return String(s ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .trim();
}

/**
 * 解析移动版 HTML 检索页，只返回「读书」模块的图书条目。
 *
 * 结构（2026-12-08 实测）：
 *   <li> <a href="/book/subject/34921158/">
 *     <img src="https://img9.doubanio.com/...jpg"/>
 *     <div class="subject-info">
 *       <span class="subject-title">书名</span>
 *       <p class="rating"> <span class="rating-stars" data-rating="92.0">…</span> <span>9.2</span> </p>
 *   </div> </a> </li>
 */
export function parseMobileHtmlBooks(html) {
  const module = isolateBookModule(html);
  if (module.length === 0) return [];

  const books = [];
  const seen = new Set();
  // 每条以 <a href="/book/subject/ID/"> 开头，手工切段比正则嵌套更稳
  const chunks = module.split(/<a href="\/book\/subject\//);
  for (let i = 1; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    const idMatch = /^(\d+)\//.exec(chunk);
    if (idMatch === null) continue;
    const id = idMatch[1];
    if (seen.has(id)) continue;

    const titleMatch = /class="subject-title">([\s\S]*?)<\/span>/.exec(chunk);
    if (titleMatch === null) continue;
    const title = decodeEntities(titleMatch[1]);
    if (title.length === 0) continue;

    // data-rating 是「92.0」这种放大 10 倍的写法，也有只有星级没有分数的条目
    const scoreMatch = /rating-stars" data-rating="([\d.]+)"/.exec(chunk);
    const rating = scoreMatch !== null ? Number(scoreMatch[1]) / 10 : null;
    const coverMatch = /<img[^>]*src="([^"]+)"/.exec(chunk);

    seen.add(id);
    books.push({
      source: 'douban',
      sourceId: id,
      title,
      authors: [], // SSR 块没有作者，不猜
      publisher: '',
      year: null,
      rating: rating !== null && Number.isFinite(rating) && rating > 0 ? rating : null,
      ratingCount: null,
      url: `https://book.douban.com/subject/${id}/`,
      abstract: '',
      ...(coverMatch !== null ? { coverUrl: decodeEntities(coverMatch[1]) } : {}),
    });
  }
  return books;
}

/** 这一页能不能解析出「读书」模块；结构不认识要让调用方兜底，不能当成空结果 */
export function looksLikeMobileHtml(html) {
  return isolateBookModule(html).includes('search_results_subjects');
}

/**
 * 走移动版 HTML 检索。不支持翻页（题材召回第一页就够用），start>0 返回空。
 */
export async function searchDoubanMobileHtml(query, options = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8000;
  const text = String(query ?? '').trim();
  if (text.length === 0) return [];

  const start = Number.isFinite(options.start) ? Math.max(0, Math.trunc(options.start)) : 0;
  if (start > 0) return [];

  const url = `${MOBILE_HTML_SEARCH}?query=${encodeURIComponent(text)}&type=book`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        Referer: 'https://m.douban.com/',
      },
    });
    if (!res.ok) throw new DoubanError(`豆瓣移动版检索页返回 ${res.status}`, res.status);
    const html = await res.text();
    if (!looksLikeMobileHtml(html)) {
      throw new DoubanError('豆瓣移动版检索页结构不认识', res.status);
    }
    return parseMobileHtmlBooks(html);
  } catch (err) {
    if (err instanceof DoubanError) throw err;
    throw new DoubanError(err instanceof Error ? err.message : '豆瓣移动版检索页请求失败', undefined);
  } finally {
    clearTimeout(timer);
  }
}
