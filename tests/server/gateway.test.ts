import { describe, expect, it, vi } from 'vitest';
import type { DoubanBook } from '../../server/providers/douban.d.mts';
import { createBreaker } from '../../server/lib/breaker.mjs';
import { createCache } from '../../server/lib/cache.mjs';
import { cacheKeyOf, createGateway, latinFragments, normalizeGear, passesLatinCheck } from '../../server/gateway.mjs';

function book(over: Partial<DoubanBook> & { title: string }): DoubanBook {
  return {
    source: 'douban',
    sourceId: over.sourceId ?? '1',
    title: over.title,
    authors: over.authors ?? [],
    publisher: over.publisher ?? '某出版社',
    year: over.year ?? 2020,
    rating: over.rating ?? null,
    ratingCount: over.ratingCount ?? null,
    url: over.url ?? 'https://book.douban.com/subject/1/',
    abstract: over.abstract ?? '',
  };
}

const SANTI = book({
  sourceId: '3066477',
  title: '三体Ⅱ : 黑暗森林',
  authors: ['刘慈欣'],
  rating: 9.3,
  ratingCount: 320089,
});
const GUNS = book({ sourceId: '1000', title: '三个火枪手', authors: ['大仲马'], rating: 8.4, ratingCount: 20000 });

function gatewayWith(provider: (q: string) => Promise<DoubanBook[]>, extra = {}) {
  return createGateway({
    provider,
    cache: createCache({ ttlMs: 60_000 }),
    breaker: createBreaker({ threshold: 3, cooldownMs: 60_000 }),
    ...extra,
  });
}

describe('网关：取数、排序、缓存', () => {
  it('正常返回：状态 books，结果按相关度排', async () => {
    const gw = gatewayWith(async () => [GUNS, SANTI]);
    const res = await gw({ q: '三体' });
    expect(res.meta.state).toBe('books');
    expect(res.items[0]?.sourceId).toBe('3066477');
    expect(res.items[0]?.why.length).toBeGreaterThan(0);
  });

  it('同一句话只打一次上游，第二次命中缓存', async () => {
    const provider = vi.fn(async () => [SANTI]);
    const gw = gatewayWith(provider);
    await gw({ q: '三体' });
    const second = await gw({ q: '三体' });
    expect(provider).toHaveBeenCalledTimes(1);
    expect(second.meta.cached).toBe(true);
  });

  it('空结果也缓存：废话不反复烧上游配额', async () => {
    const provider = vi.fn(async () => []);
    const gw = gatewayWith(provider);
    expect((await gw({ q: 'asdfghjkl' })).meta.state).toBe('empty');
    expect((await gw({ q: 'asdfghjkl' })).meta.state).toBe('empty');
    expect(provider).toHaveBeenCalledTimes(1);
  });

  it('上游失败返回 error 状态而不是抛异常，并触发熔断', async () => {
    let calls = 0;
    const gw = gatewayWith(async () => {
      calls += 1;
      throw new Error('boom');
    });
    for (let i = 0; i < 3; i += 1) {
      const res = await gw({ q: `第${i}句` });
      expect(res.meta.state).toBe('error');
    }
    const blocked = await gw({ q: '第四句' });
    expect(blocked.meta.state).toBe('off');
    expect(calls).toBe(3); // 熔断后不再打上游
  });

  it('空查询与超长查询直接拒绝，不打上游', async () => {
    const provider = vi.fn(async () => [SANTI]);
    const gw = gatewayWith(provider);
    expect((await gw({ q: '  ' })).meta.state).toBe('invalid');
    expect((await gw({ q: 'x'.repeat(200) })).meta.state).toBe('invalid');
    expect(provider).not.toHaveBeenCalled();
  });
});

describe('网关：相关性闸门（别拿不相干的书凑数）', () => {
  const KNIGHT = book({ sourceId: 'k1', title: '不存在的骑士', authors: ['卡尔维诺'], rating: 8.9, ratingCount: 31611 });
  const FISH = book({ sourceId: 'k2', title: '鱼不存在', authors: ['露露·米勒'], rating: 8.3, ratingCount: 16168 });

  it('乱敲的拉丁串对不上任何一条时返回空，而不是《不存在的骑士》', async () => {
    const gw = gatewayWith(async () => [KNIGHT, FISH]);
    const out = await gw({ q: 'zzzzz不存在' });
    expect(out.meta.state).toBe('empty');
    expect(out.items).toEqual([]);
  });

  it('拉丁词真出现在书名里就放行', async () => {
    const py = book({ sourceId: 'p1', title: 'Python编程：从入门到实践', authors: ['Eric Matthes'], rating: 9.1, ratingCount: 8000 });
    const gw = gatewayWith(async () => [py]);
    const out = await gw({ q: 'Python编程' });
    expect(out.meta.state).toBe('books');
    expect(out.items[0]?.title).toContain('Python');
  });

  it('拉丁词出现在作者里也算对得上', async () => {
    const py = book({ sourceId: 'p2', title: '流畅的 Python', authors: ['Luciano Ramalho'], rating: 9.0, ratingCount: 3000 });
    const gw = gatewayWith(async () => [py]);
    const out = await gw({ q: 'python' });
    expect(out.meta.state).toBe('books');
  });

  it('纯中文查询不套这条规则：中文按字面模糊本来就是对的', async () => {
    const gw = gatewayWith(async () => [KNIGHT]);
    const out = await gw({ q: '不存在的书' });
    expect(out.meta.state).toBe('books');
  });

  it('两字以内的拉丁词不触发（AI、C 语言这类太容易误伤）', () => {
    expect(latinFragments('AI 时代')).toEqual([]);
    expect(latinFragments('C 语言')).toEqual([]);
    expect(latinFragments('python 入门')).toEqual(['python']);
  });

  it('没有任何拉丁片段时永远放行', () => {
    expect(passesLatinCheck([KNIGHT], [])).toBe(true);
  });
});

describe('网关：精准档与降级', () => {
  it('没填 key 时退回规则排序，并如实说明，不冒充精准结果', async () => {
    const gw = gatewayWith(async () => [SANTI, GUNS]);
    const res = await gw({ q: '三体', gear: 'precise' });
    expect(res.meta.state).toBe('books');
    expect(res.meta.rerank).toContain('没填 key');
    expect(res.items[0]?.sourceId).toBe('3066477');
  });

  it('模型重排成功时，理由来自模型，并标记 pickedBy', async () => {
    const rerank = vi.fn(async () => ({
      picks: [{ book: GUNS, why: '用户想找三体，但这本同样是大仲马的冒险小说' }],
      model: 'fake-model',
    }));
    const gw = gatewayWith(async () => [SANTI, GUNS], { rerank });
    const res = await gw({ q: '三体', gear: 'precise', apiKey: 'k-123' });
    expect(res.items[0]?.sourceId).toBe('1000');
    expect(res.items[0]?.pickedBy).toBe('llm');
    expect(res.items[0]?.why[0]).toContain('大仲马');
  });

  it('模型调用成功但没挑出书时，不说「模型重排」，如实按规则排', async () => {
    const rerank = vi.fn(async () => ({ picks: [], model: 'fake-model' }));
    const gw = gatewayWith(async () => [SANTI, GUNS], { rerank });
    const res = await gw({ q: '三体', gear: 'precise', apiKey: 'k-123' });
    expect(res.meta.state).toBe('books');
    expect(res.items[0]?.sourceId).toBe('3066477');
    expect(res.meta.rerank).toContain('没挑出合适的');
    expect(res.meta.rerank).not.toContain('模型重排');
  });

  it('模型挂了就退回规则排序，并明确「不额外计费」', async () => {
    const rerank = vi.fn(async () => {
      throw new Error('429');
    });
    const gw = gatewayWith(async () => [SANTI, GUNS], { rerank });
    const res = await gw({ q: '三体', gear: 'precise', apiKey: 'k-123' });
    expect(res.meta.state).toBe('books');
    expect(res.items[0]?.sourceId).toBe('3066477');
    expect(res.meta.rerank).toContain('不额外计费');
  });

  it('没填 key 的精准档结果不进缓存，避免规则结果被冒充成精准结果', async () => {
    const provider = vi.fn(async () => [SANTI]);
    const gw = gatewayWith(provider);
    await gw({ q: '三体', gear: 'precise' });
    const again = await gw({ q: '三体', gear: 'precise' });
    expect(provider).toHaveBeenCalledTimes(2);
    expect(again.meta.cached).toBeUndefined();
  });

  it('缓存键区分档位，免费档与精准档不互相污染', () => {
    expect(cacheKeyOf('三体', 'free')).not.toBe(cacheKeyOf('三体', 'precise', 'glm-4-flash'));
  });

  it('缓存键区分三档：增强档与免费档结果不同，不能共用缓存', () => {
    expect(cacheKeyOf('三体', 'free')).not.toBe(cacheKeyOf('三体', 'enhanced'));
    expect(cacheKeyOf('三体', 'enhanced')).not.toBe(cacheKeyOf('三体', 'precise'));
  });

  it('档位归一：只认三个值，别的都当免费档', () => {
    expect(normalizeGear('enhanced')).toBe('enhanced');
    expect(normalizeGear('precise')).toBe('precise');
    expect(normalizeGear('free')).toBe('free');
    expect(normalizeGear('乱填')).toBe('free');
    expect(normalizeGear(undefined)).toBe('free');
  });
});

describe('网关：增强档（本地语义扩展）', () => {
  it('词典命中时：多路检索后合并，同一本书只出现一次', async () => {
    const provider = vi.fn(async (q: string) =>
      q === '学车' ? [book({ sourceId: 'a1', title: '学车手册' })] : [book({ sourceId: 'a1', title: '学车手册' })],
    );
    const gw = gatewayWith(provider);
    const res = await gw({ q: '学车考驾照要看什么书', gear: 'enhanced' });

    expect(provider.mock.calls.length).toBeGreaterThan(1);
    expect(res.meta.state).toBe('books');
    // 同一本书在两路里都命中，只该留一条
    expect(res.items.filter((i) => i.sourceId === 'a1')).toHaveLength(1);
  });

  it('词典没命中时：只打一次上游，不为了「显得聪明」多压豆瓣', async () => {
    const provider = vi.fn(async () => [SANTI]);
    const gw = gatewayWith(provider);
    await gw({ q: '量子力学入门', gear: 'enhanced' });
    expect(provider).toHaveBeenCalledTimes(1);
  });

  it('如实说明这一档干了什么：扩了哪几句', async () => {
    const provider = vi.fn(async () => [SANTI]);
    const gw = gatewayWith(provider);
    const res = await gw({ q: '学车考驾照要看什么书', gear: 'enhanced' });
    expect(res.meta.rerank).toContain('语义增强');
    expect(res.meta.rerank).toContain('学车');
  });

  it('词典没收这句时也要说实话，不能假装扩了', async () => {
    const provider = vi.fn(async () => [SANTI]);
    const gw = gatewayWith(provider);
    const res = await gw({ q: '量子力学入门', gear: 'enhanced' });
    expect(res.meta.rerank).toContain('没收');
  });

  it('一路失败不影响其余各路：有一路挂了就少一路，不整次崩', async () => {
    let n = 0;
    const provider = vi.fn(async () => {
      n += 1;
      if (n === 1) throw new Error('boom');
      return [SANTI];
    });
    const gw = gatewayWith(provider);
    const res = await gw({ q: '学车考驾照要看什么书', gear: 'enhanced' });
    expect(res.meta.state).toBe('books');
    expect(res.items.length).toBeGreaterThan(0);
  });

  it('全部失败才算失败：这时才熔断', async () => {
    const provider = vi.fn(async () => {
      throw new Error('boom');
    });
    const gw = gatewayWith(provider);
    const res = await gw({ q: '学车考驾照要看什么书', gear: 'enhanced' });
    expect(res.meta.state).toBe('error');
  });

  it('增强档的结果进缓存：多打了几路上游，不该每次都重打', async () => {
    const provider = vi.fn(async () => [SANTI]);
    const gw = gatewayWith(provider);
    await gw({ q: '学车考驾照要看什么书', gear: 'enhanced' });
    const again = await gw({ q: '学车考驾照要看什么书', gear: 'enhanced' });
    expect(again.meta.cached).toBe(true);
  });

  it('扩展词命中的书给语义加分，并写出可验证的理由', async () => {
    const provider = vi.fn(async (q: string) =>
      q === '驾驶' ? [book({ sourceId: 'd1', title: '驾驶的心理学', rating: 8.0, ratingCount: 100 })] : [],
    );
    const gw = gatewayWith(provider);
    const res = await gw({ q: '学车考驾照要看什么书', gear: 'enhanced' });
    const hit = res.items.find((i) => i.sourceId === 'd1');
    expect(hit).toBeDefined();
    expect(hit?.why.join(' ')).toContain('近义说法对得上');
  });
});

describe('网关：作者作品全集（增强档）', () => {
  const YUHUA = book({ sourceId: 'y1', title: '活着', authors: ['余华'], rating: 9.4, ratingCount: 800000 });
  const YUHUA2 = book({ sourceId: 'y2', title: '第七天', authors: ['余华'], rating: 8.5, ratingCount: 200000 });
  const ABOUT = book({ sourceId: 'a1', title: '余华评传', authors: ['王光远'], rating: 7.2, ratingCount: 3000 });

  /** 首页给两本余华的书 + 一本别人写的余华；翻页再给一本 */
  function authorProvider() {
    return vi.fn(async (_q: string, opts?: { start?: number }) => {
      const start = opts?.start ?? 0;
      if (start === 0) return [YUHUA, YUHUA2, ABOUT];
      if (start === 15) return [YUHUA2, ABOUT, book({ sourceId: 'y3', title: '文城', authors: ['余华'] })];
      return [];
    });
  }

  it('查作者时翻页，把该作者的作品补齐', async () => {
    const provider = authorProvider();
    const gw = gatewayWith(provider);
    const res = await gw({ q: '余华有什么书', gear: 'enhanced' });

    const ids = res.items.map((i) => i.sourceId);
    expect(ids).toContain('y3');
    expect(provider.mock.calls.length).toBeGreaterThan(1);
  });

  it('别人写的《余华评传》不算余华的作品：用户问的是「有什么书」', async () => {
    const provider = authorProvider();
    const gw = gatewayWith(provider);
    const res = await gw({ q: '余华有什么书', gear: 'enhanced' });
    expect(res.items.map((i) => i.sourceId)).not.toContain('a1');
  });

  it('如实说明翻到了第几页', async () => {
    const provider = authorProvider();
    const gw = gatewayWith(provider);
    const res = await gw({ q: '余华有什么书', gear: 'enhanced' });
    expect(res.meta.rerank).toContain('余华');
    expect(res.meta.rerank).toContain('页');
  });

  it('免费档不翻页：它要的是快', async () => {
    const provider = authorProvider();
    const gw = gatewayWith(provider);
    await gw({ q: '余华有什么书', gear: 'free' });
    expect(provider).toHaveBeenCalledTimes(1);
  });

  it('不是作者查询时不翻页：查书名就只打一次', async () => {
    const provider = vi.fn(async () => [SANTI]);
    const gw = gatewayWith(provider);
    await gw({ q: '三体', gear: 'enhanced' });
    expect(provider).toHaveBeenCalledTimes(1);
  });
});

describe('网关：查询改写（受众 → 题材）', () => {
  const HAITI = book({ sourceId: '24529161', title: '海蒂怀孕大百科', authors: [], rating: 9, ratingCount: null });
  const HUAIBI = book({ sourceId: '1151386', title: '怀孕圣经', authors: [], rating: 8.2, ratingCount: null });

  it('「给我一本孕妇看的书」：改写词走 HTML 通道，桌面通道不被打', async () => {
    const desktop = vi.fn(async () => []);
    const html = vi.fn(async () => [HUAIBI, HAITI]);
    const gw = gatewayWith(desktop, { htmlProvider: html });
    const res = await gw({ q: '给我一本孕妇看的书', gear: 'free' });
    expect(res.meta.state).toBe('books');
    expect(html).toHaveBeenCalled();
    expect(desktop).not.toHaveBeenCalled();
    expect(res.meta.rerank).toContain('孕妇');
    expect(res.meta.rerank).toContain('怀孕');
  });

  it('HTML 通道一无所获时退回桌面兜底，不让改写把搜索变成死路', async () => {
    const desktop = vi.fn(async () => [HAITI]);
    const html = vi.fn(async () => []);
    const gw = gatewayWith(desktop, { htmlProvider: html });
    const res = await gw({ q: '老人看什么书', gear: 'free' });
    expect(res.meta.state).toBe('books');
    expect(html).toHaveBeenCalled();
    expect(desktop).toHaveBeenCalled();
  });

  it('改写词命中书名时给语义加分，理由里写清是哪个词', async () => {
    // 书名里真含「绘本」才加分；《海蒂怀孕大百科》不含就不该硬加——
    // 语义加分只给「扩出来才得到的信息」，不能对所有书无差别撒分。
    const pictureBook = book({ sourceId: '8', title: '小熊宝宝绘本', authors: [], rating: 9.1, ratingCount: null });
    const html = vi.fn(async () => [HAITI, pictureBook]);
    const gw = gatewayWith(async () => [], { htmlProvider: html });
    const res = await gw({ q: '给我一本8岁小孩读的书', gear: 'free' });
    expect(res.meta.state).toBe('books');
    const matched = res.items.find((b) => b.sourceId === '8');
    expect(matched?.why.join('')).toContain('绘本');
  });

  it('非找书问句在检索前就被拦下，不打任何上游', async () => {
    const desktop = vi.fn(async () => [SANTI]);
    const html = vi.fn(async () => []);
    const gw = gatewayWith(desktop, { htmlProvider: html });
    const res = await gw({ q: '我昨天拉屎拉出血了怎么办', gear: 'free' });
    expect(res.meta.state).toBe('not_book');
    expect(res.meta.message).toContain('医生');
    expect(desktop).not.toHaveBeenCalled();
    expect(html).not.toHaveBeenCalled();
  });
});

describe('网关：精准档 LLM 改写', () => {
  it('模型判 not_book 时不检索、不排序，如实回绝', async () => {
    const desktop = vi.fn(async () => [SANTI]);
    const rewriter = vi.fn(async () => ({ notBook: true, terms: [], via: '', model: 'glm', provider: '智谱' }));
    const rerank = vi.fn(async () => ({ picks: [], model: 'glm' }));
    const gw = gatewayWith(desktop, { rewriter, rerank });
    const res = await gw({ q: '帮我写篇论文', gear: 'precise', apiKey: 'sk-x' });
    expect(res.meta.state).toBe('not_book');
    expect(rewriter).toHaveBeenCalled();
    expect(desktop).not.toHaveBeenCalled();
    expect(rerank).not.toHaveBeenCalled();
  });

  it('模型改写产出题材词，说明里写清「翻成什么」', async () => {
    const rewriter = vi.fn(async () => ({
      notBook: false,
      terms: ['怀孕', '孕期'],
      via: '孕妇',
      model: 'deepseek-chat',
      provider: 'DeepSeek',
    }));
    const html = vi.fn(async () => [book({ sourceId: '9', title: '怀孕圣经' })]);
    const gw = gatewayWith(async () => [], { rewriter, htmlProvider: html, rerank: async () => ({ picks: [], model: 'x' }) });
    const res = await gw({ q: '孕妇读什么', gear: 'precise', apiKey: 'sk-x' });
    expect(res.meta.state).toBe('books');
    expect(res.meta.rerank).toContain('模型改写');
    expect(res.meta.rerank).toContain('怀孕');
    expect(html).toHaveBeenCalled();
  });

  it('模型改写失败时退回本地词典，搜索照常进行', async () => {
    const rewriter = vi.fn(async () => {
      throw new Error('模型接口返回 500');
    });
    const html = vi.fn(async () => [book({ sourceId: '9', title: '绘本' })]);
    const gw = gatewayWith(async () => [], { rewriter, htmlProvider: html });
    const res = await gw({ q: '小孩读什么', gear: 'precise', apiKey: 'sk-x' });
    expect(res.meta.state).toBe('books');
    expect(res.meta.rerank).toContain('本地词典');
    expect(html).toHaveBeenCalled();
  });

  it('没填 key 时精准档只走本地改写，不调模型', async () => {
    const rewriter = vi.fn(async () => ({ notBook: false, terms: ['x'], via: '', model: '', provider: '' }));
    const gw = gatewayWith(async () => [], { rewriter, htmlProvider: async () => [book({ sourceId: '1', title: '绘本' })] });
    await gw({ q: '小孩读什么', gear: 'precise', apiKey: '' });
    expect(rewriter).not.toHaveBeenCalled();
  });
});
