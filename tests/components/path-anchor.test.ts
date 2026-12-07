// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { resetCandidateCacheForTests } from '@/data/candidates.js';
import { resetSubjectCacheForTests } from '@/data/subjects.js';
import { resetPathGraphForTests } from '@/data/path-graph.js';
import SearchPanel from '@/components/SearchPanel.vue';

/**
 * 「刚看完《活着》，接下来读什么」这条链的组件层验收。
 *
 * 修之前用户看到的是：外围区列着《活着》（他刚看完的那本）、
 * 一句「这本书的下一步顺序还没整理好，先看看同一本的方向。」
 * ——但页面上一本书都没有，那句话是空的。
 *
 * 现在必须做到三件：
 *  ① 先确认「你说的是这本」——锚点认不对，后面排得再整齐也是错的；
 *  ② 路径图没有它的边时，退到同一个作者的其他书（硬事实，不用推断）；
 *  ③ 同一页不许自相矛盾：一边说「你现在这本 活着」、一边说「库里没找到」。
 */

const CANDIDATES = JSON.parse(readFileSync('public/catalog/candidates/all.json', 'utf8'));
const SUBJECT_INDEX = JSON.parse(readFileSync('public/catalog/subjects/index.json', 'utf8'));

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

/** 空图 + 真实书目 + 真实分片索引：模拟「这本不在路径图里」的线上状态 */
function stubEmptyGraph(): void {
  vi.stubGlobal('fetch', async (url: string) => {
    const u = String(url);
    if (u.includes('openlibrary.org') || u.includes('googleapis.com')) {
      return { ok: false, json: async () => null };
    }
    if (u.includes('path/graph.json')) {
      return { ok: true, json: async () => ({ generated_at: 'x', model: 'x', embedding_model: 'x', edges: [] }) };
    }
    if (u.includes('subjects/index.json')) return { ok: true, json: async () => SUBJECT_INDEX };
    if (u.includes('candidates/all.json')) return { ok: true, json: async () => CANDIDATES };
    if (u.endsWith('index.json')) {
      return {
        ok: true,
        json: async () => ({ all_file: 'all.json', total: CANDIDATES.length, by_domain: {}, generated_at: 'x', source_sha256: 'x' }),
      };
    }
    return { ok: true, json: async () => null };
  });
}

describe('路径意图的锚点（《活着》）', () => {
  beforeEach(() => {
    resetCandidateCacheForTests();
    resetSubjectCacheForTests();
    resetPathGraphForTests();
  });

  it('认出锚点，退到同一个作者的其他书，且不留空话', async () => {
    stubEmptyGraph();
    const { w } = mountWith();
    await w.find('input').setValue('刚看完《活着》，接下来读什么');
    await w.find('form').trigger('submit');
    await flushPromises();
    await vi.waitFor(() => {
      expect(w.find('.path-current').exists()).toBe(true);
    });

    // ① 先确认锚点
    const current = w.find('.path-current').text();
    expect(current).toContain('你现在这本');
    expect(current).toContain('活着');
    expect(current).toContain('余华');

    // ② 退到同作者
    expect(w.text()).toContain('同一个作者的其他书');
    expect(w.find('.path-author-list').text()).toContain('十八岁出门远行');

    // ③ 那句空话必须消失，且同页不许自相矛盾
    expect(w.text()).not.toContain('先看看同一本的方向');
    expect(w.text()).not.toContain('库里没找到');
  });

  it('锚点书本身不重复出现在外围结果区', async () => {
    stubEmptyGraph();
    const { w } = mountWith();
    await w.find('input').setValue('刚看完《活着》，接下来读什么');
    await w.find('form').trigger('submit');
    await flushPromises();
    await vi.waitFor(() => {
      expect(w.find('.path-current').exists()).toBe(true);
    });
    // 锚点已经在路径区以「你现在这本」出现过，外围区不该再列一遍
    expect(w.text()).not.toContain('外围书库里还有');
  });

  it('换一位作者同样成立：《百年孤独》→ 马尔克斯的其他书', async () => {
    stubEmptyGraph();
    const { w } = mountWith();
    await w.find('input').setValue('刚看完《百年孤独》，接下来读什么');
    await w.find('form').trigger('submit');
    await flushPromises();
    await vi.waitFor(() => {
      expect(w.find('.path-current').exists()).toBe(true);
    });
    expect(w.find('.path-current').text()).toContain('百年孤独');
    const authors = w.find('.path-author-list').text();
    expect(authors).toContain('霍乱时期的爱情');
    // 同作者段里不许出现锚点自己
    expect(authors).not.toContain('你现在这本');
  });

  it('库里没有这本书：如实说没有，不假装排了一条路径', async () => {
    stubEmptyGraph();
    const { w } = mountWith();
    await w.find('input').setValue('刚看完《尤利西斯》，接下来读什么');
    await w.find('form').trigger('submit');
    await flushPromises();
    await vi.waitFor(() => {
      expect(w.text()).toContain('没法从《尤利西斯》往下排');
    });
    expect(w.find('.path-current').exists()).toBe(false);
    expect(w.find('.path-author-list').exists()).toBe(false);
  });
});
