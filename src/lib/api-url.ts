/**
 * 本站 API 地址拼装：把发布链接上的访问码（sharecode）透传给后端路径。
 *
 * 为什么需要这一层：部署平台的分享域名是「一整条 URL 记一个凭证」——
 * 只有带着当初发布时那条 URL 上的 `sharecode` 才放行，裸的 `/api/xxx` 会被
 * 拦成 403「链接不完整」。而前端的 fetch 用的是相对路径 `/api/book/search`，
 * 浏览器**不会**自动把地址栏上的查询参数带过去，于是联网找书在部署版上
 * 全线 403，本地跑却是好的——这种「本地通、线上死」最难查，所以写在这里固化。
 *
 * 这个码不是密钥：它本来就明晃晃写在用户地址栏里，分享出去也只能看同一个
 * 应用。真正的秘密——你的模型 API key——仍然只走请求头，不进 URL，也不进日志。
 *
 * 静态站（GitHub Pages）没有 sharecode，这时拼出来的地址与原来完全一样，
 * 行为不变。
 */

/** 当前地址栏上的访问码；没有就返回空串 */
export function currentShareCode(): string {
  if (typeof window === 'undefined') return '';
  const fromSearch = readParam(window.location.search);
  if (fromSearch.length > 0) return fromSearch;
  // hash 路由下也可能写成 /#/?sharecode=xxx，再从 hash 里找一次
  return readParam(window.location.hash);
}

function readParam(raw: string): string {
  if (typeof raw !== 'string' || raw.length === 0) return '';
  const q = raw.includes('?') ? raw.slice(raw.indexOf('?') + 1) : raw;
  try {
    return new URLSearchParams(q).get('sharecode')?.trim() ?? '';
  } catch {
    return '';
  }
}

/**
 * 拼一个本站 API 地址。
 *
 * @param path 以 `/` 开头的路径，例如 `/api/book/search`
 * @param params 业务查询参数（q、gear 等）；sharecode 由本函数自动补
 */
export function apiUrl(path: string, params?: Record<string, string>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) qs.set(k, v);
  const code = currentShareCode();
  if (code.length > 0 && !qs.has('sharecode')) qs.set('sharecode', code);
  const query = qs.toString();
  return query.length > 0 ? `${path}?${query}` : path;
}
