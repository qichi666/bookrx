/**
 * 豆瓣移动版检索通道（rexxar 接口）。
 *
 * 为什么需要第二条通道：**桌面版检索页在机房 IP 上会被豆瓣拦掉。**
 * 实测（2026-12-08）：云端部署的出口是腾讯云广州（123.207.45.107），
 * 同一份代码在本机跑是 200，在云端就被换成「豆瓣 - 登录跳转页」（403）。
 * 百度、GitHub、微信读书都通，只有豆瓣对数据中心 IP 要登录态——这不是
 * 代码问题，是豆瓣的风控，改请求头改不掉。
 *
 * 移动版的 rexxar 检索接口在同一出口上实测 200，字段也够用：
 * 书名、作者、年份、出版社、评分、评价人数。它有两个短板，必须如实写明：
 * ① **不支持翻页**：`count` 给到 100 也只回 4-5 条，所以「翻页收集作者全集」
 *    在这条通道上只能拿到第一页；
 * ② **没有简介**（abstract 恒为空），也就没有「为什么是它」里的原文片段。
 *
 * 所以它的定位是**兜底**：桌面通道能用就用桌面通道（字段更全、能翻页），
 * 桌面通道被拦时才退到这里。两个通道的书目结构完全一致，网关不必知道
 * 走的是哪条。
 */

import { DoubanError } from './douban-error.mjs';

const MOBILE_SEARCH = 'https://m.douban.com/rexxar/api/v2/search';

/** 与桌面通道同一套 UA：豆瓣对空 UA 与脚本 UA 都会拦 */
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** 年份段长什么样：`2008`、`2008-1`、`2021-1-1` 都见过（实测） */
const YEAR_PREFIX_RE = /^(19|20)\d{2}/;

/**
 * 作者段里的「角色标记」：这些词是「谁做了什么」而不是作者名本身。
 *
 * 真实数据里出现过「刘慈欣 原著 超侠 编著」这种写法（实测），
 * 整段当作者名会让「作者对得上」永远判不中。
 */
const ROLE_WORDS = ['原著', '编著', '编', '著', '译', '等', '绘', '著述'];

/**
 * 拆 `card_subtitle`：格式是「作者 / 年份 / 出版社」（实测）。
 *
 * 与桌面通道的 `abstract` 不同，这里的顺序是**作者在前、年份在中**，
 * 而且年份段是**必须**的——没有年份的条目不是图书（影视改编的条目长这样：
 * 「中国大陆 / 剧情 科幻 / 杨磊 / 张鲁一 于和伟」），必须滤掉，否则会把
 * 影视剧混进「书」里。
 */
export function parseCardSubtitle(subtitle) {
  const parts = String(subtitle ?? '')
    .split(' / ')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const yearAt = parts.findIndex((p) => YEAR_PREFIX_RE.test(p));
  if (yearAt < 0) return { authors: [], publisher: '', year: null };

  const year = Number(YEAR_PREFIX_RE.exec(parts[yearAt])[0]);
  const authors = yearAt > 0 ? cleanAuthors(parts.slice(0, yearAt).join(' ')) : [];
  const publisher = yearAt + 1 < parts.length ? parts[yearAt + 1] : '';
  return { authors, publisher, year };
}

/** 从作者段里挑出真正的作者名 */
function cleanAuthors(raw) {
  const words = String(raw ?? '')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length > 0)
    .filter((w) => !ROLE_WORDS.some((role) => w === role || w.endsWith(role)));
  if (words.length === 0) return [];
  return words;
}

/**
 * 解析 rexxar 检索响应，取出图书条目。
 *
 * 只认 `layout === 'subject'` 的条目：同一个响应里还混着人物（「余华」本人）、
 * 讨论帖、长评——那些不是书。
 */
export function parseMobileBooks(payload) {
  const items = payload?.subjects?.items;
  if (!Array.isArray(items)) return [];

  const books = [];
  for (const item of items) {
    if (item?.layout !== 'subject') continue;
    const target = item.target ?? {};
    const id = String(item.target_id ?? target.id ?? '').trim();
    const title = typeof target.title === 'string' ? target.title.trim() : '';
    if (!/^\d+$/.test(id) || title.length === 0) continue;

    const { authors, publisher, year } = parseCardSubtitle(target.card_subtitle);
    // 没有年份 = 不是图书条目（影视改编），滤掉
    if (year === null) continue;

    const rating = typeof target.rating?.value === 'number' ? target.rating.value : null;
    const ratingCount = typeof target.rating?.count === 'number' ? target.rating.count : null;

    books.push({
      source: 'douban',
      sourceId: id,
      title,
      authors,
      publisher,
      year,
      rating,
      ratingCount,
      url: `https://book.douban.com/subject/${id}/`,
      abstract: '',
      coverUrl: typeof target.cover_url === 'string' ? target.cover_url : undefined,
    });
  }
  return books;
}

/**
 * 走移动版通道检索。
 *
 * `start` 是翻页用的偏移量。这条通道**不支持翻页**（实测 count 给到 100 也
 * 只回 4-5 条），所以 start>0 时直接返回空数组——让「翻页收集作者全集」
 * 那段逻辑自然停下来，而不是反复打同一个首页。
 */
export async function searchDoubanMobile(query, options = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8000;
  const text = String(query ?? '').trim();
  if (text.length === 0) return [];

  const start = Number.isFinite(options.start) ? Math.max(0, Math.trunc(options.start)) : 0;
  if (start > 0) return [];

  const url = `${MOBILE_SEARCH}?q=${encodeURIComponent(text)}&type=book&count=20`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': UA,
        Accept: 'application/json,text/plain,*/*',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        Referer: 'https://m.douban.com/',
      },
    });
    if (!res.ok) throw new DoubanError(`豆瓣移动版返回 ${res.status}`, res.status);

    let payload;
    try {
      payload = await res.json();
    } catch {
      throw new DoubanError('豆瓣移动版返回的不是 JSON（可能被拦了）', res.status);
    }
    // 结构不认识要报错（让网关熔断），结构认识但确实没匹配的书才是空结果
    if (!Array.isArray(payload?.subjects?.items)) {
      throw new DoubanError('豆瓣移动版页面结构不认识', res.status);
    }
    return parseMobileBooks(payload);
  } catch (err) {
    if (err instanceof DoubanError) throw err;
    throw new DoubanError(err instanceof Error ? err.message : '豆瓣移动版请求失败', undefined);
  } finally {
    clearTimeout(timer);
  }
}
