import { describe, expect, it } from 'vitest';
import { describeFailure } from '@/lib/errors.js';

describe('describeFailure', () => {
  it('存储类异常先说中文、原文留在句尾', () => {
    const msg = describeFailure('Cannot read properties of undefined (reading \'open\')');
    expect(msg.startsWith('本机存储用不了')).toBe(true);
    expect(msg).toContain("reading 'open'");
  });

  it('Error 实例也认得', () => {
    const msg = describeFailure(new Error('QuotaExceededError: quota exceeded'));
    expect(msg.startsWith('本机存储用不了')).toBe(true);
  });

  it('不认识的异常原样返回，不编一句「出错了」', () => {
    expect(describeFailure(new Error('boom'))).toBe('boom');
    expect(describeFailure('plain string')).toBe('plain string');
  });
});
