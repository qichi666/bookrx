/**
 * HTTP 外壳的测试。
 *
 * 这一层之前一条用例都没有，而两处只在真实部署下才暴露的问题恰好都在这里：
 *  · `/%` 这种畸形转义会让 decodeURIComponent 抛错，async handler 里没人接，
 *    Node 把未处理的 rejection 当致命错误直接退出进程——一条 curl 就能停服。
 *  · 反向代理后面 socket.remoteAddress 是代理地址，全站挤在一个限流桶里。
 *
 * 用真实 http server + 临时 dist 目录，不打桩：这层要验的就是"真实请求进来会怎样"。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request, type Server } from 'node:http';
import { createApp } from '../../server/index.mjs';

/**
 * 用 node:http 直接发请求，不走全局 fetch。
 * tests/setup.ts 在每个用例前装了一个返回 404 的 fetch 桩（为了让组件测试不联网），
 * 那东西会把真实请求也吃掉——这一层验的恰恰是"真实请求进来会怎样"。
 */
interface Reply {
  status: number;
  body: string;
  headers: Record<string, string | string[] | undefined>;
}

function get(url: string, headers: Record<string, string> = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(url, { headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () =>
        resolve({
          status: res.statusCode ?? 0,
          body: Buffer.concat(chunks).toString('utf8'),
          headers: res.headers,
        }),
      );
    });
    req.on('error', reject);
    req.end();
  });
}

const INDEX_HTML = '<!doctype html><title>bookrx</title><div id="app"></div>';

async function makeDist(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'bookrx-dist-'));
  await mkdir(join(dir, 'catalog'), { recursive: true });
  await writeFile(join(dir, 'index.html'), INDEX_HTML, 'utf8');
  await writeFile(join(dir, 'catalog', 'all.json'), '[{"id":"1"}]', 'utf8');
  return dir;
}

interface Harness {
  server: Server;
  base: string;
  dist: string;
  close: () => Promise<void>;
}

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

async function start(gatewayResult: unknown = { items: [], meta: { state: 'empty' } }): Promise<Harness> {
  const dist = await makeDist();
  const gateway = vi.fn(async () => gatewayResult);
  const server = createApp({ gateway, distDir: dist });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr !== null ? addr.port : 0;
  const close = async (): Promise<void> => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dist, { recursive: true, force: true });
  };
  cleanups.push(close);
  return { server, base: `http://127.0.0.1:${port}`, dist, close };
}

describe('HTTP 外壳：静态文件', () => {
  it('正常文件按扩展名给 Content-Type', async () => {
    const h = await start();
    const res = await get(`${h.base}/catalog/all.json`);
    expect(res.status).toBe(200);
    expect(String(res.headers['content-type'])).toContain('application/json');
    expect(res.body).toBe('[{"id":"1"}]');
  });

  it('未知路径回退到 index.html（hash 路由只有一个入口）', async () => {
    const h = await start();
    const res = await get(`${h.base}/some/deep/route`);
    expect(res.status).toBe(200);
    expect(res.body).toContain('id="app"');
  });

  it('畸形转义（/%）不能让进程崩，按找不到文件处理', async () => {
    const h = await start();
    const res = await get(`${h.base}/%`);
    expect(res.status).toBe(200);
    expect(res.body).toContain('id="app"');
    // 服务还活着：崩掉的进程不会有下一个响应
    const again = await get(`${h.base}/catalog/all.json`);
    expect(again.status).toBe(200);
  });

  it('目录穿越读不到 dist 之外的文件', async () => {
    const h = await start();
    for (const path of ['/../package.json', '/%2e%2e/%2e%2e/etc/passwd', '/..%2f..%2fpackage.json']) {
      const res = await get(`${h.base}${path}`);
      expect(res.body, `路径 ${path} 泄露了仓库文件`).not.toContain('reading-app');
      expect(res.body).not.toContain('root:');
    }
  });
});

describe('HTTP 外壳：接口边界', () => {
  it('/api/health 直接返回 ok，不打网关', async () => {
    const h = await start();
    const res = await get(`${h.base}/api/health`);
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ ok: true });
  });

  it('未知的 /api 路径返回 404 JSON，不落到 SPA 回退', async () => {
    const h = await start();
    const res = await get(`${h.base}/api/nope`);
    expect(res.status).toBe(404);
    expect(JSON.parse(res.body)).toHaveProperty('error');
  });

  it('默认不发 CORS 头：同源不需要，也不把配额借给别的站点', async () => {
    const h = await start();
    const res = await get(`${h.base}/api/book/search?q=test`, { origin: 'https://evil.example' });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('显式配了 allowOrigin 才发 CORS 头', async () => {
    const dist = await makeDist();
    const server = createApp({ gateway: async () => ({ items: [], meta: { state: 'empty' } }), distDir: dist, allowOrigin: 'https://bookrx.example' });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr !== null ? addr.port : 0;
    cleanups.push(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(dist, { recursive: true, force: true });
    });
    const res = await get(`http://127.0.0.1:${port}/api/book/search?q=test`);
    expect(res.headers['access-control-allow-origin']).toBe('https://bookrx.example');
  });

  it('同一来源超过每分钟上限后返回 429，并给出人话', async () => {
    const h = await start();
    let last = 0;
    for (let i = 0; i < 41; i += 1) {
      const res = await get(`${h.base}/api/book/search?q=x`);
      last = res.status;
    }
    expect(last).toBe(429);
    const body = JSON.parse((await get(`${h.base}/api/book/search?q=x`)).body) as {
      meta?: { message?: string };
    };
    expect(body.meta?.message ?? '').toContain('歇一分钟');
  });

  it('代理后面拿不到真实 IP 时，不同 UA 不互相挤兑', async () => {
    const h = await start();
    // 本机请求的 remoteAddress 是回环地址，正是"代理后"的那种情况
    for (let i = 0; i < 30; i += 1) {
      await get(`${h.base}/api/book/search?q=a`, { 'user-agent': 'browser-one' });
    }
    const other = await get(`${h.base}/api/book/search?q=a`, { 'user-agent': 'browser-two' });
    expect(other.status).toBe(200);
  });
});
