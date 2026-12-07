/**
 * 极简 TTL + LRU 缓存（进程内）。
 *
 * 为什么不用现成库：网关只需要「同一句话别重复打上游」这一件事，
 * 引入依赖反而要处理它的序列化与淘汰策略。这里的语义刻意做到最小：
 * - 命中即刷新 LRU 位置（最近用过的留在后面）
 * - 过期即视为不存在，不返回陈旧数据
 * - 容量满时淘汰最久未用的**一条**，不做批量清理
 *
 * 生产环境要换成 Redis/KV 时，只要实现同样的 get/set/clear 即可，
 * 网关不认识具体存储。
 */
export function createCache(options = {}) {
  const ttlMs = options.ttlMs ?? 24 * 60 * 60 * 1000;
  const max = options.max ?? 500;
  const now = options.now ?? Date.now;
  const map = new Map();

  return {
    get(key) {
      const entry = map.get(key);
      if (entry === undefined) return null;
      if (now() > entry.expiresAt) {
        map.delete(key);
        return null;
      }
      // 命中后移到队尾：Map 保持插入序，队首即最久未用
      map.delete(key);
      map.set(key, entry);
      return entry.value;
    },

    set(key, value, ttlMsOverride) {
      if (map.has(key)) map.delete(key);
      else if (map.size >= max) {
        const oldest = map.keys().next();
        if (!oldest.done) map.delete(oldest.value);
      }
      const ttl = typeof ttlMsOverride === 'number' ? ttlMsOverride : ttlMs;
      map.set(key, { value, expiresAt: now() + ttl });
    },

    clear() {
      map.clear();
    },

    get size() {
      return map.size;
    },
  };
}
