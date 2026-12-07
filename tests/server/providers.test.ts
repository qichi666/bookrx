import { describe, expect, it } from 'vitest';
import {
  CUSTOM_PROVIDER,
  findProvider,
  LLM_PROVIDERS,
  resolveProvider,
} from '../../server/rank/providers.mjs';

/**
 * 厂商表的验收。
 *
 * 这张表是「谁的 key 都能用」这件事的地基：它错了，前端下拉就会把用户
 * 带到调不通的端点上，而且用户完全看不出原因（key 有效、请求成功、
 * 返回空）。
 */

describe('厂商表：形状', () => {
  it('id 不重复：重复会让持久化的选择指向错误的厂商', () => {
    const ids = LLM_PROVIDERS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('每家都有 https 端点、默认模型名和 key 去处', () => {
    for (const p of LLM_PROVIDERS) {
      expect(p.baseUrl.startsWith('https://'), `${p.id} 端点必须是 https`).toBe(true);
      expect(p.baseUrl.endsWith('/v1') || p.baseUrl.includes('/paas/v4'), `${p.id} 端点形状不对`).toBe(true);
      expect(p.defaultModel.length, `${p.id} 缺默认模型名`).toBeGreaterThan(0);
      expect(p.keyHint.length, `${p.id} 缺 key 去处提示`).toBeGreaterThan(0);
      expect(p.label.length).toBeGreaterThan(0);
    }
  });

  it('端点不带 /chat/completions：调用层会自己拼', () => {
    for (const p of LLM_PROVIDERS) {
      expect(p.baseUrl).not.toContain('chat/completions');
    }
  });

  it('findProvider 大小写不敏感；找不到返回 null 而不是猜一家', () => {
    expect(findProvider('DeepSeek')?.id).toBe('deepseek');
    expect(findProvider('  zhipu ')?.id).toBe('zhipu');
    expect(findProvider('不存在')).toBeNull();
    expect(findProvider('')).toBeNull();
  });
});

describe('厂商表：解析优先级', () => {
  it('给了厂商 id：地址与模型名都取自表里', () => {
    const r = resolveProvider({ providerId: 'deepseek' });
    expect(r.baseUrl).toBe('https://api.deepseek.com/v1');
    expect(r.model).toBe('deepseek-chat');
    expect(r.label).toBe('DeepSeek');
  });

  it('用户自己填的地址与模型名优先于表里的默认值', () => {
    const r = resolveProvider({
      providerId: 'zhipu',
      baseUrl: 'https://my-proxy.example.com/v1',
      model: 'glm-4.6',
    });
    expect(r.baseUrl).toBe('https://my-proxy.example.com/v1');
    expect(r.model).toBe('glm-4.6');
  });

  it('只填地址不填模型：地址用自己的，模型仍取表里的', () => {
    const r = resolveProvider({ providerId: 'qwen', baseUrl: 'https://proxy.example.com/v1' });
    expect(r.baseUrl).toBe('https://proxy.example.com/v1');
    expect(r.model).toBe('qwen-plus');
  });

  it('选了「其他」又没填地址：地址为空，调用层必须据此报错而不是默默打智谱', () => {
    const r = resolveProvider({ providerId: 'custom' });
    expect(r.baseUrl).toBe('');
    expect(r.model).toBe('');
  });

  it('自定义端点一律按「可能有思考过程」处理：宁可多给 token', () => {
    const r = resolveProvider({ providerId: 'custom', baseUrl: 'https://x.example.com/v1' });
    expect(r.reasoningHeavy).toBe(true);
  });

  it('厂商表里标了推理模型的，reasoningHeavy 必须为真', () => {
    const zhipu = LLM_PROVIDERS.find((p) => p.id === 'zhipu');
    expect(zhipu?.reasoningHeavy).toBe(true);
  });

  it('兜底厂商的 id 是 custom，标签说清是自填地址', () => {
    expect(CUSTOM_PROVIDER.id).toBe('custom');
    expect(CUSTOM_PROVIDER.baseUrl).toBe('');
  });
});
