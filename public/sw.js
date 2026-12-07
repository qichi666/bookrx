/**
 * Service Worker：让「第二次打开不用联网」成立（P0-14）。
 *
 * 策略不是"预缓存整个站点"，而是四张表：
 *  · 导航请求（打开页面）→ 先走网络，成功就把这份 HTML 存下来；断网时用存的。
 *  · 书目数据（`catalog/*.json`）→ 网络优先，断网回落缓存（文件名不带哈希，缓存优先会读到旧书目）。
 *  · 同源静态资源（JS/CSS/字体）→ 先给缓存，同时后台再取一次并更新。
 *    Vite 的产物文件名带哈希，内容变了名字就变，所以"先给缓存"不会让人卡在旧版本。
 *  · **首屏清单由页面侧上报**（`lib/offline.ts` 的 `reportShell()`）→ 见下。
 *
 * 为什么不用 Workbox：真正的静态清单在 `dist/` 里，哈希名由 Vite 定，
 * 想预缓存就得在构建后回填一份 manifest。这几段 `fetch` 分支比那套链路更容易读懂。
 *
 * 2026-12-06 修 P1「首次访问后断网白屏」：
 * 原来 install 只 `addAll(['./index.html'])`，而第一次访问时这份 HTML 里的
 * `<script type="module">` 是不经过 SW 的（页面还没被接管，`clients.claim()`
 * 发生在 activate 之后），于是缓存里只有 1 个 HTML、0 个 JS。
 * 断网刷新 → 拿到 HTML，脚本全 404 → 一片空白，连"离线"两个字都没有。
 *
 * 修法不是"在 SW 里猜哈希名"，而是**让页面把自己真正加载过的脚本报上来**：
 * 页面比 SW 更清楚这一屏用了哪几个文件，而且这些请求本来就已完成（不会多走网络）。
 * SW 只负责把它们写进缓存，不解析 HTML、不假设 base 路径。副作用是自愈的——
 * 用户每打开一个新页面，那个页面的懒加载 chunk 也会顺带进缓存。
 */

const CACHE = 'bookrx-v5';
const NAV_FALLBACK = ['./index.html'];

/** 页面侧上报的首屏资源清单。只收同源、只收 GET，别的来源不进缓存。 */
self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'precache' || !Array.isArray(data.urls)) return;

  const urls = data.urls.filter((u) => typeof u === 'string' && u.length > 0 && sameOrigin(u));
  if (urls.length === 0) return;

  event.waitUntil(
    caches.open(CACHE).then((c) =>
      // 逐个 add 而不是 addAll：一个 404 不该让整批清单作废
      Promise.all(
        urls.map((u) => c.add(new Request(u, { credentials: 'same-origin' })).catch(() => undefined)),
      ),
    ),
  );
});

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // 装不上不算失败：首次访问时导航请求会自己把 index.html 存进来
      .then((c) => c.addAll(NAV_FALLBACK).catch(() => undefined))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/**
 * 一条硬约束：**只缓存同源 GET**。跨域请求（外链书源）不进缓存，
 * 免得把别人的内容复制到用户机器上——那不是"离线可用"，那是分发。
 */
function sameOrigin(url) {
  return new URL(url, self.location.href).origin === self.location.origin;
}

/**
 * 匹配缓存时**忽略 Vary**。
 *
 * 这是 P1「首次访问后断网白屏」的真正根因，不是"没缓存"：
 * 预缓存写入时用的是 `new Request(url)`（没有 `Origin` 头），而真实页面请求
 * `<script type="module">` 会带 `Origin`；`vite preview` / 多数静态托管对静态资源
 * 发 `Vary: Origin`，于是同一份文件在"写入的请求"和"查询的请求"之间 Vary 不匹配，
 * `caches.match()` 返回 undefined —— 缓存里有 19 条，页面一个都用不上。
 *
 * 忽略 Vary 在这里是安全的：`sameOrigin()` 已经把跨域请求挡在外面，
 * 剩下的同源响应只可能因 Cookie 之外的报文头而不同，而本站不带任何个性化响应头。
 */
function match(req) {
  return caches.match(req, { ignoreVary: true });
}

/**
 * 兜底响应：资源确实没有缓存、网络也断了。
 *
 * 不给兜底的话 `respondWith()` 会收到 undefined，浏览器把整页判成
 * `net::ERR_FAILED` —— 缺一个字体文件，表现成"整个页面打不开"。
 */
function offlineMiss() {
  return new Response('', {
    status: 504,
    statusText: 'offline and not cached',
    headers: { 'cache-control': 'no-store' },
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  if (!sameOrigin(req.url)) return;

  /**
   * 接口请求一律不进缓存。
   *
   * `/api/book/search` 是同源 GET，会落到最后那条「缓存优先」分支，后果有两个：
   * 一是搜过的词永远先返回旧结果，服务端换了排序、修了数据，用户也看不见；
   * 二是精准档的 key 放在请求头里，而缓存只按 URL 匹配（还 ignoreVary），
   * 免费档与精准档会命中同一份缓存——用户以为切了档，其实拿到的是上一档的结果。
   * 断网时让它自然失败即可，前端有专门的文案，本地库不受影响。
   */
  if (new URL(req.url).pathname.startsWith('/api/')) return;

  // 导航：网络优先（要拿到最新入口），失败才用缓存
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => undefined);
          return res;
        })
        .catch(() =>
          match(req).then((hit) => hit ?? match('./index.html').then((shell) => shell ?? offlineMiss())),
        ),
    );
    return;
  }

  /**
   * 书目数据：网络优先。
   *
   * `catalog/*.json` 的文件名**不带哈希**（`all.json`、`index.json`），
   * 走下面那条"缓存优先"会让发版后第一次打开仍用旧书目，第二次才对——
   * 用户看到的推荐顺序取决于他刷新了几次，这是最难复现的那类 bug。
   * 断网时仍然回落到缓存，离线可用不受影响。
   */
  if (new URL(req.url).pathname.includes('/catalog/')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => undefined);
          }
          return res;
        })
        .catch(() => match(req).then((hit) => hit ?? offlineMiss())),
    );
    return;
  }

  // 静态资源：缓存优先 + 后台刷新
  event.respondWith(
    match(req).then((hit) => {
      const network = fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => undefined);
          }
          return res;
        })
        .catch(() => hit ?? offlineMiss());
      return hit ?? network;
    }),
  );
});
