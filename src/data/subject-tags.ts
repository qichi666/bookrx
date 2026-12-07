/**
 * 学科词表（运行时）：与 catalog/subject-tag-map.json 的 20 条标签对齐。
 *
 * 为什么静态写一份而不是运行时读 tag-map：那是**构建期**脚本的输入，
 * 不在 public/ 下，浏览器拿不到；而意图分类是每次按键都可能跑的路径，
 * 不能为 20 条词多打一次网络请求。两边内容由 tools/verify-subjects.mjs
 * 的标签白名单约束，改标签表时记得同步这里。
 */

export interface SubjectTag {
  /** 标准标签（与分片 subject_tags 字段一致） */
  tag: string;
  /** 中图法大类码，对应 public/catalog/subjects/<clc>.json */
  clc: string;
  clcLabel: string;
  /** 用户真会打出来的简称 / 大小写变体 */
  aliases: string[];
}

export const SUBJECT_TAGS: readonly SubjectTag[] = [
  { tag: '高等数学', clc: 'O', clcLabel: '数学', aliases: ['高数', '高等数学2', '高数2', '微积分'] },
  { tag: '线性代数', clc: 'O', clcLabel: '数学', aliases: ['线代', '线性代数'] },
  { tag: '概率论', clc: 'O', clcLabel: '数学', aliases: ['概率', '概率论'] },
  { tag: '数理统计', clc: 'O', clcLabel: '数学', aliases: ['统计', '概统', '数理统计'] },
  { tag: '离散数学', clc: 'O', clcLabel: '数学', aliases: ['离散数学'] },
  { tag: '数学分析', clc: 'O', clcLabel: '数学', aliases: ['数分', '数学分析'] },
  { tag: 'Python', clc: 'TP', clcLabel: '计算机科学', aliases: ['python', 'py'] },
  { tag: '编程', clc: 'TP', clcLabel: '计算机科学', aliases: ['编程', '写代码'] },
  { tag: '算法', clc: 'TP', clcLabel: '计算机科学', aliases: ['算法', 'leetcode'] },
  { tag: '数据结构', clc: 'TP', clcLabel: '计算机科学', aliases: ['数据结构'] },
  { tag: '计算机', clc: 'TP', clcLabel: '计算机科学', aliases: ['计算机', 'cs'] },
  { tag: '机器学习', clc: 'TP', clcLabel: '计算机科学', aliases: ['机器学习', 'ai', '深度学习'] },
  { tag: '英语', clc: 'H', clcLabel: '语言', aliases: ['英语', '英文'] },
  { tag: '考研', clc: 'G', clcLabel: '教育考试', aliases: ['考研', '研究生考试'] },
  { tag: '物理', clc: 'O4', clcLabel: '物理学', aliases: ['物理'] },
  { tag: '化学', clc: 'O6', clcLabel: '化学', aliases: ['化学'] },
  { tag: '经济学', clc: 'F', clcLabel: '经济', aliases: ['经济学', '经济'] },
  { tag: '会计', clc: 'F', clcLabel: '经济', aliases: ['会计'] },
  { tag: '法律', clc: 'D', clcLabel: '法律', aliases: ['法律', '法学'] },
  { tag: '医学', clc: 'R', clcLabel: '医学', aliases: ['医学'] },
];

/** 长词优先：先匹配「高等数学」再匹配「数学」，避免短词截胡 */
export function matchSubjectTags(text: string): SubjectTag[] {
  const lower = text.toLowerCase();
  const hit: SubjectTag[] = [];
  for (const t of SUBJECT_TAGS) {
    const words = [t.tag, ...t.aliases].sort((a, b) => b.length - a.length);
    if (words.some((w) => lower.includes(w.toLowerCase()))) hit.push(t);
  }
  // 同一大类的多个标签只留最长命中的那个
  const byClc = new Map<string, SubjectTag>();
  for (const t of hit) {
    const prev = byClc.get(t.clc);
    if (prev === undefined || t.tag.length > prev.tag.length) byClc.set(t.clc, t);
  }
  return [...byClc.values()];
}
