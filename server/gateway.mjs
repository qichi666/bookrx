/**
 * 书目网关：一个入口，负责「取数 → 排序 → 缓存 → 降级」。
 *
 * 为什么要有这一层，而不是让前端直连：豆瓣不发 CORS 头，浏览器拿不到响应；
 * 国内也没有开放的中文书目 API。所以联网这件事必须落在一个薄后端上。
 *
 * 设计上的四个约束，都是为了「上游挂了也不能白屏」：
 * 1. 缓存命中直接返回，连熔断器都不问——缓存里的结果不会因为上游挂了而失效
 * 2. 熔断打开时秒回 `off`，不让每个用户都白等满超时
 * 3. 上游空结果缓存住：同一句废话不反复打上游（这类查询最容易把配额烧光）
 * 4. 精准档失败**退回规则排序**，而不是返回空——用户花了钱还看不到东西是最糟的
 *
 * 检索前还有一道**改写**（rank/rewrite.mjs）：用户说「给8岁小孩的书」，书里
 * 写的是「绘本/童书」——受众词得先翻成题材词才检索得到。这是「搜不到」的根治。
 * 不是找书的话（问诊等）在改写阶段就被拦下，不硬凑书单。
 */

import { createBreaker } from './lib/breaker.mjs';
import { createCache } from './lib/cache.mjs';
import { rerankWithLlm } from './rank/llm.mjs';
import { coreQuery, rankByRules } from './rank/rules.mjs';
import { prepareSearch } from './rank/prepare.mjs';
import { rewriteWithLlm } from './rank/rewrite-llm.mjs';
import { collectAuthorWorks, detectAuthor, matchesAuthor } from './rank/author-collect.mjs';
import { SEARCH_PAGE_SIZE } from './providers/douban.mjs';
import { searchDouban } from './providers/douban.mjs';
import { searchDoubanMobileHtml } from './providers/douban-mobile-html.mjs';

const MAX_QUERY = 80;

/** 缓存键带上档位与模型：不同档位的排序结果不能互相污染 */
/**
 * 拉丁片段抽取：连续的 3 位以上字母/数字。
 *
 * 只针对拉丁片段是有意的。中文按字面模糊是合理的——搜「失恋」命中
 * 《失恋33天》本来就对；但搜「zzzzz不存在」时豆瓣会返回《不存在的骑士》
 * 《鱼不存在》，因为它只认「不存在」这三个字。这类结果会让用户觉得
 * 「搜什么都有书」，比空白更糟：空白至少是诚实的。
 */
export function latinFragments(text) {
  return String(text ?? '').toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];
}

/** core 里的每个拉丁片段，至少要有一条结果的标题或作者包含它 */
export function passesLatinCheck(books, fragments) {
  if (fragments.length === 0) return true;
  return books.some((b) => {
    const hay = `${b.title ?? ''} ${(b.authors ?? []).join(' ')}`.toLowerCase();
    return fragments.some((f) => hay.includes(f));
  });
}

/**
 * 缓存键。
 *
 * 三档的排序结果完全不同，缓存必须分开：免费档与增强档是规则排的，
 * 精准档是模型排的。精准档还要把厂商、模型名、接口地址一起算进来——
 * 同一个 query 在智谱和 DeepSeek 下排出来的顺序可能完全不同，共用缓存
 * 就等于让后一次的用户看到上一个厂商的结果。地址也要算：两个用户都
 * 可能选「自定义」，但指的是两家不同的服务。
 */
export function cacheKeyOf(query, gear, model, providerId, baseUrl) {
  const q = query.trim().toLowerCase();
  if (gear === 'precise') {
    return `p|${providerId ?? 'custom'}|${model ?? 'default'}|${baseUrl ?? ''}|${q}`;
  }
  if (gear === 'enhanced') return `e|${q}`;
  return `f|${q}`;
}

/**
 * 档位归一。
 *
 * 只认三个值，别的都当免费档：档位是从 URL 来的字符串，来历不明，
 * 不校验就等于把任意字符串带进分支判断里。
 */
export function normalizeGear(value) {
  if (value === 'precise') return 'precise';
  if (value === 'enhanced') return 'enhanced';
  return 'free';
}

/**
 * 多路检索：分别打上游，按 sourceId 去重后合并。
 *
 * 去重是必须的：「驾照」和「学车」两路都可能命中同一本书，不去重的话
 * 同一本书会在列表里出现两次。
 *
 * 一路失败不影响其余各路——增强档多打的那两次本来就是「多找些」，
 * 有一路挂了就少一路，不该把整次搜索拖下水。只有**全部**失败才算失败
 * （这时才该熔断）。
 */
async function collect(provider, lookups) {
  const seen = new Set();
  const out = [];
  let lastError = null;
  let succeeded = 0;

  for (const term of lookups) {
    let books;
    try {
      books = await provider(term);
      succeeded += 1;
    } catch (err) {
      lastError = err;
      continue;
    }
    if (!Array.isArray(books)) continue;
    for (const b of books) {
      const id = String(b.sourceId);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(b);
    }
  }

  if (succeeded === 0 && lastError !== null) throw lastError;
  return out;
}

/**
 * 合并两批书：按 sourceId 去重，先到的留下。
 *
 * 「先到的留下」不是随便定的：同一本书在不同检索式下的字段可能略有差别，
 * 但 sourceId 相同就是同一条记录，取第一条即可。
 */
function mergeBooks(a, b) {
  const seen = new Set(a.map((x) => String(x.sourceId)));
  const out = [...a];
  for (const x of b) {
    const id = String(x.sourceId);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(x);
  }
  return out;
}

export function createGateway(options = {}) {
  const provider = options.provider ?? searchDouban;
  /** 题材词走这条通道：移动 HTML 页按题材召回，rexxar 只认书名/人名 */
  const htmlProvider = options.htmlProvider ?? searchDoubanMobileHtml;
  const cache = options.cache ?? createCache();
  const breaker = options.breaker ?? createBreaker();
  const rerank = options.rerank ?? rerankWithLlm;
  const rewriter = options.rewriter ?? rewriteWithLlm;
  const limit = options.limit ?? 10;
  const now = options.now ?? Date.now;

  return async function search(input = {}) {
    const started = now();
    const query = String(input.q ?? '').trim();
    const gear = normalizeGear(input.gear);
    const apiKey = typeof input.apiKey === 'string' ? input.apiKey : '';
    const model = typeof input.model === 'string' ? input.model : undefined;
    const providerId = typeof input.providerId === 'string' ? input.providerId : undefined;
    const baseUrl = typeof input.baseUrl === 'string' ? input.baseUrl : undefined;

    if (query.length === 0) {
      return { items: [], meta: { state: 'invalid', gear, message: '说点什么再搜。' } };
    }
    if (query.length > MAX_QUERY) {
      return { items: [], meta: { state: 'invalid', gear, message: '这句话太长了，挑重点说。' } };
    }

    const key = cacheKeyOf(query, gear, model, providerId, baseUrl);
    const hit = cache.get(key);
    if (hit !== null) {
      return { ...hit, meta: { ...hit.meta, cached: true, tookMs: now() - started } };
    }

    if (!breaker.allow()) {
      return {
        items: [],
        meta: {
          state: 'off',
          gear,
          message: '网上这个源连着几次没成功，先停一会儿再试。本地库不受影响。',
        },
      };
    }

    // 上游按「剥过壳的核心词」查：豆瓣按书名匹配，整句送过去只会返回
    // 标题里带「有什么书」的无关书（实测）。排序仍用原句，保留用户语境。
    const upstream = coreQuery(query);
    const lookup = upstream.length > 0 ? upstream : query;

    // 意图分流 + 查询改写：详见 rank/prepare.mjs
    const prepared = await prepareSearch({
      query, lookup, gear, apiKey, model, providerId, baseUrl, rewriter,
    });
    if (prepared.reject !== null) {
      const out = {
        items: [],
        meta: { state: 'not_book', gear, message: prepared.reject },
      };
      // 拒绝也缓存：同一句问话不反复走分流
      cache.set(key, out, 10 * 60 * 1000);
      return out;
    }
    const { lookups, useHtml, extras, via, note: rewriteNote } = prepared;

    let raw;
    try {
      // 题材词走 HTML 通道；一路拿不到书就退回桌面/移动 JSON 兜底
      if (useHtml) {
        const htmlBooks = await collect(htmlProvider, lookups);
        raw = htmlBooks.length > 0 ? htmlBooks : await collect(provider, [lookup]);
      } else {
        raw = await collect(provider, lookups);
      }
      breaker.success();
    } catch (err) {
      breaker.failure();
      return {
        items: [],
        meta: {
          state: 'error',
          gear,
          message: `网上检索这会儿没成功${err instanceof Error && err.status ? `（${err.status}）` : ''}。本地库不受影响，也可以直接去豆瓣搜。`,
        },
      };
    }

    /**
     * 增强档：查作者的话，把这个作者的作品翻完整。
     *
     * 豆瓣的作者页抓不到（被安全墙拦），所以「全集」靠翻页实现：
     * 检索接口分页且带总条数，翻到的结果再按作者归属过滤——别人写的
     * 《余华评传》不算余华的作品。
     *
     * 只在增强档做：翻页是多打几次上游，免费档要的是「快」。
     */
    let authorNote = null;
    let authorMode = null;
    if (gear === 'enhanced') {
      const detected = detectAuthor(lookup, raw);
      if (detected !== null) {
        const extra = await collectAuthorWorks({
          provider,
          query: lookup,
          author: detected.author,
          pageSize: SEARCH_PAGE_SIZE,
        });
        if (extra.books.length > 0) {
          raw = mergeBooks(raw, extra.books);
        }
        /**
         * 用户问的就是这个作者时，整份结果按作者过滤。
         *
         * 搜「余华」会捞回《余华评传》《余华论》——那是别人写的余华。
         * 用户问的是「余华有什么书」，不是「关于余华的书」，所以这些要剔掉。
         * 查「余华和莫言」时不剔：那时问的是两个人。
         */
        if (detected.exact) {
          const filtered = raw.filter((b) => matchesAuthor(b, detected.author));
          if (filtered.length > 0) raw = filtered;
          // 排序也换规则：作者模式下书名不算分，否则合集会压过代表作
          authorMode = detected.author;
        }
        authorNote = `「${detected.author}」的作品翻到第 ${extra.pages + 1} 页`;
      }
    }

    if (!Array.isArray(raw) || raw.length === 0) {
      const out = { items: [], meta: { state: 'empty', gear } };
      // 空结果只短缓存：上游限流时也可能返回空，缓存一天等于把一次抖动
      // 变成一天的空结果
      cache.set(key, out, 10 * 60 * 1000);
      return out;
    }

    // 相关性闸门：上游的模糊匹配会把「zzzzz不存在」匹配成《不存在的骑士》。
    // 一条都对不上就如实说没有，不要拿不相干的书凑数。
    if (!passesLatinCheck(raw, latinFragments(lookup))) {
      const out = {
        items: [],
        meta: { state: 'empty', gear, message: '这次没找到对得上的书，换个说法试试。' },
      };
      cache.set(key, out, 10 * 60 * 1000);
      return out;
    }

    // 精准档先把候选放宽到 20 条交给模型挑，再收敛到展示条数。
    // 增强档也放宽一点：多路检索合并进来的候选更多，先让规则排一遍再看前 10。
    const ranked = rankByRules(raw, query, gear === 'free' ? limit : 20, extras, authorMode);
    let items = ranked.slice(0, limit);
    let rerankNote = null;

    /**
     * 如实说明这一轮干了什么：改写了什么、扩了哪几句、翻了几页。
     * 用户有权知道「为什么给我这几本」——尤其是改写把「小孩」换成了「绘本」，
     * 不说清楚会让人以为搜错了。
     */
    const notes = [];
    if (rewriteNote !== null) notes.push(rewriteNote);
    else if (via.length > 0 && useHtml) {
      // 本地受众改写：tell 用户「小孩」被翻成了「绘本」，别以为搜错了
      notes.push(`按「${via.join('、')}」翻成题材词「${lookups.join('、')}」找的`);
    }
    if (gear === 'enhanced' && !useHtml) {
      notes.push(
        via.length > 0
          ? `语义增强（按「${via.join('、')}」扩成 ${lookups.length} 路检索）`
          : '语义增强（本地词典没收这句，按字面排）',
      );
      if (authorNote !== null) notes.push(authorNote);
    }
    if (notes.length > 0) rerankNote = notes.join('；');

    const withNote = (s) => {
      rerankNote = rerankNote === null ? s : `${rerankNote}；${s}`;
    };
    if (gear === 'precise') {
      if (apiKey.length === 0) {
        withNote('没填 key，这次按规则排的');
      } else {
        try {
          const result = await rerank({ query, books: ranked, apiKey, model, providerId, baseUrl });
          if (result.picks.length > 0) {
            items = result.picks.slice(0, limit).map((p) => ({
              ...p.book,
              why: p.why.length > 0 ? [p.why] : p.book.why,
              pickedBy: 'llm',
            }));
            const providerNote = result.provider ? result.provider : '';
            withNote(`模型重排（${[providerNote, result.model].filter(Boolean).join(' · ')}）`);
          } else {
            // 模型调用成功但没挑出书（返回空数组 / 输出格式没解析出来）。
            // 不能写「模型重排」——那是在骗用户说这次排序用了模型。
            withNote('模型这次没挑出合适的，按规则排序展示');
          }
        } catch (e) {
          // 花了钱却没结果是最糟的：退回规则排序，并如实说明。
          // 错误类型只进服务端日志（callLlmText 的报错不含 key），方便定位超时/限流。
          console.error('[精准档] 模型重排失败：', String(e?.message ?? e));
          withNote('精准档这次没成功，已退回规则排序（不额外计费）');
        }
      }
    }

    const out = {
      items,
      meta: {
        state: 'books',
        gear,
        count: items.length,
        rerank: rerankNote,
        tookMs: now() - started,
      },
    };

    // 没填 key 的「精准档」不缓存：否则会把规则结果冒充成精准结果固定下来
    if (gear !== 'precise' || apiKey.length > 0) cache.set(key, out);
    return out;
  };
}
