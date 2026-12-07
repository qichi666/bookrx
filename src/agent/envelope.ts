/**
 * 信封的构造函数。
 *
 * 单独一个文件，是为了让"所有工具返回同一种形状"这件事只有一处定义。
 * 如果每个工具各写各的 `{ ok: true, ... }`，第一次加字段就会漏掉一个工具，
 * 而漏掉的那个不会报错——它只是少一个字段，下游读到 undefined。
 */

import {
  AGENT_SCHEMA_VERSION,
  type AgentErrorCode,
  type EquivClass,
  type Envelope,
  type Evidence,
} from './contracts.js';

export interface OkOpts {
  equiv_class: EquivClass;
  handle: string;
  evidence?: Evidence[];
  confidence?: number;
  cost_ms?: number;
}

export function ok<T>(data: T, o: OkOpts): Envelope<T> {
  return {
    ok: true,
    data,
    evidence: o.evidence ?? [],
    confidence: o.confidence ?? 1,
    cost_ms: o.cost_ms ?? 0,
    equiv_class: o.equiv_class,
    schema_version: AGENT_SCHEMA_VERSION,
    handle: o.handle,
    error: null,
  };
}

export function fail(
  code: AgentErrorCode,
  message: string,
  hint: string,
  equiv_class: EquivClass,
  handle: string,
): Envelope<never> {
  return {
    ok: false,
    data: null,
    evidence: [],
    confidence: 0,
    cost_ms: 0,
    equiv_class,
    schema_version: AGENT_SCHEMA_VERSION,
    handle,
    error: { code, message, hint },
  };
}
