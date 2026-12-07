// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { resetCandidateCacheForTests } from '@/data/candidates.js';
import { resetSubjectCacheForTests } from '@/data/subjects.js';
import { resetPathGraphForTests } from '@/data/path-graph.js';
import SearchPanel from '@/components/SearchPanel.vue';
import OuterResults from '@/components/OuterResults.vue';
import { classifyIntent } from '@/lib/book-search/intent.js';
import type { CandidateBook } from '@/data/candidates.js';
import type { CandidateHit } from '@/engine/search.js';

/**
 * S3 验收：学科路径型提问必须有自己的出口。
 * 用真实分片数据 + 真实组件 + 真实提交路径，不打公网。
 */

const SUBJECT_INDEX = JSON.parse(readFileSync('public/catalog/subjects/index.json', 'utf8'));
const SUBJECT_O = JSON.parse(readFileSync('public/catalog/subjects/O.json', 'utf8'));
const SUBJECT_TP = JSON.parse(readFileSync('public/catalog/subjects/TP.json', 'utf8'));
const CANDIDATES = JSON.parse(readFileSync('public/catalog/candidates/all.json', 'utf8'));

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

function stubFetch(urls: string[]): void {
  vi.stubGlobal('fetch', async (url: string) => {
    const u = String(url);
    urls.push(u);
    if (u.includes('openlibrary.org') || u.includes('googleapis.com')) {
      return { ok: false, json: async () => null };
    }
    let body: unknown = CANDIDATES;
    if (u.includes('path/graph.json')) body = { generated_at: 'x', model: 'x', embedding_model: 'x', edges: [] };
    else if (u.includes('subjects/index.json')) body = SUBJECT_INDEX;
    else if (u.includes('subjects/O.json')) body = SUBJECT_O;
    else if (u.includes('subjects/TP.json')) body = SUBJECT_TP;
    else if (u.endsWith('index.json')) {
      body = { all_file: 'all.json', total: CANDIDATES.length, by_domain: {}, generated_at: 'x', source_sha256: 'x' };
    }
    return { ok: true, json: async () => body };
  });
}

describe('意图分类', () => {
  it('学完高数接下来学什么 → path，命中数学', () => {
    const r = classifyIntent('我刚学完高等数学2，但是我想继续专研下去，接下来该学什么书？');
    expect(r.primary).toBe('path');
    expect(r.subjects[0]?.clc).toBe('O');
  });

  it('想学 Python → subject', () => {
    expect(classifyIntent('想学 Python').primary).toBe('subject');
  });

  it('跨品类提问 → subject + distress 次要意图', () => {
    const r = classifyIntent('想学 Python 顺便改善一下拖延');
    expect(r.primary).toBe('subject');
    expect(r.secondary).toBe('distress');
  });

  it('纯闲聊 → chitchat', () => {
    expect(classifyIntent('你好').primary).toBe('chitchat');
  });

  it('困境词 → distress', () => {
    expect(classifyIntent('最近很焦虑，睡不着').primary).toBe('distress');
  });
});

describe('学科检索（真实分片 + 真实组件）', () => {
  beforeEach(() => {
    resetCandidateCacheForTests();
    resetSubjectCacheForTests();
    resetPathGraphForTests();
  });

  it('「想学 Python」→ 页面给出计算机类书目，不打分、不打公网', async () => {
    const urls: string[] = [];
    stubFetch(urls);
    const { router, w } = mountWith();
    await w.find('input').setValue('想学 Python');
    await w.find('form').trigger('submit');
    await flushPromises();
    await vi.waitFor(() => {
      expect(w.text()).toContain('按学科找的书');
    });
    expect(w.text()).toContain('未入库');
    expect(w.text()).toContain('没有按你的处境打过分');
    expect(router.currentRoute.value.path).toBe('/');
    expect(urls.some((u) => u.includes('openlibrary.org') || u.includes('googleapis.com'))).toBe(false);
  });

  it('「学完高等数学接下来学什么」→ 识别路径意图，给出数学类书目', async () => {
    const urls: string[] = [];
    stubFetch(urls);
    const { w } = mountWith();
    await w.find('input').setValue('我刚学完高等数学2，接下来该学什么书？');
    await w.find('form').trigger('submit');
    await flushPromises();
    await vi.waitFor(() => {
      expect(w.text()).toContain('识别到你在问');
    });
    expect(w.text()).toContain('按学科找的书');
    expect(urls.some((u) => u.includes('openlibrary.org') || u.includes('googleapis.com'))).toBe(false);
  });

  it('路径图有边时：页面出三段顺序，且带「AI 推断」说明、不用「推荐」措辞', async () => {
    // subject-flow 选的是第一本标题含学科标签的书（如「高等数学引论」），
    // 测试的图必须指向那一本，否则路径按设计降级为「还没整理好」。
    // 界面按 bucket/q/votes 重排后取第一本标题含「高等数学」的书，
    // 测试图给所有这类书都连边，避免与排序细节耦合。
    const mathBooks = SUBJECT_O.filter((b: { title: string }) => b.title.includes('高等数学'));
    const fallback = SUBJECT_O[0];
    const b = SUBJECT_O.find((x: { id: string }) => x.id !== fallback.id) ?? SUBJECT_O[1];
    const edges = (mathBooks.length > 0 ? mathBooks : [fallback]).map((a: { id: string }) => ({
      from: String(a.id), to: String(b.id), kind: 'next', rationale: '同类的后续读物', confidence: 0.8, source: 'ai',
    }));
    vi.stubGlobal('fetch', async (url: string) => {
      const u = String(url);
      if (u.includes('path/graph.json')) {
        return {
          ok: true,
          json: async () => ({
            generated_at: 'x', model: 'x', embedding_model: 'x',
            edges,
          }),
        };
      }
      if (u.includes('subjects/index.json')) return { ok: true, json: async () => SUBJECT_INDEX };
      if (u.includes('subjects/O.json')) return { ok: true, json: async () => SUBJECT_O };
      if (u.includes('candidates/all.json')) return { ok: true, json: async () => CANDIDATES };
      if (u.endsWith('index.json')) {
        return { ok: true, json: async () => ({ all_file: 'all.json', total: CANDIDATES.length, by_domain: {}, generated_at: 'x', source_sha256: 'x' }) };
      }
      return { ok: false, json: async () => null };
    });
    const { w } = mountWith();
    await w.find('input').setValue('学完高等数学接下来学什么');
    await w.find('form').trigger('submit');
    await flushPromises();
    await vi.waitFor(() => {
      expect(w.text()).toContain('这本书的阅读顺序');
    });
    expect(w.text()).toContain('你现在这本');
    expect(w.text()).toContain('接下来可以读');
    expect(w.text()).toContain('AI 按分类号与书目关系推断');
    expect(w.text()).not.toContain('推荐指数');
    expect(w.text()).not.toContain('契合度');
  });

  it('同层边单独成段：同层那本不出现在「接下来可以读」的位置里', async () => {
    const mathBooks = SUBJECT_O.filter((b: { title: string }) => b.title.includes('高等数学'));
    const fallback = SUBJECT_O[0];
    const next = SUBJECT_O.find((x: { id: string }) => x.id !== fallback.id) ?? SUBJECT_O[1];
    const peer = SUBJECT_O.find((x: { id: string }) => x.id !== fallback.id && x.id !== next.id) ?? SUBJECT_O[2];
    const edges = (mathBooks.length > 0 ? mathBooks : [fallback]).flatMap((a: { id: string }) => [
      { from: String(a.id), to: String(next.id), kind: 'next', rationale: '同类的后续读物', confidence: 0.8, source: 'ai' },
      { from: String(a.id), to: String(peer.id), kind: 'same-level', rationale: '两本都是同层的入门教材', confidence: 0.8, source: 'ai' },
    ]);
    vi.stubGlobal('fetch', async (url: string) => {
      const u = String(url);
      if (u.includes('path/graph.json')) {
        return { ok: true, json: async () => ({ generated_at: 'x', model: 'x', embedding_model: 'x', edges }) };
      }
      if (u.includes('subjects/index.json')) return { ok: true, json: async () => SUBJECT_INDEX };
      if (u.includes('subjects/O.json')) return { ok: true, json: async () => SUBJECT_O };
      if (u.includes('candidates/all.json')) return { ok: true, json: async () => CANDIDATES };
      if (u.endsWith('index.json')) {
        return { ok: true, json: async () => ({ all_file: 'all.json', total: CANDIDATES.length, by_domain: {}, generated_at: 'x', source_sha256: 'x' }) };
      }
      return { ok: false, json: async () => null };
    });
    const { w } = mountWith();
    await w.find('input').setValue('学完高等数学接下来学什么');
    await w.find('form').trigger('submit');
    await flushPromises();
    await vi.waitFor(() => {
      expect(w.text()).toContain('这本书的阅读顺序');
    });
    expect(w.text()).toContain('同一层的其它选择');
    expect(w.text()).toContain('AI 按分类号与书目关系推断');
    // 同层那段独立渲染：顺序列表里不能混进同层的书
    const ordered = w.findAll('.path-steps li').map((n) => n.text());
    expect(ordered.some((t) => t.includes(peer.title))).toBe(false);
    const peers = w.findAll('.path-peer-list li').map((n) => n.text());
    expect(peers).toHaveLength(1);
    expect(peers[0]).toContain(peer.title);
  });
});

/**
 * 组件层验收：外链兜底与外围书库说明。
 *
 * 两条都是「界面上的话」这一层：
 * ① 空态里给用户的关键词必须是名词短语——整句塞进豆瓣搜索框必然 0 结果，
 *    等于把系统自己的失败转嫁给用户；
 * ② 外围书库的说明只能承诺真正做到的事（书名或作者对得上）。
 *    主题通道匹配的是豆瓣标签（「读书」「好书」这类泛词），会带出毫不相关的书，
 *    所以说明里不许出现「主题」。
 */
describe('外链兜底与外围书库说明（组件层）', () => {
  it('空态给的是名词短语，不是用户整句', async () => {
    // 什么都不 stub：默认桩让所有本地数据源都取不到，正好落到空态
    const { w } = mountWith();
    await w.find('input').setValue('我要学拓扑量子场论');
    await w.find('form').trigger('submit');
    await flushPromises();
    await vi.waitFor(() => {
      expect(w.text()).toContain('库里没找到和「拓扑量子场论」相关的书');
    });
    expect(w.text()).not.toContain('我要学拓扑量子场论');
  });

  it('外围书库说明只承诺「书名或作者对得上」，不提主题', () => {
    const book: CandidateBook = {
      id: 'x1',
      title: '示例书',
      subtitle: '副标题',
      authors: ['某作者'],
      publisher: '某出版社',
      year: 2020,
      q: 8,
      bucket: 'high',
      votes: 100,
      tags: ['读书'],
      domains: [],
      url: 'https://example.com/1',
    };
    const hit: CandidateHit = { book, field: 'tags', snippet: '读书', editions: 0 };
    const w = mount(OuterResults, { props: { hits: [hit], loading: false } });
    expect(w.text()).toContain('书名或作者对得上');
    expect(w.text()).not.toContain('作者或主题');
  });
});
