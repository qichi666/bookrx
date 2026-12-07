import { describe, expect, it } from 'vitest';
import { createBreaker } from '../../server/lib/breaker.mjs';
import { createCache } from '../../server/lib/cache.mjs';

describe('缓存', () => {
  it('过期后视为不存在，不返回陈旧数据', () => {
    let clock = 1000;
    const cache = createCache({ ttlMs: 100, now: () => clock });
    cache.set('k', { v: 1 });
    expect(cache.get('k')).toEqual({ v: 1 });
    clock += 101;
    expect(cache.get('k')).toBeNull();
  });

  it('容量满时淘汰最久未用的一条，最近用过的留下', () => {
    const cache = createCache({ ttlMs: 10000, max: 2 });
    cache.set('a', 1);
    cache.set('b', 2);
    cache.get('a'); // a 变成最近使用
    cache.set('c', 3); // 淘汰 b
    expect(cache.get('a')).toBe(1);
    expect(cache.get('b')).toBeNull();
    expect(cache.get('c')).toBe(3);
  });

  it('重复写同一个键不会占两份容量', () => {
    const cache = createCache({ ttlMs: 10000, max: 2 });
    cache.set('a', 1);
    cache.set('a', 2);
    cache.set('b', 3);
    expect(cache.size).toBe(2);
    expect(cache.get('a')).toBe(2);
  });
});

describe('熔断器', () => {
  it('连续失败到阈值后停手，冷却期内直接拒绝', () => {
    let clock = 0;
    const b = createBreaker({ threshold: 3, cooldownMs: 1000, now: () => clock });
    expect(b.allow()).toBe(true);
    b.failure();
    expect(b.allow()).toBe(true);
    b.failure();
    expect(b.allow()).toBe(true);
    b.failure();
    expect(b.state).toBe('open');
    expect(b.allow()).toBe(false);
    clock += 500;
    expect(b.allow()).toBe(false);
  });

  it('冷却结束后只放一个探针，成功则恢复', () => {
    let clock = 0;
    const b = createBreaker({ threshold: 1, cooldownMs: 1000, now: () => clock });
    b.failure();
    expect(b.allow()).toBe(false);
    clock += 1001;
    expect(b.allow()).toBe(true); // 探针
    expect(b.allow()).toBe(false); // 探针未回结果前不再放行
    b.success();
    expect(b.state).toBe('closed');
    expect(b.allow()).toBe(true);
  });

  it('探针失败立刻回到 open，并重新计冷却', () => {
    let clock = 0;
    const b = createBreaker({ threshold: 1, cooldownMs: 1000, now: () => clock });
    b.failure();
    clock += 1001;
    expect(b.allow()).toBe(true);
    b.failure();
    expect(b.state).toBe('open');
    expect(b.allow()).toBe(false);
  });
});
