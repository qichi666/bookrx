/**
 * Service Worker 的缓存边界。
 *
 * sw.js 在 `public/` 下，不在 `src/` 里，类型检查和常规用例都碰不到它，
 * 但它的分支决定用户看到的是新结果还是旧结果。这里把脚本真的跑起来，
 * 用 mock 的 caches 观察它对不同请求做了什么。
 *
 * 重点只有一条：**接口请求不能被 SW 接管**。
 * `/api/book/search` 是同源 GET，会落进「缓存优先」那条分支。后果是
 * 搜过的词永远先返回旧结果；更糟的是精准档的 key 在请求头里，而缓存
 * 只按 URL 匹配（还 ignoreVary），免费档和精准档会命中同一份缓存。
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

type Handler = (event: unknown) => void;

interface Loaded {
  handlers: Record<string, Handler[]>;
  /** 被 respondWith 接管过的请求 URL */
  intercepted: string[];
  /** 写进缓存的文件 URL */
  cached: string[];
}

const ORIGIN = 'https://bookrx.example';

function loadSw(): Loaded {
  const handlers: Record<string, Handler[]> = {};
  const intercepted: string[] = [];
  const cached: string[] = [];

  const cache = {
    add: async (req: { url: string }) => {
      cached.push(String(req.url));
    },
    addAll: async () => {},
    put: async (req: { url: string }) => {
      cached.push(String(req.url));
    },
    match: async () => undefined,
  };

  const self = {
    addEventListener: (type: string, fn: Handler) => {
      (handlers[type] ??= []).push(fn);
    },
    location: { href: `${ORIGIN}/`, origin: ORIGIN },
    skipWaiting: () => {},
    clients: { claim: () => {} },
  };

  const caches = {
    open: async () => cache,
    match: async () => undefined,
    keys: async () => [],
    delete: async () => true,
  };

  vm.runInNewContext(readFileSync('public/sw.js', 'utf8'), {
    self,
    caches,
    URL,
    Request,
    Response,
    console,
    // SW 里会 fetch 网络：这里给一个总是 200 的假响应，避免测试里出现
    // 「未处理的 rejection」——那会被 vitest 记成 error，让真问题淹掉
    fetch: async () => new Response('ok', { status: 200 }),
  });

  return { handlers, intercepted, cached };
}

function fire(loaded: Loaded, request: Record<string, unknown>): void {
  const event = {
    request,
    respondWith: () => {
      loaded.intercepted.push(String(request.url));
    },
    waitUntil: () => {},
  };
  for (const fn of loaded.handlers.fetch ?? []) fn(event);
}

function req(path: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { method: 'GET', url: `${ORIGIN}${path}`, mode: 'cors', ...extra };
}

describe('Service Worker：缓存边界', () => {
  it('接口请求不接管，交给浏览器直接走网络', () => {
    const sw = loadSw();
    fire(sw, req('/api/book/search?q=%E4%B8%89%E4%BD%93&gear=precise'));
    expect(sw.intercepted).toEqual([]);
  });

  it('接口的任意子路径都不接管', () => {
    const sw = loadSw();
    fire(sw, req('/api/health'));
    fire(sw, req('/api/whatever/deep'));
    expect(sw.intercepted).toEqual([]);
  });

  it('书目数据要接管（网络优先），否则断网没有离线可用', () => {
    const sw = loadSw();
    fire(sw, req('/catalog/all.json'));
    expect(sw.intercepted).toHaveLength(1);
  });

  it('静态资源要接管（缓存优先）', () => {
    const sw = loadSw();
    fire(sw, req('/assets/index-abc123.js'));
    expect(sw.intercepted).toHaveLength(1);
  });

  it('导航请求要接管，否则断网白屏', () => {
    const sw = loadSw();
    fire(sw, req('/', { mode: 'navigate' }));
    expect(sw.intercepted).toHaveLength(1);
  });

  it('非 GET 与跨域请求一律不碰', () => {
    const sw = loadSw();
    fire(sw, req('/catalog/all.json', { method: 'POST' }));
    fire(sw, { method: 'GET', url: 'https://other.example/x.js', mode: 'cors' });
    expect(sw.intercepted).toEqual([]);
  });

  it('缓存版本号变了：老用户升级时才会清掉旧缓存', () => {
    // 改动缓存策略（例如开始排除 /api）必须同时升版本，否则旧的脏缓存还在
    const src = readFileSync('public/sw.js', 'utf8');
    const m = /const CACHE = 'bookrx-v(\d+)'/.exec(src);
    expect(m, 'sw.js 里找不到缓存版本号').not.toBeNull();
    expect(Number(m![1])).toBeGreaterThanOrEqual(5);
  });
});
