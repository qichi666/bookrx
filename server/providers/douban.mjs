/**
 * 豆瓣书目 provider（**服务端专用**，不要从 `src/` 引入）。
 *
 * 为什么在服务端：豆瓣不发 CORS 头，浏览器直连会被同源策略拦下；
 * 而国内又没有开放的中文书目 API（豆瓣 v2 已关停、微信读书要登录态、
 * Google Books / Open Library 在大陆不可达）。所以「联网书库」必须有
 * 一个薄网关——这是形态约束，不是实现偏好。
 *
 * 为什么不用 `/j/search`：那个旧接口现在直接 403（实测）。搜索页
 * `search.douban.com/book/subject_search` 反而把结果以内嵌 JSON 的形式
 * （`window.__DATA__`）直出一份，字段是现成的：书名、作者、出版社、
 * 出版年、评分、评价人数、详情页 URL。解析 HTML 比解质询稳。
 *
 * 不做什么：不抓详情页正文、不镜像评分体系、不批量遍历。只把用户这次
 * 查询的检索结果映射成书目事实，供网关缓存与页面展示。
 */

import { DoubanError } from './douban-error.mjs';
import { searchDoubanMobile } from './douban-mobile.mjs';

/** 统一 UA：豆瓣对空 UA 与脚本 UA 都会拦，用桌面浏览器的常规串 */
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const SEARCH_BASE = 'https://search.douban.com/book/subject_search';

/**
 * 检索结果的每页条数：豆瓣图书检索固定 15 条（2026-12-07 实测，两次查询
 * 的 `count` 都是 15）。
 *
 * 这个常量是「翻页找某作者的全部作品」的基础：翻页的偏移量必须按豆瓣的
 * 页大小算，猜错了就会重复抓同一页或漏掉一整页。
 */
export const SEARCH_PAGE_SIZE = 15;

/** 出版年：`2008`、`2008-5`、`2021-1-1` 三种写法都出现过（实测） */
const YEAR_RE = /^(\d{4})(?:-\d{1,2}){0,2}$/;

export { DoubanError } from './douban-error.mjs';
/**
 * 从 HTML 里取出 `window.__DATA__` 的 JSON。
 *
 * 不能简单用 `/window\.__DATA__\s*=\s*(\{.*\})/`：页面里这个值后面
 * **还跟着别的脚本内容**（实测 10168 字符处就有非空白字符），贪婪匹配
 * 会把尾部的 JS 一起吃进去，非贪婪又会在第一个 `}` 处截断。所以按
 * 花括号层级扫，并且要正确跳过字符串里的 `{` `}`。
 */
export function extractWindowData(html) {
  const at = html.indexOf('window.__DATA__');
  if (at < 0) return null;
  const start = html.indexOf('{', at);
  if (start < 0) return null;

  let depth = 0;
  let inStr = false;
  let esc = false;
  let end = -1;
  for (let i = start; i < html.length; i += 1) {
    const c = html[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') {
      inStr = true;
    } else if (c === '{') {
      depth += 1;
    } else if (c === '}') {
      depth -= 1;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  if (end < 0) return null;
  try {
    return JSON.parse(html.slice(start, end));
  } catch {
    return null;
  }
}

/**
 * 拆 `abstract`：「刘慈欣 / 重庆出版社 / 2008-5 / 32.00」。
 *
 * 豆瓣用 ` / ` 同时分隔作者、出版社、年份、价格，字段数不固定
 * （有些书没有价格，有些有多位作者）。所以不能按下标取，得先找到
 * 年份那一段，它前面才是出版社，再前面是作者。
 */
export function splitAbstract(abstract) {
  const parts = String(abstract ?? '')
    .split(' / ')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const yearAt = parts.findIndex((p) => YEAR_RE.test(p));
  if (yearAt < 0) return { authors: [], publisher: '', year: null };

  const authors = yearAt > 1 ? parts.slice(0, yearAt - 1) : [];
  const publisher = yearAt > 0 ? parts[yearAt - 1] : '';
  const year = Number(YEAR_RE.exec(parts[yearAt])[1]);
  return { authors, publisher, year };
}

/** 单条检索结果 → 统一书目记录；不是书（丛书 / 电子书聚合页）返回 null */
function mapItem(item) {
  const url = typeof item?.url === 'string' ? item.url : '';
  const title = typeof item?.title === 'string' ? item.title.trim() : '';
  if (title.length === 0) return null;
  // 丛书页与标签页会混进检索结果，只留真正的书籍详情
  if (!url.includes('/subject/')) return null;

  const idMatch = /\/subject\/(\d+)/.exec(url);
  if (idMatch === null) return null;

  const abstract = typeof item?.abstract === 'string' ? item.abstract : '';
  const { authors, publisher, year } = splitAbstract(abstract);
  const rating = item?.rating ?? {};
  const ratingValue = typeof rating.value === 'number' ? rating.value : null;
  const ratingCount = typeof rating.count === 'number' ? rating.count : null;

  return {
    source: 'douban',
    sourceId: idMatch[1],
    title,
    authors,
    publisher,
    year,
    rating: ratingValue,
    ratingCount,
    url,
    abstract,
  };
}

/**
 * 解析一页检索结果，同时把分页信息带出来。
 *
 * 三个数字各有各的用处，别混：
 * - `total`：**本页**应有的条数（豆瓣的 `count`，恒为 15）。它用来判断
 *   「这一页是不是残缺的」——有 count 却一条书都解析不出来，说明被限流了。
 * - `resultTotal`：这次检索的**总条数**（豆瓣的 `total`，如搜「余华」是 382）。
 *   它用来知道「还剩多少没翻」。
 * - `start`：本页的起始偏移，翻页时要用。
 *
 * 为什么需要 total：豆瓣限流时会返回 `count=15` 但 `items` 里一条书都没有
 * 的残缺页（实测）。只看解析结果会把它当成「真的没有这本书」并缓存住，
 * 用户接下来一天都搜不到——这比报错更糟。
 */
export function parseDoubanPage(html) {
  const data = extractWindowData(html);
  if (data === null || !Array.isArray(data.items)) return { books: [], total: 0, resultTotal: 0, start: 0, understood: false };
  const books = [];
  for (const item of data.items) {
    const rec = mapItem(item);
    if (rec !== null) books.push(rec);
  }
  const total = typeof data.count === 'number' ? data.count : books.length;
  const resultTotal = typeof data.total === 'number' ? data.total : books.length;
  const start = typeof data.start === 'number' ? data.start : 0;
  return { books, total, resultTotal, start, understood: true };
}

/** 只要书目时用这个；判断「是否残缺」请用 parseDoubanPage */
export function parseDoubanSearch(html) {
  return parseDoubanPage(html).books;
}

/**
 * 在线检索（桌面版通道）。
 *
 * `fetchImpl` 与 `timeoutMs` 可注入：网关里用真实 fetch，测试里用假响应，
 * 不靠打公网跑用例。
 *
 * `start` 是翻页用的偏移量（豆瓣的 `start` 参数）。默认 0 = 第一页。
 */
export async function searchDoubanDesktop(query, options = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8000;
  const text = String(query ?? '').trim();
  if (text.length === 0) return [];

  const start = Number.isFinite(options.start) ? Math.max(0, Math.trunc(options.start)) : 0;
  const page = start > 0 ? `&start=${start}` : '';
  const url = `${SEARCH_BASE}?search_text=${encodeURIComponent(text)}&cat=1001${page}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        Referer: 'https://book.douban.com/',
      },
    });
    if (!res.ok) throw new DoubanError(`豆瓣返回 ${res.status}`, res.status);
    const html = await res.text();
    const page = parseDoubanPage(html);
    if (!page.understood) throw new DoubanError('页面结构不认识（可能改版或质询）', res.status);
    /**
     * 残缺页判据必须用 `resultTotal`（豆瓣的 total，总命中数），不能用 `total`
     * （豆瓣的 count，本页容量恒 15）。
     *
     * 真没结果时长这样：`count=15, total=0, items=[]`（实测「给我一本8岁小孩」
     * 的剥壳词）。这是诚实的空，要返回空数组让网关缓存，不能报错。
     * 限流残缺页则是：`count=15, total=几百, items=[]`——豆瓣明说有这么多本，
     * 却一条都没给，这才不可信。
     *
     * 用错字段（拿 count 当依据）会把每一次「真没结果」都误报成网络故障，
     * 用户看到的是「检索没成功」而不是「没找到」——这正是那句查询的病根之一。
     */
    if (page.books.length === 0 && page.resultTotal > 0 && page.total > 0) {
      throw new DoubanError('豆瓣返回了残缺页（限流），这次结果不可信', res.status);
    }
    return page.books;
  } catch (err) {
    if (err instanceof DoubanError) throw err;
    // 超时与网络错误统一成 DoubanError(status=undefined)，网关据此熔断
    throw new DoubanError(err instanceof Error ? err.message : '豆瓣请求失败', undefined);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 在线检索：桌面版优先，被拦就退到移动版。
 *
 * 为什么要兜底：桌面版检索页在**机房 IP** 上会被豆瓣换成「登录跳转页」
 * （403）。实测 2026-12-08：云端出口（腾讯云广州）403，同一份代码在本机 200；
 * 百度、GitHub 都通，只有豆瓣对数据中心 IP 要登录态——改请求头改不掉。
 *
 * 移动版通道在同一出口实测 200，字段够用，只是不能翻页、没有简介。
 * 桌面通道能用就用桌面通道（字段更全、能翻页收集作者全集），
 * 桌面通道被拦才退到移动版——两条通道的书目结构一致，网关不用知道走的哪条。
 *
 * `options.mobileFallback === false` 可以关掉兜底（测试用：断言失败路径时
 * 不想被兜底掩盖掉真正的错误）。
 */
export async function searchDouban(query, options = {}) {
  const text = String(query ?? '').trim();
  if (text.length === 0) return [];

  try {
    return await searchDoubanDesktop(query, options);
  } catch (err) {
    if (!(err instanceof DoubanError)) throw err;
    if (options.mobileFallback === false) throw err;
    try {
      return await searchDoubanMobile(query, options);
    } catch (mobileErr) {
      // 移动版的错更接近真相（它才是最后试的那条），但它没 status 时要保留
      // 桌面版的——网关据此判断要不要熔断
      if (mobileErr instanceof DoubanError && mobileErr.status !== undefined) throw mobileErr;
      throw err;
    }
  }
}
