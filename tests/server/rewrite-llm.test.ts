import { describe, expect, it } from 'vitest';
import { parseRewriteOutput, rewriteWithLlm } from '../../server/rank/rewrite-llm.mjs';

function captureFetch(content: string, status = 200): { fetchImpl: typeof fetch; calls: { url: string; body: Record<string, unknown>; headers: Record<string, string> }[] } {
  const calls: { url: string; body: Record<string, unknown>; headers: Record<string, string> }[] = [];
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

describe('改写输出解析', () => {
  it('正常 JSON 对象', () => {
    const out = parseRewriteOutput('{"not_book":false,"terms":["绘本","童书"],"via":"小孩"}');
    expect(out?.notBook).toBe(false);
    expect(out?.terms).toEqual(['绘本', '童书']);
  });

  it('包在 ```json 代码块里也能读', () => {
    const out = parseRewriteOutput('```json\n{"not_book":false,"terms":["怀孕"],"via":"孕妇"}\n```');
    expect(out?.terms).toEqual(['怀孕']);
  });

  it('全角引号', () => {
    const out = parseRewriteOutput('{“not_book”:false,“terms”:[“养生”]}');
    expect(out?.terms).toEqual(['养生']);
  });

  it('问诊意图：not_book=true，不给检索词', () => {
    const out = parseRewriteOutput('{"not_book":true}');
    expect(out?.notBook).toBe(true);
    expect(out?.terms).toEqual([]);
  });

  it('terms 去重、限量、去空', () => {
    const out = parseRewriteOutput('{"terms":["绘本","","绘本","童书","儿童文学","太多"]}');
    expect(out?.terms).toEqual(['绘本', '童书', '儿童文学']);
  });

  it('格式坏掉返回 null，让网关降级', () => {
    expect(parseRewriteOutput('我不知道')).toBeNull();
    expect(parseRewriteOutput('{"not_book":false,"terms":[]}')).toBeNull();
  });
});

describe('实测调用：厂商透传与 prompt 内容', () => {
  it('用 DeepSeek 的 key 打到 DeepSeek 端点，模型名是它自己的', async () => {
    const { fetchImpl, calls } = captureFetch('{"not_book":false,"terms":["绘本","童书"],"via":"小孩"}');
    const out = await rewriteWithLlm({
      query: '给我一本8岁小孩读的书',
      apiKey: 'sk-deepseek',
      providerId: 'deepseek',
      fetchImpl,
    });
    expect(calls[0]?.url).toBe('https://api.deepseek.com/v1/chat/completions');
    expect(calls[0]?.body.model).toBe('deepseek-chat');
    expect(out.terms).toEqual(['绘本', '童书']);
    expect(out.provider).toBe('DeepSeek');
  });

  it('prompt 里明确告诉模型「书名匹配」「别写老人」「不是找书就回绝」', async () => {
    const { fetchImpl, calls } = captureFetch('{"not_book":false,"terms":["养生"]}');
    await rewriteWithLlm({ query: '老人看什么书', apiKey: 'sk-x', providerId: 'zhipu', fetchImpl });
    const messages = calls[0]?.body.messages as { content?: string }[] | undefined;
    const prompt = String(messages?.[1]?.content ?? '');
    expect(prompt).toContain('书名');
    expect(prompt).toContain('老人');
    expect(prompt).toContain('not_book');
    expect(prompt).toContain('不扮医生');
  });

  it('推理模型的 reasoning_content 也能读出结果（正文被挤空时）', async () => {
    const calls: { body: Record<string, unknown> }[] = [];
    const fetchImpl = (async (_url: string, init: { body: string }) => {
      calls.push({ body: JSON.parse(init.body) });
      return {
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { content: '', reasoning_content: '{"not_book":false,"terms":["怀孕"]}' } }] }),
      };
    }) as unknown as typeof fetch;
    const out = await rewriteWithLlm({ query: '孕妇看什么', apiKey: 'sk-x', providerId: 'zhipu', fetchImpl });
    expect(out.terms).toEqual(['怀孕']);
  });

  it('自定义端点：baseUrl 与 model 原样透传', async () => {
    const { fetchImpl, calls } = captureFetch('{"not_book":false,"terms":["绘本"]}');
    await rewriteWithLlm({
      query: '小孩书',
      apiKey: 'sk-fake',
      providerId: 'custom',
      baseUrl: 'http://127.0.0.1:8792/v1',
      model: 'my-model',
      fetchImpl,
    });
    expect(calls[0]?.url).toBe('http://127.0.0.1:8792/v1/chat/completions');
    expect(calls[0]?.body.model).toBe('my-model');
  });

  it('HTTP 失败抛错，交给网关降级', async () => {
    const { fetchImpl } = captureFetch('', 401);
    await expect(
      rewriteWithLlm({ query: '小孩书', apiKey: 'bad', providerId: 'zhipu', fetchImpl }),
    ).rejects.toThrow('401');
  });
});
