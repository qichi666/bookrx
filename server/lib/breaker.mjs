/**
 * 熔断器：上游连续失败到阈值就停手，冷却后再放**一次**探针。
 *
 * 为什么必须有：豆瓣会限流、也会抽风。没有熔断时，上游挂了会让每个用户
 * 都白等满超时，等待时间线性叠加；有熔断时，第三个失败之后直接秒回
 * 「这个源暂时不可用」，把失败成本从「每次都付」变成「每冷却窗口付一次」。
 *
 * 状态机：closed（正常）→ open（停手）→ half-open（放一个探针）
 * - half-open 只放**一个**请求：成功回 closed，失败立刻回 open
 * - 冷却时间从「进入 open 的时刻」算，不在每次失败时重置，避免慢速泄漏
 */
export function createBreaker(options = {}) {
  const threshold = options.threshold ?? 3;
  const cooldownMs = options.cooldownMs ?? 60 * 1000;
  const now = options.now ?? Date.now;

  let state = 'closed';
  let failures = 0;
  let openedAt = 0;
  let probing = false;

  return {
    /** 这次请求要不要真的打上游 */
    allow() {
      if (state === 'closed') return true;
      if (state === 'open') {
        if (now() - openedAt < cooldownMs) return false;
        state = 'half-open';
        probing = false;
      }
      // half-open：同一时刻只放一个探针，其余请求继续快速失败
      if (probing) return false;
      probing = true;
      return true;
    },

    success() {
      state = 'closed';
      failures = 0;
      probing = false;
    },

    failure() {
      probing = false;
      failures += 1;
      if (state === 'half-open' || failures >= threshold) {
        state = 'open';
        openedAt = now();
      }
    },

    get state() {
      return state;
    },

    get failures() {
      return failures;
    },
  };
}
