// @vitest-environment happy-dom
import { readFileSync, readdirSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { resetCandidateCacheForTests } from '@/data/candidates.js';
import { resetSubjectCacheForTests } from '@/data/subjects.js';
import { resetPathGraphForTests } from '@/data/path-graph.js';
import SearchPanel from '@/components/SearchPanel.vue';

/**
 * 用户实测截图的组件级回归（2026-12-07 立）。
 *
 * 用户在别的电脑上打开线上版，输入 5 句真话，页面给的是：
 *   ① 「我要学代码…」→ 网上检索没成功 + 库里没找到 + 外链
 *   ② 「我要学美术…」→ 同上，外链还把整句「我要学美术」塞给豆瓣
 *   ③④ 「我刚学完…英语单词…」→ 8 本《金刚经·心经》《维摩诘经》《苏轼十讲》…
 *   ⑤ 「我想学习代码…」→ 1 本《胖东来，你要怎么学》
 *
 * 这个文件把这 5 句**在真实组件上跑一遍**，断言页面上出现的是正确的东西：
 * 该学科的书出来了、误报一本书都没有、不再打公网、不再是空白。
 * 比截图严格——截图靠眼睛，这个靠机器判定。
 */

const CANDIDATES = JSON.parse(readFileSync('public/catalog/candidates/all.json', 'utf8'));
const SUBJECT_INDEX = JSON.parse(readFileSync('public/catalog/subjects/index.json', 'utf8'));
const SHARDS: Record<string, unknown> = {};
for (const f of readdirSync('public/catalog/subjects')) {
  if (!f.endsWith('.json') || f === 'index.json') continue;
  SHARDS[`subjects/${f}`] = JSON.parse(readFileSync(`public/catalog/subjects/${f}`, 'utf8'));
}

/** 用户实测里出现过的误报书，一个都不许再出现 */
const FORBIDDEN = [
  '金刚经', '维摩诘经', '天朝的崩溃', '小镇喧嚣', '中国国家治理', '苏轼十讲',
  '西方哲学史', '庄子今注', '胖东来', '为什么学生不喜欢上学',
];

const urls: string[] = [];

function stubFetch(): void {
  vi.stubGlobal('fetch', async (url: string) => {
    const u = String(url);
    urls.push(u);
    if (u.includes('openlibrary.org') || u.includes('googleapis.com')) {
      return { ok: false, json: async () => null };
    }
    if (u.includes('path/graph.json')) {
      return { ok: true, json: async () => ({ generated_at: 'x', model: 'x', embedding_model: 'x', edges: [] }) };
    }
    if (u.includes('subjects/index.json')) return { ok: true, json: async () => SUBJECT_INDEX };
    if (u.includes('candidates/all.json')) return { ok: true, json: async () => CANDIDATES };
    for (const [k, v] of Object.entries(SHARDS)) {
      if (u.includes(k)) return { ok: true, json: async () => v };
    }
    if (u.endsWith('index.json')) {
      return {
        ok: true,
        json: async () => ({ all_file: 'all.json', total: CANDIDATES.length, by_domain: {}, generated_at: 'x', source_sha256: 'x' }),
      };
    }
    return { ok: false, json: async () => null };
  });
}

function mountPanel() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div>home</div>' } },
      { path: '/result', component: { template: '<div>result</div>' } },
    ],
  });
  return { router, w: mount(SearchPanel, { global: { plugins: [router] } }) };
}

beforeEach(() => {
  urls.length = 0;
  resetCandidateCacheForTests();
  resetSubjectCacheForTests();
  resetPathGraphForTests();
  stubFetch();
});

/** 提交一句查询，等结果落定 */
async function ask(query: string): Promise<string> {
  const { w } = mountPanel();
  await w.find('input').setValue(query);
  await w.find('form').trigger('submit');
  await flushPromises();
  await vi.waitFor(() => {
    expect(w.text()).toMatch(/按学科找的书|外围书库里还有|库里没找到/);
  });
  await flushPromises();
  return w.text();
}

/**
 * 变异测试留下的教训：只看「有没有出现正确的书」不够。
 *
 * 把 pool-search 的「学科意图不进外围池」这条撤掉后，页面照样显示正确的
 * 编程书——因为外围池里本来就没有编程书，用户看不出差别；只有「外围书库里
 * 还有 N 本」那一段多出来才是破绽。所以学科意图必须额外断言：
 * **页面上不许出现外围书库那一段**。
 */
async function askSubject(query: string): Promise<string> {
  const text = await ask(query);
  expect(text, '学科意图下不该再出现外围书库那一段').not.toContain('外围书库里还有');
  return text;
}

describe('用户实测截图的 5 句，组件级回归', () => {
  it('① 「我要学代码…」→ 出编程书，不空白、不打公网', async () => {
    const text = await askSubject('我要学代码。但是不知道看什么。给我推荐一本');
    expect(text).toContain('按学科找的书');
    expect(text).toContain('类目：计算机科学');
    expect(text).toMatch(/Python编程|编程珠玑/);
    expect(text).not.toContain('库里没找到');
    expect(urls.some((u) => u.includes('openlibrary.org') || u.includes('googleapis.com'))).toBe(false);
  });

  it('② 「我要学美术…」→ 出美术书，外链词是「美术」不是整句', async () => {
    const text = await askSubject('我要学美术，请给我推荐一本');
    expect(text).toContain('按学科找的书');
    expect(text).toContain('类目：艺术');
    expect(text).not.toContain('我要学美术');
    expect(urls.some((u) => u.includes('openlibrary.org') || u.includes('googleapis.com'))).toBe(false);
  });

  it('③ 「我想学习代码…」→ 出编程书，不出《胖东来，你要怎么学》', async () => {
    const text = await askSubject('我想学习代码，但是不知道怎么学，给我推荐一下');
    expect(text).toContain('按学科找的书');
    expect(text).toMatch(/Python编程|编程珠玑/);
    expect(text).not.toContain('胖东来');
  });

  it('④ 「我刚学完…英语单词…」→ 出英语书，那 8 本误报一本都不许出现', async () => {
    const text = await askSubject('我刚学完漫画书记3000英语单词，请给我推荐下一本书');
    expect(text).toContain('按学科找的书');
    expect(text).toContain('类目：语言');
    for (const bad of FORBIDDEN) {
      expect(text.includes(bad), `页面上不该再出现《${bad}》`).toBe(false);
    }
  });

  it('⑤ 「刚看完《活着》，接下来读什么」→ 给锚点书，不给一串同名词书', async () => {
    const text = await ask('刚看完《活着》，接下来读什么');
    expect(text).toContain('活着');
    expect(text).not.toContain('活着多好呀');
    expect(text).not.toContain('活着意味着什么');
  });
});
