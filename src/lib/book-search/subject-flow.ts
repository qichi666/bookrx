/**
 * 学科检索的组件侧编排：意图 → 学科分片检索 → 结果状态。
 *
 * 抽成独立模块是为了让 SearchPanel 保持在 300 行纪律内——
 * UI 组件只管「显示什么」，分流与加载的细节留在这里。
 */

import { ref, type Ref } from 'vue';
import type { CandidateHit } from '@/engine/search.js';
import { classifyIntent, type IntentResult } from './intent.js';
import { findPath, type PathStep } from './path-search.js';
import { searchPool } from './pool-search.js';
import { searchSubjects } from './subject-search.js';

export interface SubjectState {
  hits: CandidateHit[];
  labels: string[];
  loading: boolean;
  note: string;
  intent: IntentResult | null;
  /** 路径三段；图里没边时为空，界面保留学科书目并说明「顺序还没整理好」 */
  pathSteps: PathStep[];
  pathNote: string;
}

export function useSubjectSearch(): {
  subject: Ref<SubjectState>;
  run: (query: string, seq: number, currentSeq: () => number) => Promise<IntentResult>;
  clear: () => void;
} {
  const empty: SubjectState = {
    hits: [], labels: [], loading: false, note: '', intent: null, pathSteps: [], pathNote: '',
  };
  const subject = ref<SubjectState>({ ...empty });

  function clear(): void {
    subject.value = { ...empty };
  }

  async function run(query: string, seq: number, currentSeq: () => number): Promise<IntentResult> {
    const intent = classifyIntent(query);
    subject.value = {
      ...empty,
      note: intent.pathSignal !== undefined ? `识别到你在问「${intent.pathSignal}」之后的书。` : '',
      intent,
    };
    if (intent.subjects.length === 0) {
      // 路径意图但没有学科标签：「刚看完《活着》，接下来读什么」。
      // 锚点就是句中那本书——去外围池把它按完整书名找出来，找到才谈顺序，
      // 找不到就什么都不说（宁可没结果，也不要编一条推荐路径）。
      if (intent.primary === 'path' && intent.anchorTitle !== undefined) {
        const pool = await searchPool(query);
        if (seq !== currentSeq()) return intent;
        const anchor = pool[0] ?? null;
        if (anchor !== null) {
          const path = await findPath(anchor, anchor.book.clc);
          if (seq !== currentSeq()) return intent;
          subject.value.pathSteps = path.steps;
          subject.value.pathNote = path.hasPath
            ? ''
            : '这本书的下一步顺序还没整理好，先看看同一本的方向。';
        }
      }
      return intent;
    }

    subject.value.loading = true;
    try {
      const outcome = await searchSubjects(query, intent.subjects);
      if (seq !== currentSeq()) return intent; // 旧请求丢弃，与既有链路同一纪律
      subject.value.hits = outcome.hits;
      subject.value.labels = outcome.clcLabels;

      // 路径意图：用第一本命中书去查图；图稀疏时如实降级，不编路径
      if (intent.primary === 'path' && outcome.hits.length > 0) {
        const first = outcome.hits.find((h) => h.book.title.includes(intent.subjects[0]?.tag ?? '')) ?? outcome.hits[0]!;
        const path = await findPath(first, first.book.clc);
        if (seq !== currentSeq()) return intent;
        subject.value.pathSteps = path.steps;
        subject.value.pathNote = path.hasPath ? '' : '这些书的学习顺序还没整理好，先按学科列给你。';
      }
    } finally {
      if (seq === currentSeq()) subject.value.loading = false;
    }
    return intent;
  }

  return { subject, run, clear };
}
