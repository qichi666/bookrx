/**
 * 学科检索的组件侧编排：意图 → 学科分片检索 → 结果状态。
 *
 * 抽成独立模块是为了让 SearchPanel 保持在 300 行纪律内——
 * UI 组件只管「显示什么」，分流与加载的细节留在这里。
 */

import { ref, type Ref } from 'vue';
import type { CandidateHit } from '@/engine/search.js';
import { classifyIntent, type IntentResult } from './intent.js';
import { currentStep, findPath, sameAuthorSteps, type PathStep } from './path-search.js';
import { findAnchor } from './pool-search.js';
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
      // 锚点就是句中那本书——去外围池把它按完整书名找出来，找到才谈顺序。
      if (intent.primary === 'path' && intent.anchorTitle !== undefined) {
        const anchorTitle = intent.anchorTitle;
        const anchor = await findAnchor(query);
        if (seq !== currentSeq()) return intent;
        if (anchor === null) {
          // 连锚点书都没有：不要留一句「先看看同一本的方向」——
          // 页面上根本没有书可看。空态那句「库里没找到…」由 SearchPanel 出，
          // 这里只说顺序排不了，两句角度不同、不重复。
          subject.value.pathNote = `没法从《${anchorTitle}》往下排——换成说「我想学 XX」，我按学科给你。`;
          return intent;
        }
        const path = await findPath(anchor, anchor.book.clc);
        if (seq !== currentSeq()) return intent;
        if (path.hasPath) {
          subject.value.pathSteps = path.steps;
          return intent;
        }
        // 图里没有这本的边（路径图只覆盖 TP/O 两类共 51 本，文学类不在其中）。
        // 退到「同一个作者的其他书」：作者是书自带的硬事实，不需要推断，也就不会编。
        // 连它都没有才如实说没有——绝不用同层或泛标签凑一条假路径。
        const sameAuthor = await sameAuthorSteps(anchor, anchor.book.clc);
        if (seq !== currentSeq()) return intent;
        subject.value.pathSteps = [currentStep(anchor), ...sameAuthor];
        // 有同作者时不再加一句提示：路径区里已经写着「这本的阅读顺序还没
        // 整理好。同一个作者是书自带的硬事实…」，外面再来一句就是同一句话说两遍。
        if (sameAuthor.length === 0) {
          subject.value.pathNote = '这本的阅读顺序还没整理好，库里也没有同一个作者的其他书。想按学科找，直接说「我想学 XX」。';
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
