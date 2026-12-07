/**
 * 豆瓣的客户端质询（sec）：抓列表页时偶尔被挡回来一张「点我继续浏览」的质询页，
 * 而不是标签列表。
 *
 * 质询链是这样的（浏览器走一遍，我们走的是同一条路）：
 *   1. GET 标签页 → 302 到 sec.douban.com/c?r=<原地址>
 *   2. sec.douban.com 返回一张表单：tok / cha / sol / red，附带一段脚本
 *      —— 找一个 nonce 使 sha512(cha + nonce) 的前 4 位十六进制是 0000
 *   3. POST 当前站点的 /c（表单 action 是相对路径 /c），带上 nonce
 *      → 302 回原地址，并种下 dbsawcv1 这颗会话 cookie
 *   4. 带 cookie 再 GET 原地址 → 才是真正的标签列表
 *
 * 这里做的就是第 2 步那点算术：不带账号、不带凭证，只把这段公开的算式跑一遍。
 * 为什么必须做：不做这一步，质询页会被 parseTagPage 解析成 0 条，
 * 汇总里记成「empty」——看起来像豆瓣上没这个标签，那是假的，
 * 真实情况是这一页被挡住了。**空标签与被挡必须分得开**。
 */
import { createHash } from 'node:crypto';

const POW_DIFFICULTY = 4;
const POW_TARGET = '0'.repeat(POW_DIFFICULTY);
const MAX_HOPS = 8;

/** 会话 cookie（跨请求复用：解过一次之后同一会话不再被挡） */
const cookies = new Map();

export function cookieHeader() {
  return [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

/** 把响应里的 Set-Cookie 收进会话 */
export function absorbCookies(res) {
  const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  for (const raw of list) {
    const pair = raw.split(';')[0] ?? '';
    const at = pair.indexOf('=');
    if (at <= 0) continue;
    cookies.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
  }
}

/** 是不是质询页 */
export function isChallenge(html) {
  return typeof html === 'string' && html.includes('id="sec"');
}

/** 从质询页里抠出表单字段 */
export function parseChallenge(html) {
  const pick = (name) => {
    const m = new RegExp(`name="${name}"\\s+value="([^"]*)"`).exec(html);
    return m === null ? null : m[1];
  };
  const tok = pick('tok');
  const cha = pick('cha');
  if (tok === null || cha === null) return null;
  return { tok, cha, red: pick('red') ?? '' };
}

/** 算 nonce：sha512(cha + nonce) 前 4 位十六进制是 0000 */
export function solvePow(cha) {
  for (let nonce = 1; ; nonce += 1) {
    const hash = createHash('sha512').update(cha + nonce).digest('hex');
    if (hash.startsWith(POW_TARGET)) return nonce;
  }
}

/**
 * 取一个页面，自动跟随跳转并解开质询。
 *
 * 返回最终的 HTML；被挡到解不开时抛错（调用方据此记成"被挡"，不是"空"）。
 */
export async function getThroughChallenge(url, { ua, acceptLanguage, timeoutMs, onNote }) {
  const note = typeof onNote === 'function' ? onNote : () => {};
  // cookie 每次请求现取：解完质询才种下的会话 cookie，必须立刻带上
  const headers = () => {
    const h = { 'user-agent': ua, 'accept-language': acceptLanguage };
    const jar = cookieHeader();
    if (jar.length > 0) h.cookie = jar;
    return h;
  };
  let current = url;
  for (let hop = 0; hop < MAX_HOPS; hop += 1) {
    const res = await fetch(current, { headers: headers(), redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    absorbCookies(res);
    const loc = res.headers.get('location');
    if (loc !== null && res.status >= 300 && res.status < 400) {
      current = new URL(loc, current).toString();
      await new Promise((r) => setTimeout(r, 600));
      continue;
    }
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
    const html = await res.text();
    if (!isChallenge(html)) return html;

    const c = parseChallenge(html);
    if (c === null) throw new Error('质询页结构认不出来');
    const nonce = solvePow(c.cha);
    const origin = new URL(current).origin;
    const body = new URLSearchParams({
      tok: c.tok,
      cha: c.cha,
      sol: String(nonce),
      red: c.red || current,
    });
    const post = await fetch(`${origin}/c`, {
      method: 'POST',
      headers: {
        ...headers(),
        'content-type': 'application/x-www-form-urlencoded',
        referer: current,
      },
      body: body.toString(),
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    absorbCookies(post);
    note(`已解一次质询（${origin}/c，nonce=${nonce}）`);
    const ploc = post.headers.get('location');
    current = ploc !== null ? new URL(ploc, origin).toString() : url;
    await new Promise((r) => setTimeout(r, 600));
  }
  throw new Error('质询链过长，仍未取到页面');
}
