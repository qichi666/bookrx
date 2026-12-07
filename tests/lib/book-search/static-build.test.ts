// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onlineSearchEnabled } from '@/lib/book-search/lookup.js';
import { useOnlineSearch } from '@/lib/book-search/use-online.js';

/**
 * 静态构建（GitHub Pages）没有 `/api`。
 *
 * 这条边界以前不存在：Pages 上每搜一次都会打一个不存在的路径，然后拿到
 * 404，界面在结果上方报一句「检索这会儿不太顺」。用户看到的是「这功能坏了」，
 * 而他根本没做错什么。所以改成构建期关掉，并且**连请求都不发**——
 * 「关掉」如果只是把错误藏起来，网络面板里仍然是满屏 404。
 */

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('静态构建：没有后端就不打网络', () => {
  it('VITE_STATIC_ONLY=1 时判定为关闭', () => {
    vi.stubEnv('VITE_STATIC_ONLY', '1');
    expect(onlineSearchEnabled()).toBe(false);
  });

  it('未设置时保持开启——带 server 的部署不该被顺手关掉', () => {
    vi.stubEnv('VITE_STATIC_ONLY', '');
    expect(onlineSearchEnabled()).toBe(true);
  });

  it('关闭时一次请求都不发，也不留 loading 或错误态', async () => {
    vi.stubEnv('VITE_STATIC_ONLY', '1');
    const spy = vi.fn();
    vi.stubGlobal('fetch', spy);

    const api = useOnlineSearch();
    await api.run('三体', () => true, new Set());

    expect(spy).not.toHaveBeenCalled();
    expect(api.loading.value).toBe(false);
    expect(api.online.value).toBeNull();
  });
});
