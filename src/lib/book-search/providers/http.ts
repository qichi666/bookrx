/**
 * Provider 共用件：带超时的 JSON 取数 + 未知结构的安全 coercion。
 *
 * 源返回的字段类型不受我们控制（缺字段、数字变字符串、数组变单值都很常见），
 * 适配层必须先 coerce 再用，直接断言会在坏数据上把整次检索炸掉。
 */

/** 超时或非 2xx 一律返回 null，由调用方决定错误文案 */
export async function fetchJson(url: string, timeoutMs: number): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    return (await res.json()) as unknown;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function asStr(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

export function asArr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

export function asNum(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = Number.parseInt(v, 10);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}
