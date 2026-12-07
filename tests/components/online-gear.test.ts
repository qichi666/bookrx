// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import SearchPanel from '@/components/SearchPanel.vue';
import { resetCandidateCacheForTests } from '@/data/candidates.js';
import { resetSubjectCacheForTests } from '@/data/subjects.js';
import { resetPathGraphForTests } from '@/data/path-graph.js';
import { resetOnlineSearchForTests } from '@/lib/book-search/lookup.js';
import { resetProviderCache } from '@/lib/llm-providers.js';

/**
 * 联网书库与档位的组件级验收。
 *
 * 这里盯的是三件用户能感知的事：
 * ① 库里没有的书（余华）也要真的去网上找，不能因为外围池给了几条就停手；
 * ② 结果必须标「未入库」并写出排序依据，不许假装是库内推荐；
 * ③ 精准档要先要 key，key 只进请求头，切档位要重搜。
 */

const INDEX = {
  all_file: 'all.json',
  total: 0,
  by_domain: {},
  generated_at: '2026-12-07',
  source_sha256: 'x',
};

/** 服务端厂商表（真源在 server/rank/providers.mjs） */
const PROVIDERS = [
  {
    id: 'zhipu',
    label: '智谱 GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
    keyHint: 'open.bigmodel.cn 控制台 → API Key',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    keyHint: 'platform.deepseek.com → API Key',
  },
];

const API_BOOK = {
  sourceId: '1001',
  title: '活着',
  authors: ['余华'],
  publisher: '作家出版社',
  year: 2012,
  rating: 9.4,
  ratingCount: 800000,
  url: 'https://book.douban.com/subject/1001/',
  why: ['作者对得上', '评分 9.4（80.0 万人评价）'],
  score: 150,
};

function mountWith() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div>home</div>' } },
      { path: '/result', component: { template: '<div>result</div>' } },
    ],
  });
  return { router, w: mount(SearchPanel, { global: { plugins: [router] } }) };
}

interface Call {
  url: string;
  headers: Record<string, string>;
}

function stubAll(calls: Call[], options: { books?: unknown[] } = {}): void {
  vi.stubGlobal('fetch', async (url: string, init?: { headers?: Record<string, string> }) => {
    const u = String(url);
    calls.push({ url: u, headers: init?.headers ?? {} });
    if (u.includes('/api/providers')) {
      return { ok: true, status: 200, json: async () => ({ providers: PROVIDERS }) };
    }
    if (u.includes('/api/book/search')) {
      const books = options.books ?? [API_BOOK];
      return {
        ok: true,
        status: 200,
        json: async () => ({
          items: books,
          meta: { state: books.length > 0 ? 'books' : 'empty', gear: 'free' },
        }),
      };
    }
    // 外围池给空数组：这个文件只验联网那一层，不掺本地命中
    if (u.includes('candidates/all.json')) return { ok: true, status: 200, json: async () => [] };
    return { ok: true, status: 200, json: async () => INDEX };
  });
}

async function search(w: ReturnType<typeof mount>, text: string): Promise<void> {
  await w.find('input').setValue(text);
  await w.find('form').trigger('submit');
  await flushPromises();
}

/**
 * 按档位名找按钮，不按下标。
 *
 * 档位从一个变成三个之后，按下标找就会在加档、改顺序时集体失效——
 * 而且失效得很安静：点到的还是某个按钮，只是变成了另一个档。
 */
function gearButton(w: ReturnType<typeof mount>, label: string) {
  const found = w.findAll('.gear-btn').find((b) => b.text().includes(label));
  if (found === undefined) throw new Error(`找不到档位按钮：${label}`);
  return found;
}

beforeEach(() => {
  resetCandidateCacheForTests();
  resetSubjectCacheForTests();
  resetPathGraphForTests();
  resetOnlineSearchForTests();
  resetProviderCache();
  localStorage.clear();
});

describe('联网书库', () => {
  it('「余华有什么书」：外围池空也照样联网，并标出排序依据', async () => {
    const calls: Call[] = [];
    stubAll(calls);
    const { w } = mountWith();
    await search(w, '余华有什么书');

    const api = calls.filter((c) => c.url.includes('/api/book/search'));
    expect(api).toHaveLength(1);
    expect(decodeURIComponent(api[0]!.url)).toContain('余华有什么书');

    await vi.waitFor(() => {
      expect(w.text()).toContain('活着');
    });
    expect(w.text()).toContain('未入库');
    expect(w.text()).toContain('为什么是它');
    expect(w.text()).toContain('作者对得上');
  });

  it('在线结果与库内结果同页时，不重复列同一本', async () => {
    const calls: Call[] = [];
    stubAll(calls);
    const { w } = mountWith();
    await search(w, '余华有什么书');
    await vi.waitFor(() => expect(w.text()).toContain('活着'));
    // 只出现一次书名：本地没有这本，在线只该列一次
    const n = w.text().split('活着').length - 1;
    expect(n).toBe(1);
  });
});

describe('档位', () => {
  it('默认免费档，不向服务端要 key', async () => {
    const calls: Call[] = [];
    stubAll(calls);
    const { w } = mountWith();
    await search(w, '余华有什么书');
    const api = calls.find((c) => c.url.includes('/api/book/search'));
    expect(api?.url).toContain('gear=free');
    expect(api?.headers['X-Llm-Key']).toBeUndefined();
  });

  it('点精准档且没有 key 时，先要 key，不偷偷用规则结果冒充', async () => {
    const calls: Call[] = [];
    stubAll(calls);
    const { w } = mountWith();
    await search(w, '余华有什么书');
    const before = calls.filter((c) => c.url.includes('/api/book/search')).length;

    await gearButton(w, '精准').trigger('click');
    await flushPromises();

    expect(w.find('.key-form').exists()).toBe(true);
    // 没拿到 key 之前不重搜
    expect(calls.filter((c) => c.url.includes('/api/book/search'))).toHaveLength(before);
  });

  it('填了 key 后用精准档重搜，key 只在请求头里', async () => {
    const calls: Call[] = [];
    stubAll(calls);
    const { w } = mountWith();
    await search(w, '余华有什么书');

    await gearButton(w, '精准').trigger('click');
    await flushPromises();
    await w.find('.key-input').setValue('sk-test-123');
    await w.find('.key-form').trigger('submit');
    await flushPromises();

    const precise = calls.filter((c) => c.url.includes('gear=precise'));
    expect(precise.length).toBeGreaterThan(0);
    expect(precise[precise.length - 1]!.headers['X-Llm-Key']).toBe('sk-test-123');
    for (const c of calls) expect(c.url).not.toContain('sk-test-123');
  });

  it('key 存在本地，刷新后再搜仍是精准档（用户不用每次重填）', async () => {
    const calls: Call[] = [];
    stubAll(calls);
    const first = mountWith();
    await search(first.w, '余华有什么书');
    await gearButton(first.w, '精准').trigger('click');
    await flushPromises();
    await first.w.find('.key-input').setValue('sk-keep');
    await first.w.find('.key-form').trigger('submit');
    await flushPromises();

    const second = mountWith();
    // 档位随结果出现，刷新后要先搜一次才看得到——但档位本身必须还是精准
    await search(second.w, '余华有什么书');
    expect(second.w.find('.gear-on').text()).toContain('精准');
  });

  it('还没搜过时不显示档位行：先摊「免费 / 精准 / key」是技术选型前置', async () => {
    const { w } = mountWith();
    await flushPromises();
    expect(w.find('.gear-bar').exists()).toBe(false);
  });
});

describe('第三档：增强（本地语义，不用 key 也不花钱）', () => {
  it('选增强档不弹 key 表单，直接重搜', async () => {
    const calls: Call[] = [];
    stubAll(calls);
    const { w } = mountWith();
    await search(w, '余华有什么书');

    await gearButton(w, '增强').trigger('click');
    await flushPromises();

    expect(w.find('.key-form').exists()).toBe(false);
    const enhanced = calls.filter((c) => c.url.includes('gear=enhanced'));
    expect(enhanced.length).toBeGreaterThan(0);
  });

  it('增强档不带 key 头：它不花钱，就不该碰用户的 key', async () => {
    const calls: Call[] = [];
    stubAll(calls);
    const { w } = mountWith();
    await search(w, '余华有什么书');
    await gearButton(w, '增强').trigger('click');
    await flushPromises();

    const enhanced = calls.filter((c) => c.url.includes('gear=enhanced'));
    expect(enhanced[enhanced.length - 1]!.headers['X-Llm-Key']).toBeUndefined();
  });

  it('换档位要重新请求，不拿上一档的结果冒充', async () => {
    const calls: Call[] = [];
    stubAll(calls);
    const { w } = mountWith();
    await search(w, '余华有什么书');
    await gearButton(w, '增强').trigger('click');
    await flushPromises();

    const gears = calls
      .filter((c) => c.url.includes('/api/book/search'))
      .map((c) => new URL(c.url, 'http://x').searchParams.get('gear'));
    expect(gears).toEqual(['free', 'enhanced']);
  });

  it('档位存在本地：刷新后还是增强档', async () => {
    const calls: Call[] = [];
    stubAll(calls);
    const first = mountWith();
    await search(first.w, '余华有什么书');
    await gearButton(first.w, '增强').trigger('click');
    await flushPromises();

    const second = mountWith();
    await search(second.w, '余华有什么书');
    expect(second.w.find('.gear-on').text()).toContain('增强');
  });
});

describe('多厂商接入：别家的 key 也要真能用', () => {
  /** 打开精准档的表单并填上 key */
  async function openPrecise(w: ReturnType<typeof mount>): Promise<void> {
    await gearButton(w, '精准').trigger('click');
    await flushPromises();
    await w.find('.key-input').setValue('sk-test');
    await flushPromises();
  }

  it('厂商下拉里列出服务端的厂商，外加一条「自己填地址」', async () => {
    const calls: Call[] = [];
    stubAll(calls);
    const { w } = mountWith();
    await search(w, '余华有什么书');
    await openPrecise(w);

    const options = w.findAll('.key-select option').map((o) => o.text());
    expect(options).toContain('智谱 GLM');
    expect(options).toContain('DeepSeek');
    expect(options).toContain('其他（自己填地址）');
  });

  it('选了 DeepSeek：请求头里带着厂商 id，不是永远打智谱', async () => {
    const calls: Call[] = [];
    stubAll(calls);
    const { w } = mountWith();
    await search(w, '余华有什么书');
    await openPrecise(w);

    await w.find('.key-select').setValue('deepseek');
    await flushPromises();
    await w.find('.key-form').trigger('submit');
    await flushPromises();

    const precise = calls.filter((c) => c.url.includes('gear=precise'));
    expect(precise.length).toBeGreaterThan(0);
    expect(precise[precise.length - 1]!.headers['X-Llm-Provider']).toBe('deepseek');
  });

  it('自填地址与模型名：两个都走请求头，且不进 URL', async () => {
    const calls: Call[] = [];
    stubAll(calls);
    const { w } = mountWith();
    await search(w, '余华有什么书');
    await openPrecise(w);

    await w.find('.key-select').setValue('custom');
    await flushPromises();
    // 地址要先勾「自己指定接口地址」才出现
    await w.find('.key-check input').setValue(true);
    await flushPromises();
    await w.find('[aria-label="接口地址"]').setValue('https://my-gateway.example.com/v1');
    await w.find('[aria-label="模型名"]').setValue('my-model');
    await w.find('.key-form').trigger('submit');
    await flushPromises();

    const precise = calls.filter((c) => c.url.includes('gear=precise'));
    const last = precise[precise.length - 1]!;
    expect(last.headers['X-Llm-Base-Url']).toBe('https://my-gateway.example.com/v1');
    expect(last.headers['X-Llm-Model']).toBe('my-model');
    expect(last.url).not.toContain('my-gateway');
  });

  it('选了「其他」却没填地址：表单当场说清楚，不发请求', async () => {
    const calls: Call[] = [];
    stubAll(calls);
    const { w } = mountWith();
    await search(w, '余华有什么书');
    await openPrecise(w);

    await w.find('.key-select').setValue('custom');
    await flushPromises();
    await w.find('.key-form').trigger('submit');
    await flushPromises();

    expect(w.find('.key-error').exists()).toBe(true);
    expect(calls.filter((c) => c.url.includes('gear=precise'))).toHaveLength(0);
  });

  it('选了「其他」：地址输入框自动出现，不能让人撞上「找不到能填的框」', async () => {
    const calls: Call[] = [];
    stubAll(calls);
    const { w } = mountWith();
    await search(w, '余华有什么书');
    await openPrecise(w);

    expect(w.find('[aria-label="接口地址"]').exists()).toBe(false);
    await w.find('.key-select').setValue('custom');
    await flushPromises();
    expect(w.find('[aria-label="接口地址"]').exists()).toBe(true);
  });

  it('选了「其他」：模型名提示要说「必填」，不能写「留空用默认（）」', async () => {
    const calls: Call[] = [];
    stubAll(calls);
    const { w } = mountWith();
    await search(w, '余华有什么书');
    await openPrecise(w);

    await w.find('.key-select').setValue('custom');
    await flushPromises();
    const ph = w.find('[aria-label="模型名"]').attributes('placeholder') ?? '';
    expect(ph).toContain('必填');
  });

  it('已知厂商：提示只出现一次「留空用默认」，不能套成两层括号', async () => {
    const calls: Call[] = [];
    stubAll(calls);
    const { w } = mountWith();
    await search(w, '余华有什么书');
    await openPrecise(w);

    const ph = w.find('[aria-label="模型名"]').attributes('placeholder') ?? '';
    expect(ph).toBe('留空用默认（glm-4-flash）');
  });

  it('换厂商后重搜，请求头跟着换：不会拿上一家的结果冒充', async () => {
    const calls: Call[] = [];
    stubAll(calls);
    const { w } = mountWith();
    await search(w, '余华有什么书');
    await openPrecise(w);
    await w.find('.key-form').trigger('submit');
    await flushPromises();

    const first = calls.filter((c) => c.url.includes('gear=precise')).pop()!;
    expect(first.headers['X-Llm-Provider']).toBe('zhipu');

    // 已经有 key 了，此时点「换厂商」重新打开表单
    await w.find('.gear-link').trigger('click');
    await flushPromises();
    await w.find('.key-select').setValue('deepseek');
    await flushPromises();
    await w.find('.key-form').trigger('submit');
    await flushPromises();

    const precise = calls.filter((c) => c.url.includes('gear=precise'));
    expect(precise[precise.length - 1]!.headers['X-Llm-Provider']).toBe('deepseek');
  });

  it('厂商配置存在本地：刷新后不用重选', async () => {
    const calls: Call[] = [];
    stubAll(calls);
    const first = mountWith();
    await search(first.w, '余华有什么书');
    await openPrecise(first.w);
    await first.w.find('.key-select').setValue('deepseek');
    await flushPromises();
    await first.w.find('.key-form').trigger('submit');
    await flushPromises();

    const saved = JSON.parse(localStorage.getItem('bookrx.llmcfg.v1') ?? '{}') as { providerId?: string };
    expect(saved.providerId).toBe('deepseek');
  });
});
