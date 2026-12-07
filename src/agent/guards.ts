/**
 * 入参守卫。
 *
 * 跨层传进来的参数一律是 `unknown`——这是刻意的：工具层不应该相信
 * "上游一定给对了"。之前这里直接写 `as QuizAnswers` 放行，
 * 结果是 `new Set(undefined)` 抛在打分函数里，堆栈指着打分，
 * 真凶却在上一跳，查起来要多花半小时。
 *
 * 守卫**只校验下游会无条件解引用的字段**，别的宽容放行：
 * 校验太严格会让正常的旧数据也进不来，那是另一种白屏。
 */

import type { Diagnosis } from '@/contracts/diagnosis.js';
import type { QuizAnswers } from '@/engine/diagnose.js';
import { DOMAIN_OPTIONS } from '@/data/quiz.js';

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const DOMAINS: ReadonlySet<string> = new Set(DOMAIN_OPTIONS.map((o) => o.domain));

export function asAnswers(v: unknown): QuizAnswers | null {
  if (!isRecord(v)) return null;
  const domain = v['domain'];
  const tags = v['tags'];
  const primary = v['primary'];
  if (typeof domain !== 'string' || !DOMAINS.has(domain)) return null;
  if (!Array.isArray(tags) || tags.length === 0) return null;
  if (!tags.every((t) => typeof t === 'string')) return null;
  if (typeof primary !== 'string' || !tags.includes(primary)) return null;
  return v as unknown as QuizAnswers;
}

export function asDiagnosis(v: unknown): Diagnosis | null {
  if (!isRecord(v)) return null;
  const answers = v['answers'];
  if (!isRecord(answers)) return null;
  if (typeof answers['domain'] !== 'string') return null;
  if (typeof answers['primary_tag'] !== 'string') return null;
  if (!Array.isArray(v['need_tags'])) return null;
  if (!Array.isArray(v['excluded_book_ids'])) return null;
  return v as unknown as Diagnosis;
}
