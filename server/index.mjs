/**
 * 网关的 HTTP 外壳（单端口：同时提供 /api 与静态站点）。
 *
 * 为什么一个进程同时管静态和 API：部署时只需要一个端口、一份进程，
 * 不用配反向代理，也不会有「前端域名和后端域名不同导致 CORS 配置漂移」
 * 这类问题。本地开发则由 Vite 把 /api 代理过来。
 *
 * 三条边界：
 * - 用户的 key 只从请求头读、只用于这一次上游调用，**不落日志、不回传**
 * - 每个 IP 有速率上限：这是防止有人拿它当免费代理刷豆瓣，不是限制正常用户
 * - 上游失败一律是**状态**不是异常：返回 200 + state，让前端能好好说话
 */

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize as normalizePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGateway } from './gateway.mjs';

const DIST = fileURLToPath(new URL('../dist', import.meta.url));
const PORT = Number(process.env.PORT ?? 8787);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

/** 每 IP 每分钟的检索次数上限：正常人手打不可能到这个数 */
const RATE_LIMIT = 40;
const RATE_WINDOW_MS = 60 * 1000;

function createRateLimiter() {
  const hits = new Map();
  return function allow(ip) {
    const now = Date.now();
    const entry = hits.get(ip);
    if (entry === undefined || now - entry.at > RATE_WINDOW_MS) {
      hits.set(ip, { at: now, n: 1 });
      return true;
    }
    if (entry.n >= RATE_LIMIT) return false;
    entry.n += 1;
    return true;
  };
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(text);
}

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'Content-Type, X-Llm-Key, X-Llm-Model',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    Vary: 'Origin',
  };
}

async function serveStatic(res, pathname) {
  // 目录穿越防护：normalize 之后必须仍在 dist 内
  const rel = normalizePath(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
  const target = join(DIST, rel);
  if (!target.startsWith(DIST)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  try {
    const buf = await readFile(target);
    res.writeHead(200, { 'Content-Type': MIME[extname(target)] ?? 'application/octet-stream' });
    res.end(buf);
  } catch {
    // hash 路由只有一个入口文件，回退到 index.html
    try {
      const html = await readFile(join(DIST, 'index.html'));
      res.writeHead(200, { 'Content-Type': MIME['.html'] });
      res.end(html);
    } catch {
      res.writeHead(404).end('not found');
    }
  }
}

export function createApp(options = {}) {
  const gateway = options.gateway ?? createGateway();
  const allow = createRateLimiter();
  const allowOrigin = options.allowOrigin ?? '*';

  return createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const origin = req.headers.origin ?? allowOrigin;
    const cors = corsHeaders(allowOrigin === '*' ? '*' : origin);

    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors).end();
      return;
    }

    if (url.pathname === '/api/health') {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (url.pathname === '/api/book/search') {
      for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
      if (req.method !== 'GET') {
        sendJson(res, 405, { items: [], meta: { state: 'error', message: '只支持 GET' } });
        return;
      }
      const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
      if (!allow(ip)) {
        sendJson(res, 429, {
          items: [],
          meta: { state: 'error', message: '搜得有点快，歇一分钟再来。' },
        });
        return;
      }

      const q = url.searchParams.get('q') ?? '';
      const gear = url.searchParams.get('gear') ?? 'free';
      // key 只在内存里过一手：不写日志、不回显、不持久化
      const apiKey = String(req.headers['x-llm-key'] ?? '');
      const model = String(req.headers['x-llm-model'] ?? '') || undefined;

      const result = await gateway({ q, gear, apiKey, model });
      sendJson(res, 200, result);
      return;
    }

    if (url.pathname.startsWith('/api/')) {
      sendJson(res, 404, { error: 'not found' });
      return;
    }

    await serveStatic(res, url.pathname);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = createApp();
  server.listen(PORT, () => {
    // 启动日志只报端口，不报任何环境变量（可能有 key）
    console.log(`bookrx gateway listening on http://127.0.0.1:${PORT}`);
  });
}
