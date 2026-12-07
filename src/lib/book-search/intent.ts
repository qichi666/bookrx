/**
 * 意图分类：一句话先分流，再决定走哪条检索链路。
 *
 * 为什么必须前置：现有的分流是「困境词命中 → 结果页 / 否则 → 书目检索」，
 * 隐含假设是「用户输入一定落在困境词表内」。学科路径型提问
 * （「学完高数接下来学什么」）不在这个假设里，于是明明有学科分片，
 * 系统却只会说「库里没找到」。
 *
 * 五类意图，互斥，优先级从高到低：
 *   path    「学完 X 之后 / 接下来 / 进阶 / 从零开始」→ 路径层（S4）
 *   subject 命中学科词表 → 学科分片检索（S3），**永不打分**
 *   distress 命中困境词 → 走问卷引擎（既有链路）
 *   exact   书名 / 作者 / ISBN → 书目层（既有链路）
 *   chitchat 全空 → 邀请给主题，不检索
 *
 * 注意：subject 与 distress 可以同时命中（「想学 Python 顺便改善拖延」），
 * 此时返回 subject + secondary='distress'，由界面分段展示，不混排。
 */

import { matchSubjectTags, type SubjectTag } from '@/data/subject-tags.js';

export type SearchIntent = 'path' | 'subject' | 'distress' | 'exact' | 'chitchat';

export interface IntentResult {
  primary: SearchIntent;
  /** 命中的学科标签（可能跨大类，界面按大类分段） */
  subjects: SubjectTag[];
  /** 路径信号词，供界面回显「识别到你在问路径」 */
  pathSignal?: string;
  /** 次要意图：混合提问时界面据此显示第二段 */
  secondary?: 'distress' | 'exact';
}

/** 路径信号：这些词一出现，用户要的是「顺序」而不是「一本书」 */
const PATH_SIGNALS = [
  '学完', '接下来', '之后学', '再学', '进阶', '入门', '从零开始', '从哪开始',
  '下一步', '继续学', '接着学', '该学什么', '然后呢', '后续',
];

/** 精确信号：书名号 / 显式字段 / ISBN */
const EXACT_SIGNALS = ['《', '作者:', '作者：', 'isbn'];

export function classifyIntent(input: string): IntentResult {
  const text = input.trim();
  const lower = text.toLowerCase();
  const subjects = matchSubjectTags(text);

  const pathSignal = PATH_SIGNALS.find((s) => lower.includes(s.toLowerCase()));
  const hasExact = EXACT_SIGNALS.some((s) => lower.includes(s.toLowerCase())) || /^\d{10,13}$/.test(text);
  const hasDistress = /焦虑|拖延|失眠|压力大|情绪|孤独|迷茫|自卑|内耗|社交|抑郁|关系|亲密|分手|离职|倦怠/.test(text);

  if (text.length === 0) return { primary: 'chitchat', subjects: [] };

  if (pathSignal !== undefined && subjects.length > 0) {
    return {
      primary: 'path',
      subjects,
      pathSignal,
      ...(hasDistress ? { secondary: 'distress' as const } : {}),
    };
  }
  if (subjects.length > 0) {
    return {
      primary: 'subject',
      subjects,
      ...(hasDistress ? { secondary: 'distress' as const } : {}),
    };
  }
  if (hasExact) return { primary: 'exact', subjects: [] };
  if (hasDistress) return { primary: 'distress', subjects: [] };
  return { primary: 'chitchat', subjects: [] };
}
