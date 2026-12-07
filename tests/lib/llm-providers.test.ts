// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadProviders, resetProviderCache, resolveEndpoint } from '@/lib/llm-providers.js';

/**
 * 厂商列表的前端验收。
 *
 * 盯的是三件事：① 表从服务端拉，不在前端硬编一份；② 拉不到也给得出
 * 能用的东西（不能是空列表——空列表等于「精准档没法用」）；③ 用户自己
 * 填的地址与模型名优先于表里的默认值。
 */

const SERVER_LIST = [
  {
    id: 'zhipu',
    label: '智谱 GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
    keyHint: 'open.bigmodel.cn 控制台 → API Key',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    keyHint: 'platform.deepseek.com → API Key',
  },
];

beforeEach(() => {
  resetProviderCache();
  vi.unstubAllGlobals();
});

describe('厂商列表', () => {
  it('从服务端拉，并补上「其他（自己填地址）」这条逃生口', async () => {
    const f = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ providers: SERVER_LIST }) }));
    const list = await loadProviders(f as unknown as typeof fetch);
    expect(list.map((p) => p.id)).toEqual(['zhipu', 'deepseek', 'custom']);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('同一进程内只拉一次：用户不会换掉「有哪些厂商」这个事实', async () => {
    const f = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ providers: SERVER_LIST }) }));
    await loadProviders(f as unknown as typeof fetch);
    await loadProviders(f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('拉失败时退回兜底，不给空列表', async () => {
    const f = vi.fn(async () => {
      throw new Error('network down');
    });
    const list = await loadProviders(f as unknown as typeof fetch);
    expect(list.length).toBeGreaterThan(0);
    expect(list.some((p) => p.id === 'custom')).toBe(true);
  });

  it('服务端返回空数组时也当失败处理：空列表等于「精准档没法用」', async () => {
    const f = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ providers: [] }) }));
    const list = await loadProviders(f as unknown as typeof fetch);
    expect(list.length).toBeGreaterThan(0);
  });

  it('HTTP 非 2xx 时也退回兜底', async () => {
    const f = vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) }));
    const list = await loadProviders(f as unknown as typeof fetch);
    expect(list.some((p) => p.id === 'custom')).toBe(true);
  });

  it('发布链接带访问码时，拉厂商的请求要把码带上：平台按整条 URL 放行', async () => {
    window.history.replaceState({}, '', '/?sharecode=SHARE123');
    const f = vi.fn(async (_url: string) => ({
      ok: true,
      status: 200,
      json: async () => ({ providers: SERVER_LIST }),
    }));
    await loadProviders(f as unknown as typeof fetch);
    const url = String(f.mock.calls[0]?.[0]);
    expect(url).toContain('sharecode=SHARE123');
    window.history.replaceState({}, '', '/');
  });
});

describe('解析实际要用的端点', () => {
  const providers = [...SERVER_LIST];

  it('选了厂商：地址与模型名都取自表里', () => {
    const r = resolveEndpoint(providers, { providerId: 'deepseek', baseUrl: '', model: '' });
    expect(r.baseUrl).toBe('https://api.deepseek.com/v1');
    expect(r.model).toBe('deepseek-chat');
    expect(r.label).toBe('DeepSeek');
  });

  it('用户自己填的地址与模型名优先', () => {
    const r = resolveEndpoint(providers, {
      providerId: 'zhipu',
      baseUrl: 'https://proxy.example.com/v1',
      model: 'glm-4.6',
    });
    expect(r.baseUrl).toBe('https://proxy.example.com/v1');
    expect(r.model).toBe('glm-4.6');
  });

  it('厂商不在表里但填了地址：地址用用户的，名字标成「自定义」', () => {
    const r = resolveEndpoint(providers, {
      providerId: 'my-gateway',
      baseUrl: 'https://my.example.com/v1',
      model: 'm',
    });
    expect(r.baseUrl).toBe('https://my.example.com/v1');
    expect(r.label).toBe('自定义');
  });

  it('什么都没填：地址为空，界面据此提示要自己填', () => {
    const r = resolveEndpoint(providers, { providerId: 'custom', baseUrl: '', model: '' });
    expect(r.baseUrl).toBe('');
    expect(r.model).toBe('');
  });
});
