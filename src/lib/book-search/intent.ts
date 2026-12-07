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
 * path 与 exact 谁优先（本次改动的核心）：**path 优先**。
 * 书名在句子里是「起点」不是「要找的那本」——「刚看完《活着》，接下来读什么」
 * 判成 exact 只会列出《活着》《活着多好呀》这一串同名词书，
 * 用户问的「下一个」被整个无视。所以只要句子里有顺序诉求，就走 path，
 * 书名作为锚点交给路径层（anchorTitle）。
 *
 * 但《》里的内容**不算**路径信号：书名本身含顺序词
 * （《Python编程入门》《继续学习》）是在找一本书，不是在问顺序。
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
  /** 路径意图的起点书：「刚看完《活着》」里的《活着》，供路径层当锚点 */
  anchorTitle?: string;
  /** 次要意图：混合提问时界面据此显示第二段 */
  secondary?: 'distress' | 'exact';
}

/**
 * 路径信号分两档，差别只在「没有学科标签时还判不判 path」：
 *
 * ① 顺序型：用户明说「下一个」。**光凭它就成立**——「刚看完《活着》，
 *    接下来读什么」里没有学科标签，但那本书就是锚点，顺序诉求是真的；
 * ② 程度型：用户要的是「某个难度档」（入门 / 进阶）。这类信号本身不含
 *    顺序信息（「摄影入门书」要的是一本书，不是顺序），没有学科标签时
 *    不足以判 path——否则「推荐几本入门书」会被误当成问顺序。
 */
const PATH_SEQUENCE_SIGNALS = [
  '学完', '接下来', '下一步', '之后学', '再学', '接着学', '继续学', '然后呢',
  '后续', '该学什么', '从零开始', '从哪开始',
];
const PATH_DEGREE_SIGNALS = ['进阶', '入门'];

/** 精确信号：书名号 / 显式字段 / ISBN */
const EXACT_SIGNALS = ['《', '作者:', '作者：', 'isbn'];

export function classifyIntent(input: string): IntentResult {
  const text = input.trim();
  if (text.length === 0) return { primary: 'chitchat', subjects: [] };

  const lower = text.toLowerCase();
  const subjects = matchSubjectTags(text);

  // 书名号里的内容不参与路径信号判定（见文件头注释）
  const anchor = text.match(/《(.+?)》/);
  const probe = (anchor === null ? text : text.replace(anchor[0], ' ')).toLowerCase();

  const sequence = PATH_SEQUENCE_SIGNALS.find((s) => probe.includes(s.toLowerCase()));
  const degree = PATH_DEGREE_SIGNALS.find((s) => probe.includes(s.toLowerCase()));
  const pathSignal = sequence ?? (subjects.length > 0 ? degree : undefined);

  const hasExact = EXACT_SIGNALS.some((s) => lower.includes(s.toLowerCase())) || /^\d{10,13}$/.test(text);
  const hasDistress = /焦虑|拖延|失眠|压力大|情绪|孤独|迷茫|自卑|内耗|社交|抑郁|关系|亲密|分手|离职|倦怠/.test(text);
  const secondary = hasDistress ? ({ secondary: 'distress' as const }) : {};

  if (pathSignal !== undefined) {
    const title = (anchor?.[1] ?? '').trim();
    return {
      primary: 'path',
      subjects,
      pathSignal,
      ...(title.length > 0 ? { anchorTitle: title } : {}),
      ...secondary,
    };
  }
  if (subjects.length > 0) return { primary: 'subject', subjects, ...secondary };
  if (hasExact) return { primary: 'exact', subjects: [], ...secondary };
  if (hasDistress) return { primary: 'distress', subjects: [] };
  return { primary: 'chitchat', subjects: [] };
}
