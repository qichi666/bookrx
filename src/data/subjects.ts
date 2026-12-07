/**
 * 学科书目分片加载器。
 *
 * 为什么不整包加载：学科分片共 1018 本（9 个 CLC 类），整包虽只有 390KB，
 * 但用户九成查询只落在 1–2 个类目；按类懒加载能让首屏一个字节都不多下。
 * 加载失败一律返回 null（离线 / 文件缺失），调用方退回既有外围库，**不报错**。
 */

import type { CandidateBook } from '@/data/candidates.js';
import { ref } from 'vue';

export interface SubjectIndex {
  generated_at: string;
  source_file: string;
  source_sha256: string;
  source_lines: number;
  total: number;
  shard_total: number;
  by_clc: Record<string, { clc_label: string; file: string; count: number }>;
}

const indexRef = ref<SubjectIndex | null>(null);
let indexPromise: Promise<SubjectIndex | null> | null = null;
const shardCache = new Map<string, Promise<readonly CandidateBook[] | null>>();

async function getJson<T>(rel: string): Promise<T | null> {
  try {
    const res = await fetch(rel);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function loadSubjectIndex(): Promise<SubjectIndex | null> {
  if (indexPromise === null) {
    indexPromise = getJson<SubjectIndex>('catalog/subjects/index.json').then((r) => {
      indexRef.value = r;
      return r;
    });
  }
  return indexPromise;
}

/** 按中图法大类加载分片；同一个类只加载一次，换查询不重复请求 */
export function loadSubjectShard(clc: string): Promise<readonly CandidateBook[] | null> {
  const cached = shardCache.get(clc);
  if (cached !== undefined) return cached;
  const p = getJson<readonly CandidateBook[]>(`catalog/subjects/${clc}.json`);
  shardCache.set(clc, p);
  return p;
}

/** 仅测试用：清空模块级缓存 */
export function resetSubjectCacheForTests(): void {
  indexPromise = null;
  indexRef.value = null;
  shardCache.clear();
}
