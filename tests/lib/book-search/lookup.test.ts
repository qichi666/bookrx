// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findBooksOnline, resetOnlineSearchForTests } from '@/lib/book-search/lookup.js';
import { OFFLINE_CIRCUIT_THRESHOLD } from '@/lib/book-search/lookup.js';

/**
 * 编排层用例（fetch 全部打桩，不出网）：
 * 解析分流、两源合并、缓存、熔断。Provider 适配细节另在 mapping 用例里盯。
 */

const OL_BODY = {
  docs: [
    {
      key: '/works/OL1W',
      title: '被讨厌的勇气',
      author_name: ['岸见一郎'],
      first_publish_year: 2013,
      publisher: ['机械工业出版社'],
      isbn: ['9787111542800'],
      subject: ['心理学'],
      cover_i: 1234567,
    },
    {
      key: '/works/OL2W',
      title: '幸福的勇气',
      author_name: ['岸见一郎'],
      first_publish_year: 2016,
      publisher: ['机械工业出版社'],
      isbn: ['9787111552064'],
    },
  ],
};

const GB_BODY = {
  items: [
    {
      id: 'gv1',
      volumeInfo: {
        title: '被讨厌的勇气（新版）',
        authors: ['岸见一郎', '古贺史健'],
        publisher: '机械工业出版社',
        publishedDate: '2015-01-01',
        industryIdentifiers: [{ type: 'ISBN_13', identifier: '9787111542800' }],
        description: '一本讲阿德勒心理学的书。',
        imageLinks: { thumbnail: 'http://books.google.com/books/content?id=gv1' },
        infoLink: 'https://books.google.com/books?id=gv1',
        categories: ['心理学'],
      },
    },
  ],
};

function jsonFetch(map: Record<string, unknown>, counter: { n: number }): ReturnType<typeof vi.fn> {
  return vi.fn(async (url: string | URL) => {
    counter.n += 1;
    const u = String(url);
    for (const k of Object.keys(map)) {
      if (u.includes(k)) return { ok: true, json: async () => map[k] };
    }
    return { ok: false, json: async () => null };
  });
}

describe('findBooksOnline', () => {
  beforeEach(() => {
    resetOnlineSearchForTests();
  });

  it('纯闲聊 → vague 态，不发任何请求', async () => {
    const counter = { n: 0 };
    vi.stubGlobal('fetch', jsonFetch({}, counter));
    const out = await findBooksOnline('有没有什么好书读一下');
    expect(out.state).toBe('vague');
    expect(out.message).toBeTruthy();
    expect(counter.n).toBe(0);
  });

  it('两源合并：同 ISBN 跨源去重，封面地址与来源链接如实映射', async () => {
    const counter = { n: 0 };
    vi.stubGlobal('fetch', jsonFetch({ 'openlibrary.org': OL_BODY, 'googleapis.com': GB_BODY }, counter));
    const out = await findBooksOnline('被讨厌的勇气');
    expect(out.state).toBe('books');
    expect(out.books.map((b) => b.book_id)).toContain('/works/OL1W');
    expect(out.books).toHaveLength(2); // gv1 与 OL1W 同 ISBN，被合并
    const ol1 = out.books.find((b) => b.book_id === '/works/OL1W')!;
    expect(ol1.cover_url).toBe('https://covers.openlibrary.org/b/id/1234567-M.jpg');
    expect(ol1.source_url).toBe('https://openlibrary.org/works/OL1W');
    expect(ol1.isbn13).toBe('9787111542800');
  });

  it('同一句 15 分钟内只打一次公网（缓存命中不再计数）', async () => {
    const counter = { n: 0 };
    vi.stubGlobal('fetch', jsonFetch({ 'openlibrary.org': OL_BODY, 'googleapis.com': GB_BODY }, counter));
    await findBooksOnline('被讨厌的勇气');
    const firstRound = counter.n;
    expect(firstRound).toBeGreaterThan(0);
    const second = await findBooksOnline('被讨厌的勇气');
    expect(counter.n).toBe(firstRound);
    expect(second.state).toBe('books');
  });

  it('ISBN 输入 → 两个源的请求 URL 里都带上 isbn 条件', async () => {
    const urls: string[] = [];
    const stub = vi.fn(async (url: string | URL) => {
      urls.push(String(url));
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', stub);
    await findBooksOnline('9787111542800');
    expect(urls.some((u) => u.includes('openlibrary.org') && u.includes('isbn=9787111542800'))).toBe(true);
    expect(urls.some((u) => u.includes('googleapis.com') && u.includes('isbn%3A9787111542800'))).toBe(true);
  });

  it('两源都失败 → error 态（中文提示），不抛异常', async () => {
    const counter = { n: 0 };
    vi.stubGlobal('fetch', jsonFetch({}, counter));
    const out = await findBooksOnline('关于焦虑的书');
    expect(out.state).toBe('error');
    expect(out.books).toHaveLength(0);
    expect(out.message).toBeTruthy();
  });

  it('失败文案只带抽出来的关键词，不把用户的整句原样塞进搜索建议', async () => {
    const counter = { n: 0 };
    vi.stubGlobal('fetch', jsonFetch({}, counter));
    const sentence = '我刚学完高等数学2，但是我想继续专研下去，接下来该学什么书？';
    const out = await findBooksOnline(sentence);
    expect(out.state).toBe('error');
    expect(out.message).toContain('高等数学2');
    expect(out.message).not.toContain('接下来该学什么书');
    expect(out.message?.length).toBeLessThan(sentence.length + 60);
  });

  it(`连续 ${OFFLINE_CIRCUIT_THRESHOLD} 轮全失败 → 熔断 off，之后不再打公网`, async () => {
    const counter = { n: 0 };
    vi.stubGlobal('fetch', jsonFetch({}, counter));
    for (let i = 0; i < OFFLINE_CIRCUIT_THRESHOLD; i += 1) {
      const out = await findBooksOnline('关于焦虑的书');
      expect(out.state).toBe('error');
    }
    const before = counter.n;
    const out = await findBooksOnline('关于焦虑的书');
    expect(out.state).toBe('off');
    expect(counter.n).toBe(before); // 熔断后零请求
  });

  it('两源都成功但一条不剩 → empty 态', async () => {
    const counter = { n: 0 };
    vi.stubGlobal('fetch', jsonFetch({ 'openlibrary.org': { docs: [] }, 'googleapis.com': {} }, counter));
    const out = await findBooksOnline('关于焦虑的书');
    expect(out.state).toBe('empty');
    expect(out.books).toHaveLength(0);
  });
});
