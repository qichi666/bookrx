// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { resetCandidateCacheForTests } from '@/data/candidates.js';
import SearchPanel from '@/components/SearchPanel.vue';

/**
 * 端到端集成（真实书单 + 真实组件 + 真实提交路径）。
 *
 * 复现的是一次真实投诉：用户输入「给我推荐一本毛概」，页面给出
 * 「连不上 + 库里没找到 + 外链」。这里的断言就是那条投诉的验收标准：
 * 页面必须自己给出《毛泽东选集》，而且**不许再去打扰网络**。
 */

const REAL_BOOKS = JSON.parse(
  readFileSync('public/catalog/candidates/all.json', 'utf8'),
) as unknown[];

function mountWith() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div>home</div>' } },
      { path: '/result', component: { template: '<div>result</div>' } },
    ],
  });
  const w = mount(SearchPanel, { global: { plugins: [router] } });
  return { router, w };
}

describe('搜索框接住主题请求（真实书单）', () => {
  beforeEach(() => {
    resetCandidateCacheForTests();
  });

  it('「给我推荐一本毛概」→ 页面给出《毛泽东选集》，且不去打公网', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(String(url));
      // 本站网关：这个用例只关心本地命中，在线那层给「确实没有」
      if (String(url).includes('/api/book/search')) {
        return { ok: true, json: async () => ({ items: [], meta: { state: 'empty' } }) };
      }
      const body = String(url).endsWith('index.json')
        ? { all_file: 'all.json', total: REAL_BOOKS.length, by_domain: {}, generated_at: '2026-10-19', source_sha256: 'x' }
        : REAL_BOOKS;
      return { ok: true, json: async () => body };
    });

    const { router, w } = mountWith();
    await w.find('input').setValue('给我推荐一本毛概');
    await w.find('form').trigger('submit');
    await flushPromises();

    await vi.waitFor(() => {
      expect(w.text()).toContain('毛泽东选集');
    });
    expect(router.currentRoute.value.path).toBe('/'); // 不是困境描述，不该跳结果页
    expect(urls.some((u) => u.includes('openlibrary.org') || u.includes('googleapis.com'))).toBe(false);
    expect(w.text()).not.toContain('网上检索这会儿没成功'); // 没联网，就不该有降级提示
  });

  it('错字版「推荐一边王阳明的书」→ 页面给出王阳明的书，且不去打公网', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(String(url));
      // 本站网关：这个用例只关心本地命中，在线那层给「确实没有」
      if (String(url).includes('/api/book/search')) {
        return { ok: true, json: async () => ({ items: [], meta: { state: 'empty' } }) };
      }
      const body = String(url).endsWith('index.json')
        ? { all_file: 'all.json', total: REAL_BOOKS.length, by_domain: {}, generated_at: '2026-10-19', source_sha256: 'x' }
        : REAL_BOOKS;
      return { ok: true, json: async () => body };
    });

    const { router, w } = mountWith();
    await w.find('input').setValue('推荐一边王阳明的书');
    await w.find('form').trigger('submit');
    await flushPromises();

    await vi.waitFor(() => {
      expect(w.text()).toMatch(/王阳明|传习录/);
    });
    expect(router.currentRoute.value.path).toBe('/');
    expect(urls.some((u) => u.includes('openlibrary.org') || u.includes('googleapis.com'))).toBe(false);
    expect(w.text()).not.toContain('网上检索这会儿没成功');
    // 《语言本能》教训：合著者「欧阳明亮」撞「阳明」二字——不许出现在结果里
    expect(w.text()).not.toContain('语言本能');
  });

  it('查无此书时：本地给空、才去网上找，外网不通时如实说明', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      // 外网两个书目源在测试里一律失败，模拟「本机连不上」
      if (url.includes('openlibrary.org') || url.includes('googleapis.com')) {
        return { ok: false, json: async () => null };
      }
      const body = String(url).endsWith('index.json')
        ? { all_file: 'all.json', total: REAL_BOOKS.length, by_domain: {}, generated_at: '2026-10-19', source_sha256: 'x' }
        : REAL_BOOKS;
      return { ok: true, json: async () => body };
    });

    const { w } = mountWith();
    await w.find('input').setValue('zzzz不存在zzzz');
    await w.find('form').trigger('submit');
    await flushPromises();

    // 本地没有 → 允许去网上找；网络不通时必须说人话，不能甩错误码
    await vi.waitFor(() => {
      expect(w.text()).toContain('网上检索这会儿没成功');
    });
    expect(w.text()).toContain('豆瓣');
  });
});
