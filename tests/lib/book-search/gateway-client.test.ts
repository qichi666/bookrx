// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { GATEWAY_TIMEOUT_MS, searchViaGateway } from '@/lib/book-search/providers/douban-gateway.js';

/**
 * 前端网关客户端。
 *
 * 之前只测了编排层（lookup），而「等到什么时候放弃」这件事在客户端这一层，
 * 一直没人守：网关慢或连接挂着时，页面会无限转圈，用户唯一能得出的结论是
 * 「这东西坏了」。这里把超时、超时文案、以及两档的 key 头钉死。
 */

/** 永不 resolve 的 fetch，只有 abort 时才 reject */
function hangingFetch(): ReturnType<typeof vi.fn> {
  return vi.fn(
    (_url: string, init?: { signal?: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      }),
  );
}

describe('前端网关客户端：超时', () => {
  it('到点主动放弃，并说清等了几秒、本地库不受影响', async () => {
    const out = await searchViaGateway('三体', {
      fetchImpl: hangingFetch() as unknown as typeof fetch,
      timeoutMs: 30,
    });
    expect(out.ok).toBe(false);
    expect(out.state).toBe('error');
    expect(out.message).toContain('等太久');
    expect(out.message).toContain('本地库不受影响');
  });

  it('连接直接失败时说「连不上」，不冒充超时', async () => {
    const fail = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const out = await searchViaGateway('三体', {
      fetchImpl: fail as unknown as typeof fetch,
      timeoutMs: 5000,
    });
    expect(out.message).toContain('连不上');
    expect(out.message).not.toContain('等太久');
  });

  it('精准档的默认等待时间比免费档长：模型重排本来就慢', () => {
    expect(GATEWAY_TIMEOUT_MS.precise).toBeGreaterThan(GATEWAY_TIMEOUT_MS.free);
    // 免费档不该让用户等太久：上游自己 8 秒就断了
    expect(GATEWAY_TIMEOUT_MS.free).toBeLessThanOrEqual(15_000);
  });
});

describe('前端网关客户端：key 只在精准档出现', () => {
  function okFetch(): ReturnType<typeof vi.fn> {
    return vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ items: [], meta: { state: 'empty' } }),
    }));
  }

  it('免费档即使存了 key 也不带出去', async () => {
    const f = okFetch();
    await searchViaGateway('三体', { gear: 'free', apiKey: 'sk-secret', fetchImpl: f as unknown as typeof fetch });
    const init = f.mock.calls[0]?.[1] as { headers?: Record<string, string> } | undefined;
    expect(init?.headers?.['X-Llm-Key']).toBeUndefined();
  });

  it('精准档把 key 放在请求头里', async () => {
    const f = okFetch();
    await searchViaGateway('三体', { gear: 'precise', apiKey: 'sk-secret', fetchImpl: f as unknown as typeof fetch });
    const init = f.mock.calls[0]?.[1] as { headers?: Record<string, string> } | undefined;
    expect(init?.headers?.['X-Llm-Key']).toBe('sk-secret');
  });

  it('key 不进 URL：URL 会留在历史记录和访问日志里', async () => {
    const f = okFetch();
    await searchViaGateway('三体', { gear: 'precise', apiKey: 'sk-secret', fetchImpl: f as unknown as typeof fetch });
    const url = String(f.mock.calls[0]?.[0] ?? '');
    expect(url).not.toContain('sk-secret');
  });
});
