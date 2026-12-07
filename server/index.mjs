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
import { LLM_PROVIDERS } from './rank/providers.mjs';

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
    'Access-Control-Allow-Headers': 'Content-Type, X-Llm-Key, X-Llm-Model, X-Llm-Provider, X-Llm-Base-Url',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    Vary: 'Origin',
  };
}

/**
 * 限流键。
 *
 * 部署在反向代理后面时 `socket.remoteAddress` 是代理地址（回环或内网），
 * 全站用户会挤在同一个计数桶里——正常访问几十次就集体 429。所以优先取
 * 代理给的 XFF；只有当拿到的仍是内网/回环地址时，才用「地址 + UA」兜底，
 * 至少同一个出口下的不同浏览器不互相挤。
 *
 * 这里不追求「不可绕过」：限流的目的是别把上游刷爆，不是安全边界。
 * XFF 可以被伪造，绕过它的代价是拿到更多上游配额，不是拿到别人的数据。
 */
function isPrivateIp(value) {
  const ip = String(value).replace(/^::ffff:/i, '');
  if (ip === '' || ip === '::1') return true;
  return (
    /^127\./.test(ip) ||
    /^10\./.test(ip) ||
    /^192\.168\./.test(ip) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ||
    /^f[cd][0-9a-f]{2}:/i.test(ip)
  );
}

function clientKey(req) {
  const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
  const ip = forwarded.length > 0 ? forwarded : String(req.socket.remoteAddress ?? '');
  if (!isPrivateIp(ip)) return ip;
  return `${ip}|${String(req.headers['user-agent'] ?? '').slice(0, 60)}`;
}

/** SPA 回退：hash 路由只有一个入口文件 */
async function serveIndex(res, distDir) {
  try {
    const html = await readFile(join(distDir, 'index.html'));
    res.writeHead(200, { 'Content-Type': MIME['.html'] });
    res.end(html);
  } catch {
    res.writeHead(404).end('not found');
  }
}

async function serveStatic(res, pathname, distDir) {
  // decodeURIComponent 会抛：请求 `/%`、`/%E4` 这类畸形转义时是 URIError。
  // 这个异常在 async handler 里没人接，Node 把未处理的 rejection 当致命错误，
  // 直接退出进程——任何人都能用一条 curl 把服务打挂。所以先解，解不开就当
  // 「这个文件不存在」，走 SPA 回退。
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    await serveIndex(res, distDir);
    return;
  }
  // NUL 字节会被底层当字符串终止符，某些平台会截断路径，直接拒绝
  if (decoded.includes('\0')) {
    await serveIndex(res, distDir);
    return;
  }

  // 目录穿越防护：normalize 之后必须仍在 dist 内
  const rel = normalizePath(decoded).replace(/^([/\\])+/, '');
  const target = join(distDir, rel);
  if (!target.startsWith(distDir)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  try {
    const buf = await readFile(target);
    res.writeHead(200, { 'Content-Type': MIME[extname(target)] ?? 'application/octet-stream' });
    res.end(buf);
  } catch {
    await serveIndex(res, distDir);
  }
}

export function createApp(options = {}) {
  const gateway = options.gateway ?? createGateway();
  const allow = createRateLimiter();
  /**
   * 默认**不发** CORS 头：前端与接口同源，本来就不需要。
   * 默认 `*` 等于允许任何网页跨域调这个网关，把豆瓣配额借给别人用。
   * 只有显式配了 ALLOW_ORIGIN（例如前后端分域名）才开放。
   */
  const allowOrigin = options.allowOrigin ?? process.env.ALLOW_ORIGIN ?? null;
  const distDir = options.distDir ?? DIST;

  return createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const cors = allowOrigin === null ? {} : corsHeaders(allowOrigin);

    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors).end();
      return;
    }

    if (url.pathname === '/api/health') {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (url.pathname === '/api/providers') {
      // 厂商表由服务端持有，前端从这里拉。
      // 为什么不让前端也存一份：两份表迟早会走偏——后端改了端点而前端
      // 还按旧的填，用户填了 key 却调不通，而界面上完全看不出原因。
      // CORS 头必须一起给：前后端分域名时，前端要拉这张表。
      for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
      sendJson(res, 200, { providers: LLM_PROVIDERS });
      return;
    }

    if (url.pathname === '/api/book/search') {
      for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
      if (req.method !== 'GET') {
        sendJson(res, 405, { items: [], meta: { state: 'error', message: '只支持 GET' } });
        return;
      }
      if (!allow(clientKey(req))) {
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
      // 厂商与自定义地址：前端选了哪家、或者自己填了地址，都从请求头过来
      const providerId = String(req.headers['x-llm-provider'] ?? '') || undefined;
      const baseUrl = String(req.headers['x-llm-base-url'] ?? '') || undefined;

      const result = await gateway({ q, gear, apiKey, model, providerId, baseUrl });
      sendJson(res, 200, result);
      return;
    }

    if (url.pathname.startsWith('/api/')) {
      sendJson(res, 404, { error: 'not found' });
      return;
    }

    await serveStatic(res, url.pathname, distDir);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = createApp();
  // 必须绑 0.0.0.0：平台的反向代理从容器外部进来，只听 127.0.0.1 会连不上
  server.listen(PORT, '0.0.0.0', () => {
    // 启动日志只报端口，不报任何环境变量（可能有 key）
    console.log(`bookrx gateway listening on 0.0.0.0:${PORT}`);
  });
}
