// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findBooksOnline, OFFLINE_CIRCUIT_THRESHOLD, resetOnlineSearchForTests } from '@/lib/book-search/lookup.js';

/**
 * 编排层用例（fetch 全部打桩，不出网）。
 *
 * 数据源已从「Open Library + Google Books 直连」换成本站网关，
 * 所以断言从「两个源的 URL」变成「请求头与状态映射」：
 * 免费档不许带 key、精准档必须带、网关的 off/error 要如实透给界面。
 */

interface StubOptions {
  items?: unknown[];
  state?: string;
  message?: string;
  rerank?: string | null;
  status?: number;
}

function gatewayFetch(options: StubOptions = {}): ReturnType<typeof vi.fn> {
  return vi.fn(async () => ({
    ok: (options.status ?? 200) < 400,
    status: options.status ?? 200,
    json: async () => ({
      items: options.items ?? [],
      meta: {
        state: options.state ?? ((options.items ?? []).length > 0 ? 'books' : 'empty'),
        message: options.message,
        rerank: options.rerank ?? null,
      },
    }),
  }));
}

const ITEM = {
  sourceId: '3066477',
  title: '三体Ⅱ : 黑暗森林',
  authors: ['刘慈欣'],
  publisher: '重庆出版社',
  year: 2008,
  rating: 9.3,
  ratingCount: 320089,
  url: 'https://book.douban.com/subject/3066477/',
  why: ['书名开头就是它'],
  score: 120,
};

beforeEach(() => {
  resetOnlineSearchForTests();
  vi.unstubAllGlobals();
});

describe('在线找书：状态出口', () => {
  it('空输入 → vague 态，不发任何请求', async () => {
    const f = gatewayFetch({ items: [ITEM] });
    vi.stubGlobal('fetch', f);
    const out = await findBooksOnline('   ');
    expect(out.state).toBe('vague');
    expect(f).not.toHaveBeenCalled();
  });

  it('网关返回书目 → books 态，字段如实映射', async () => {
    vi.stubGlobal('fetch', gatewayFetch({ items: [ITEM] }));
    const out = await findBooksOnline('三体');
    expect(out.state).toBe('books');
    expect(out.books[0]?.title).toContain('三体');
    expect(out.books[0]?.source).toBe('douban');
    expect(out.books[0]?.source_url).toContain('douban.com/subject');
    expect(out.books[0]?.why).toEqual(['书名开头就是它']);
  });

  it('网关说 empty → empty 态，不报错', async () => {
    vi.stubGlobal('fetch', gatewayFetch({ items: [], state: 'empty' }));
    const out = await findBooksOnline('asdfghjkl');
    expect(out.state).toBe('empty');
  });

  it('网关说 off（服务端熔断）→ off 态，原样透传说明', async () => {
    vi.stubGlobal('fetch', gatewayFetch({ items: [], state: 'off', message: '先停一会儿再试' }));
    const out = await findBooksOnline('三体');
    expect(out.state).toBe('off');
    expect(out.message).toContain('先停一会儿');
  });

  it('网络异常 → error 态，不往组件外抛', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('ECONNREFUSED');
      }),
    );
    const out = await findBooksOnline('三体');
    expect(out.state).toBe('error');
    expect(out.message).toBeTruthy();
  });

  it('HTTP 500 → error 态，文案带状态码', async () => {
    vi.stubGlobal('fetch', gatewayFetch({ status: 500 }));
    const out = await findBooksOnline('三体');
    expect(out.state).toBe('error');
    expect(out.message).toContain('500');
  });
});

describe('在线找书：缓存与熔断', () => {
  it('同一句 15 分钟内只打一次网关', async () => {
    const f = gatewayFetch({ items: [ITEM] });
    vi.stubGlobal('fetch', f);
    await findBooksOnline('三体');
    await findBooksOnline('三体');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it(`连续 ${OFFLINE_CIRCUIT_THRESHOLD} 轮失败 → off，之后不再打网关`, async () => {
    const f = vi.fn(async () => {
      throw new Error('down');
    });
    vi.stubGlobal('fetch', f);
    for (let i = 0; i < OFFLINE_CIRCUIT_THRESHOLD; i += 1) {
      expect((await findBooksOnline(`第${i}句`)).state).toBe('error');
    }
    expect((await findBooksOnline('再试一次')).state).toBe('off');
    expect(f).toHaveBeenCalledTimes(OFFLINE_CIRCUIT_THRESHOLD);
  });
});

describe('在线找书：档位', () => {
  it('免费档不带 key（减少泄露面）', async () => {
    const f = gatewayFetch({ items: [ITEM] });
    vi.stubGlobal('fetch', f);
    await findBooksOnline('三体', { gear: 'free', apiKey: 'secret-key' });
    const headers = (f.mock.calls[0]?.[1] as { headers?: Record<string, string> } | undefined)?.headers ?? {};
    expect(headers['X-Llm-Key']).toBeUndefined();
  });

  it('精准档把 key 放在请求头，不放进 URL', async () => {
    const f = gatewayFetch({ items: [ITEM], rerank: '模型重排（fake）' });
    vi.stubGlobal('fetch', f);
    const out = await findBooksOnline('三体', { gear: 'precise', apiKey: 'secret-key' });
    const call = f.mock.calls[0] as [string, { headers?: Record<string, string> }] | undefined;
    expect(call?.[1]?.headers?.['X-Llm-Key']).toBe('secret-key');
    expect(String(call?.[0])).not.toContain('secret-key');
    expect(out.rerank).toContain('模型重排');
  });

  it('切档位会重新请求：缓存键里带 gear', async () => {
    const f = gatewayFetch({ items: [ITEM] });
    vi.stubGlobal('fetch', f);
    await findBooksOnline('三体', { gear: 'free' });
    await findBooksOnline('三体', { gear: 'precise', apiKey: 'k' });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('换厂商会重新请求：缓存键里带厂商与模型，否则换了 key 结果纹丝不动', async () => {
    const f = gatewayFetch({ items: [ITEM] });
    vi.stubGlobal('fetch', f);
    await findBooksOnline('三体', { gear: 'precise', apiKey: 'k', providerId: 'zhipu' });
    await findBooksOnline('三体', { gear: 'precise', apiKey: 'k', providerId: 'deepseek' });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('厂商与模型名都透传到请求头，且不进 URL', async () => {
    const f = gatewayFetch({ items: [ITEM] });
    vi.stubGlobal('fetch', f);
    await findBooksOnline('三体', {
      gear: 'precise',
      apiKey: 'k',
      providerId: 'deepseek',
      baseUrl: 'https://my.example.com/v1',
      model: 'my-model',
    });
    const call = f.mock.calls[0] as [string, { headers?: Record<string, string> }] | undefined;
    expect(call?.[1]?.headers?.['X-Llm-Provider']).toBe('deepseek');
    expect(call?.[1]?.headers?.['X-Llm-Base-Url']).toBe('https://my.example.com/v1');
    expect(call?.[1]?.headers?.['X-Llm-Model']).toBe('my-model');
    expect(String(call?.[0])).not.toContain('my.example.com');
  });

  it('免费档不带厂商与地址：那两个字段只在精准档有意义', async () => {
    const f = gatewayFetch({ items: [ITEM] });
    vi.stubGlobal('fetch', f);
    await findBooksOnline('三体', { gear: 'free', providerId: 'zhipu', baseUrl: 'https://x.example.com/v1' });
    const headers = (f.mock.calls[0]?.[1] as { headers?: Record<string, string> } | undefined)?.headers ?? {};
    expect(headers['X-Llm-Provider']).toBeUndefined();
    expect(headers['X-Llm-Base-Url']).toBeUndefined();
  });

  it('发布链接带访问码时，请求会带上它：平台按整条 URL 放行，不带就 403', async () => {
    window.history.replaceState({}, '', '/?sharecode=SHARE123');
    const f = gatewayFetch({ items: [ITEM] });
    vi.stubGlobal('fetch', f);
    await findBooksOnline('三体', { gear: 'free' });
    expect(String(f.mock.calls[0]?.[0])).toContain('sharecode=SHARE123');
    window.history.replaceState({}, '', '/');
  });
});
