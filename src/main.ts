import { createApp, defineComponent, h } from 'vue';
import { createRouter, createWebHashHistory } from 'vue-router';
import App from './App.vue';
import { isOffline, registerOffline } from './lib/offline.js';
import { applyTheme, readTheme } from './lib/theme.js';
import './tokens.css';
import './styles/controls.css';
import './styles/sections.css';
import './styles/rx.css';

/**
 * 离线时打开"没被缓存过"的页面。
 *
 * 背景：离线能力靠"访问过的页面把资源带进缓存"，所以**没访问过的路由必然打不开**——
 * 它的懒加载 chunk 不在本机。默认表现是 `router` 抛 `Failed to fetch dynamically
 * imported module`，页面停在上一次的内容或干脆一片空白，连导航都没有。
 *
 * 这里给一个明确的占位页，说明"为什么打不开、怎么才能打开"。
 * 组件用 `h()` 写在主包内：它必须**不能**是懒加载，否则离线时自己也加载不出来。
 */
const OfflineMiss = defineComponent({
  name: 'OfflineMiss',
  setup() {
    return () =>
      h('section', { class: 'offline-miss' }, [
        h('h1', '这一页还没存到本机'),
        h('p', '离线时只能打开之前访问过的页面。联网打开一次，之后就能离线看了。'),
        h('a', { href: '#/' }, '回首页'),
      ]);
  },
});

/**
 * hash 路由：纯静态托管（GitHub Pages 等）无需服务端重写规则。
 * CrisisView 保持懒加载 —— 它必须是独立 chunk（门禁见 tools/assert-crisis-chunk*.mjs）。
 */
const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', name: 'quiz', component: () => import('./views/QuizView.vue') },
    { path: '/result', name: 'result', component: () => import('./views/ResultView.vue') },
    { path: '/book/:id', name: 'book', component: () => import('./views/BookDetailView.vue') },
    { path: '/booklist', name: 'booklist', component: () => import('./views/BooklistView.vue') },
    { path: '/library', name: 'library', component: () => import('./views/LibraryView.vue') },
    { path: '/import', name: 'import', component: () => import('./views/ImportView.vue') },
    { path: '/reader/:id', name: 'reader', component: () => import('./views/ReaderView.vue') },
    { path: '/crisis', name: 'crisis', component: () => import('./views/CrisisView.vue') },
    { path: '/about', name: 'about', component: () => import('./views/AboutView.vue') },
    { path: '/framework', name: 'framework', component: () => import('./views/FrameworkView.vue') },
    /* ── 2026-11-09 扩展：书库 / 对比 / 统计 / 笔记 / 计划 / 打印 / 治理 ──
       CrisisView 仍保持懒加载且必须是独立 chunk（门禁见 tools/assert-crisis-chunk*.mjs）；
       下面这些同样懒加载，不会并进主包。 */
    { path: '/books', name: 'books', component: () => import('./views/BooksView.vue') },
    { path: '/compare', name: 'compare', component: () => import('./views/CompareView.vue') },
    { path: '/stats', name: 'stats', component: () => import('./views/StatsView.vue') },
    { path: '/notes', name: 'notes', component: () => import('./views/NotesView.vue') },
    { path: '/plan', name: 'plan', component: () => import('./views/PlanView.vue') },
    { path: '/print', name: 'print', component: () => import('./views/PrintView.vue') },
    { path: '/admin', name: 'admin', component: () => import('./views/AdminView.vue') },
    { path: '/profile', name: 'profile', component: () => import('./views/ProfileView.vue') },
    // 离线占位页（定义见上文 OfflineMiss）。**不能懒加载**：断网时它自己也加载不出来。
    { path: '/offline-miss', name: 'offline-miss', component: OfflineMiss },
    // 兜底：hash 路由下任何拼错的地址（#/stas、#/book/）原本会渲染成一片空白，
    // 连返回入口都没有。重定向回首页，比让人对着空白页刷新强。
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
});

/*
 * 只在**真的断网**时接管：联网状态下 chunk 加载失败通常是发版换了哈希名，
 * 那种情况刷新一次就好，不该把人送去"离线"占位页。
 *
 * 判定不能用 `navigator.onLine`——本地服务器停掉时它仍是 true（见 `isOffline()`）。
 */
router.onError(() => {
  void isOffline().then((off) => {
    if (!off) return;
    if (router.currentRoute.value.name === 'offline-miss') return;
    void router.replace('/offline-miss');
  });
});

/**
 * 首屏就把主题落上，别等 AppHeader 挂载——晚一步的话，显式选了深色的人
 * 会先看到一帧浅色背景再翻黑，像页面闪了一下。
 *
 * 彻底消掉这一帧需要在 `<head>` 里写内联脚本，而 CSP 是 `script-src 'self'`，
 * 内联脚本会被直接拦掉（见 index.html）。所以这里接受一帧，不为了零闪白去放宽 CSP。
 */
applyTheme(readTheme());

createApp(App).use(router).mount('#app');

// 只在生产构建里真的注册（见 offline.ts 里为什么）
registerOffline();
