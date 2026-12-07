/**
 * 离线注册（P0-14 的接线）。
 *
 * 为什么只在生产构建里注册：开发模式下 Vite 的模块请求是不带哈希的，
 * Service Worker 一旦开始缓存，改代码不生效的症状会像"构建坏了"，
 * 而真正的原因是缓存。这个坑值得用一行 `if` 换掉。
 *
 * 注册失败（隐私模式、老浏览器、站点被禁存储）**不提示**：
 * 它属于"少一个能力"，不是"多一个错误"——弹一条"离线不可用"只会让人担心别的。
 *
 * 2026-12-06 补首屏清单上报（修 P1「首次访问后断网白屏」）：
 * SW 在 install 时只知道 `index.html`，而 Vite 的 JS/CSS 名字带哈希，SW 猜不到；
 * 第一次访问时这些请求又发生在页面被 SW 接管之前，不会走 `fetch` 分支进缓存。
 * 于是"访问一次 → 断网 → 刷新"得到的是一个有 HTML、没有脚本的空白页。
 *
 * 这里做的是**把已经加载过的文件报给 SW**：`performance.getEntriesByType('resource')`
 * 是浏览器自己的记账，比在 SW 里正则解析 HTML 稳，也不用假设 base 路径。
 * 报的是同源 `.js/.css/.woff2`——这些正是断网白屏缺的那部分。
 */

/** 只报"首屏必须的静态资源"：脚本、样式、字体。书目 JSON 由各自页面用到时再进缓存。 */
const SHELL_RE = /\.(?:js|css|woff2?)$/i;
const BASE = import.meta.env.BASE_URL || '/';

/**
 * 真的断网了吗？
 *
 * `navigator.onLine` 只反映**系统网卡**状态：本地静态服务器被停掉、或站点挂在一台
 * 已经挂了的机器上时，它照样是 `true`。路由的懒加载 chunk 拉不到，需要区分
 * "断网（去看离线占位页）"和"发版换了哈希名（刷新一次就好）"。
 * 所以直接探一下同源小文件，探得通就是在网。
 */
export async function isOffline(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  try {
    await fetch(`${BASE}favicon.svg`, { method: 'HEAD', cache: 'no-store' });
    return false;
  } catch {
    return true;
  }
}

export function reportShell(reg: ServiceWorkerRegistration): void {
  const worker = reg.active ?? reg.waiting ?? reg.installing;
  if (worker === null) return;
  if (typeof performance === 'undefined') return;

  const origin = window.location.origin;
  const urls = performance
    .getEntriesByType('resource')
    .map((e) => e.name)
    .filter((n) => n.startsWith(`${origin}/`) && SHELL_RE.test(new URL(n).pathname));

  if (urls.length === 0) return;
  // 去重：同一条资源可能被记两次（如 CSS 里的 @import）
  worker.postMessage({ type: 'precache', urls: [...new Set(urls)] });
}

export function registerOffline(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  if (!import.meta.env.PROD) return;

  const base = import.meta.env.BASE_URL || '/';
  const url = `${base.replace(/\/$/, '')}/sw.js`;

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(url)
      .then(() => navigator.serviceWorker.ready)
      .then((reg) => reportShell(reg))
      .catch(() => undefined);
  });
}
