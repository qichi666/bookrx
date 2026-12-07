// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import SearchPanel from '@/components/SearchPanel.vue';
import { resetCandidateCacheForTests } from '@/data/candidates.js';
import { resetSubjectCacheForTests } from '@/data/subjects.js';
import { resetPathGraphForTests } from '@/data/path-graph.js';
import { resetOnlineSearchForTests } from '@/lib/book-search/lookup.js';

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

beforeEach(() => {
  resetCandidateCacheForTests();
  resetSubjectCacheForTests();
  resetPathGraphForTests();
  resetOnlineSearchForTests();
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

    const buttons = w.findAll('.gear-btn');
    await buttons[1]!.trigger('click');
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

    await w.findAll('.gear-btn')[1]!.trigger('click');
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
    await first.w.findAll('.gear-btn')[1]!.trigger('click');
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
