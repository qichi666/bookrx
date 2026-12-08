import { describe, expect, it } from 'vitest';
import type { RankedBook } from '../../server/rank/rules.d.mts';
import { parseRerankOutput, rerankWithLlm } from '../../server/rank/llm.mjs';

/**
 * 精准档重排的多厂商验收。
 *
 * 这一层是「别家 key 能不能真用」的判据。之前 baseUrl 写死智谱，
 * 注释却写着「DeepSeek / OpenAI / 通义都支持」——那是句假话。
 * 这里盯四件事：打到哪个端点、用哪个模型名、token 预算够不够、
 * 模型返回的东西能不能被正确读出来。
 */

function book(over: Partial<RankedBook> & { sourceId: string; title: string }): RankedBook {
  return {
    source: 'douban',
    sourceId: over.sourceId,
    title: over.title,
    authors: over.authors ?? [],
    publisher: over.publisher ?? '重庆出版社',
    year: over.year ?? 2008,
    rating: over.rating ?? 9.3,
    ratingCount: over.ratingCount ?? 320089,
    url: over.url ?? 'https://book.douban.com/subject/1/',
    abstract: over.abstract ?? '',
    score: over.score ?? 100,
    why: over.why ?? [],
  };
}

const BOOKS: RankedBook[] = [
  book({ sourceId: '1', title: '三体' }),
  book({ sourceId: '2', title: '三体Ⅱ : 黑暗森林' }),
];

interface Captured {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

/** 造一个可记录请求的 fetch */
function captureFetch(content: string, status = 200): { fetchImpl: typeof fetch; calls: Captured[] } {
  const calls: Captured[] = [];
  const fetchImpl = (async (url: string, init: { headers: Record<string, string>; body: string }) => {
    calls.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
    return {
      ok: status < 400,
      status,
      json: async () => ({ choices: [{ message: { content } }] }),
    };
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

describe('重排：厂商透传', () => {
  it('选了 DeepSeek：打到 DeepSeek 的端点、用它自己的模型名', async () => {
    const { fetchImpl, calls } = captureFetch('[{"id":"1","why":"正是用户说的那本"}]');
    const out = await rerankWithLlm({
      query: '想看科幻',
      books: BOOKS,
      apiKey: 'sk-deepseek',
      providerId: 'deepseek',
      fetchImpl,
    });
    expect(calls[0]?.url).toBe('https://api.deepseek.com/v1/chat/completions');
    expect(calls[0]?.body.model).toBe('deepseek-chat');
    expect(out.provider).toBe('DeepSeek');
    expect(out.picks[0]?.book.title).toBe('三体');
  });

  it('选了通义：端点与模型名都换掉，不是「接口换了但模型还是 glm」', async () => {
    const { fetchImpl, calls } = captureFetch('[]');
    await rerankWithLlm({
      query: '想看科幻',
      books: BOOKS,
      apiKey: 'sk-qwen',
      providerId: 'qwen',
      fetchImpl,
    });
    expect(calls[0]?.url).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');
    expect(calls[0]?.body.model).toBe('qwen-plus');
  });

  it('自填地址：完全按用户给的走，不回落到任何一家默认厂商', async () => {
    const { fetchImpl, calls } = captureFetch('[]');
    await rerankWithLlm({
      query: '想看科幻',
      books: BOOKS,
      apiKey: 'sk-x',
      providerId: 'custom',
      baseUrl: 'https://my-gateway.example.com/v1',
      model: 'my-model',
      fetchImpl,
    });
    expect(calls[0]?.url).toBe('https://my-gateway.example.com/v1/chat/completions');
    expect(calls[0]?.body.model).toBe('my-model');
  });

  it('自填地址末尾带斜杠也不会拼出双斜杠', async () => {
    const { fetchImpl, calls } = captureFetch('[]');
    await rerankWithLlm({
      query: '想看科幻',
      books: BOOKS,
      apiKey: 'sk-x',
      baseUrl: 'https://my-gateway.example.com/v1/',
      model: 'my-model',
      fetchImpl,
    });
    expect(calls[0]?.url).toBe('https://my-gateway.example.com/v1/chat/completions');
  });

  it('key 走 Authorization 头，不进 URL', async () => {
    const { fetchImpl, calls } = captureFetch('[]');
    await rerankWithLlm({
      query: '想看科幻',
      books: BOOKS,
      apiKey: 'sk-secret',
      providerId: 'zhipu',
      fetchImpl,
    });
    expect(calls[0]?.headers.Authorization).toBe('Bearer sk-secret');
    expect(calls[0]?.url).not.toContain('sk-secret');
  });
});

describe('重排：token 预算', () => {
  it('推理模型（智谱）：max_tokens 必须抬到几千，否则正文被思考过程挤空', async () => {
    const { fetchImpl, calls } = captureFetch('[]');
    await rerankWithLlm({
      query: '想看科幻',
      books: BOOKS,
      apiKey: 'k',
      providerId: 'zhipu',
      fetchImpl,
    });
    expect(Number(calls[0]?.body.max_tokens)).toBeGreaterThanOrEqual(2000);
  });

  it('普通模型（DeepSeek）：不用抬那么高', async () => {
    const { fetchImpl, calls } = captureFetch('[]');
    await rerankWithLlm({
      query: '想看科幻',
      books: BOOKS,
      apiKey: 'k',
      providerId: 'deepseek',
      fetchImpl,
    });
    expect(Number(calls[0]?.body.max_tokens)).toBeLessThan(2000);
  });

  it('自填端点一律按推理模型处理：宁可多给额度，也不能白花钱换空结果', async () => {
    const { fetchImpl, calls } = captureFetch('[]');
    await rerankWithLlm({
      query: '想看科幻',
      books: BOOKS,
      apiKey: 'k',
      providerId: 'custom',
      baseUrl: 'https://x.example.com/v1',
      model: 'my-model',
      fetchImpl,
    });
    expect(Number(calls[0]?.body.max_tokens)).toBeGreaterThanOrEqual(2000);
  });
});

describe('重排：读结果', () => {
  it('正文被思考过程挤空时，回落到 reasoning_content', async () => {
    const fetchImpl = (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: '', reasoning_content: '[{"id":"2","why":"第二部更贴"}]' } }],
      }),
    })) as unknown as typeof fetch;
    const out = await rerankWithLlm({
      query: '想看科幻',
      books: BOOKS,
      apiKey: 'k',
      providerId: 'zhipu',
      fetchImpl,
    });
    expect(out.picks[0]?.book.sourceId).toBe('2');
    expect(out.picks[0]?.why).toContain('第二部');
  });

  it('模型编出来的 id 一律丢弃：只认候选里真实存在的', async () => {
    const { fetchImpl } = captureFetch('[{"id":"999","why":"不存在"},{"id":"1","why":"真的"}]');
    const out = await rerankWithLlm({
      query: '想看科幻',
      books: BOOKS,
      apiKey: 'k',
      providerId: 'zhipu',
      fetchImpl,
    });
    expect(out.picks).toHaveLength(1);
    expect(out.picks[0]?.book.sourceId).toBe('1');
  });

  it('开了 JSON 模式：能显著降低「从自然语言里抠数组」的解析失败率', async () => {
    const { fetchImpl, calls } = captureFetch('[]');
    await rerankWithLlm({
      query: '想看科幻',
      books: BOOKS,
      apiKey: 'k',
      providerId: 'deepseek',
      fetchImpl,
    });
    expect((calls[0]?.body.response_format as { type?: string } | undefined)?.type).toBe('json_object');
  });

  it('上游报错时抛错，但错误信息里绝不含 key', async () => {
    const fetchImpl = (async () => ({ ok: false, status: 401, json: async () => ({}) })) as unknown as typeof fetch;
    await expect(
      rerankWithLlm({ query: '想看科幻', books: BOOKS, apiKey: 'sk-leak', providerId: 'zhipu', fetchImpl }),
    ).rejects.toThrow(/401/);
    await expect(
      rerankWithLlm({ query: '想看科幻', books: BOOKS, apiKey: 'sk-leak', providerId: 'zhipu', fetchImpl }),
    ).rejects.not.toThrow(/sk-leak/);
  });

  it('没给 key 直接报错，不去打上游', async () => {
    const { fetchImpl, calls } = captureFetch('[]');
    await expect(
      rerankWithLlm({ query: '想看科幻', books: BOOKS, apiKey: '  ', providerId: 'zhipu', fetchImpl }),
    ).rejects.toThrow(/key/);
    expect(calls).toHaveLength(0);
  });

  it('自填地址却没填模型名：直接报错，不去猜一个模型名', async () => {
    const { fetchImpl, calls } = captureFetch('[]');
    await expect(
      rerankWithLlm({
        query: '想看科幻',
        books: BOOKS,
        apiKey: 'k',
        providerId: 'custom',
        baseUrl: 'https://x.example.com/v1',
        fetchImpl,
      }),
    ).rejects.toThrow(/模型名/);
    expect(calls).toHaveLength(0);
  });

  it('自填地址与模型名都没给：报错说清楚缺地址', async () => {
    const { fetchImpl } = captureFetch('[]');
    await expect(
      rerankWithLlm({ query: '想看科幻', books: BOOKS, apiKey: 'k', providerId: 'custom', fetchImpl }),
    ).rejects.toThrow(/地址/);
  });
});

describe('输出解析', () => {
  it('容忍代码块包裹与前后废话', () => {
    const parsed = parseRerankOutput('好的：\n```json\n[{"id":"1","why":"对的"}]\n```\n就这些');
    expect(parsed).toEqual([{ id: '1', why: '对的' }]);
  });

  it('全角引号也能解析', () => {
    expect(parseRerankOutput('[{“id”:“1”,“why”:“好”}]')).toEqual([{ id: '1', why: '好' }]);
  });

  it('新格式：picks 包在对象里（JSON 模式只能返回对象，不能返回裸数组）', () => {
    expect(parseRerankOutput('{"picks":[{"id":"1","why":"对的"},{"id":"2","why":"也好"}]}')).toEqual([
      { id: '1', why: '对的' },
      { id: '2', why: '也好' },
    ]);
  });

  it('旧格式兜底：模型把多本压成单个对象时也能救回一本', () => {
    expect(parseRerankOutput('{"id":"3","why":"经典儿童文学"}')).toEqual([
      { id: '3', why: '经典儿童文学' },
    ]);
  });

  it('完全不是 JSON 时返回空数组，不抛异常', () => {
    expect(parseRerankOutput('我觉得《三体》最合适')).toEqual([]);
    expect(parseRerankOutput('')).toEqual([]);
  });
});
