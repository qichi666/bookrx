/**
 * 学科书目检索：按意图命中的中图法大类，加载对应分片并检索。
 *
 * 硬边界：学科书**只浏览、不打分、不显示契合度**。它们没有 34 项人工标注，
 * 说「契合」就是撒谎。结果统一带「未入库」标记（由 SubjectResults 渲染）。
 *
 * 排序沿用外围库口径：bucket → q → votes → id，保证同输入同输出。
 */

import type { CandidateBook } from '@/data/candidates.js';
import { loadSubjectShard } from '@/data/subjects.js';
import type { SubjectTag } from '@/data/subject-tags.js';
import { searchCandidates, type CandidateHit } from '@/engine/search.js';

const MAX_PER_TAG = 6;
const MAX_TOTAL = 12;

const BUCKET_RANK: Record<CandidateBook['bucket'], number> = {
  high: 3,
  mid: 2,
  low: 1,
  unknown: 0,
};

interface Scored {
  hit: CandidateHit;
  rank: number;
}

function rankOf(b: CandidateBook): number {
  return BUCKET_RANK[b.bucket] * 1000000 + (b.q ?? 0) * 10000 + (b.votes ?? 0) / 1000;
}

/** 检索单个学科类目；分片加载失败返回空数组，不影响其它类目 */
async function searchShard(term: string, tag: SubjectTag): Promise<Scored[]> {
  const books = await loadSubjectShard(tag.clc);
  if (books === null) return [];

  // 先用整句查一次（命中书名时最可信），再按标签词查（命中 subject_tags）
  const direct = searchCandidates(term, books, MAX_PER_TAG);
  const byTag = searchCandidates(tag.tag, books, MAX_PER_TAG);
  const seen = new Set<string>();
  const merged: Scored[] = [];
  for (const h of [...direct, ...byTag]) {
    if (seen.has(h.book.id)) continue;
    seen.add(h.book.id);
    merged.push({ hit: h, rank: rankOf(h.book) });
  }
  return merged.sort((a, b) => b.rank - a.rank).slice(0, MAX_PER_TAG);
}

export interface SubjectOutcome {
  hits: CandidateHit[];
  /** 实际查到了哪些类目（界面据此显示「按数学 / 计算机分别找」） */
  clcLabels: string[];
  /** 全部目标分片都加载失败或为空 */
  empty: boolean;
}

export async function searchSubjects(term: string, tags: readonly SubjectTag[]): Promise<SubjectOutcome> {
  if (tags.length === 0) return { hits: [], clcLabels: [], empty: true };

  const batches = await Promise.all(tags.map((t) => searchShard(term, t)));
  const seen = new Set<string>();
  const hits: CandidateHit[] = [];
  const clcLabels: string[] = [];
  for (const [i, batch] of batches.entries()) {
    if (batch.length === 0) continue;
    clcLabels.push(tags[i]?.clcLabel ?? '学科');
    for (const { hit } of batch) {
      if (seen.has(hit.book.id)) continue;
      seen.add(hit.book.id);
      hits.push(hit);
    }
  }
  hits.sort((a, b) => rankOf(b.book) - rankOf(a.book));
  return { hits: hits.slice(0, MAX_TOTAL), clcLabels, empty: hits.length === 0 };
}
