/**
 * 人名后缀兜底的规则层：怎么切、哪些不许用。
 *
 * 为什么单独成文件：这条通道是为「推荐一边王阳明的书」加的（末 3 字
 * 「王阳明」是人名，字面能接住），但实测它也是**垃圾结果最大的来源**：
 * 「……该看什么书」切出末 2 字 " 书"，归一化后只剩单字「书」，
 * 于是命中所有作者名里带「书店 / 书局」的书——豆瓣把出版社塞进了
 * authors 字段，于是《维摩诘经》《苏轼十讲》被当成推荐结果推给用户。
 *
 * 五个约束缺一不可：
 *  ① 切之前先归一化（去空格），否则 " 书" 会在长度检查里冒充「2 字」；
 *  ② 后缀必须是纯汉字且 ≥2 字：单字泛词（「书」「好」）一命中就是几百本；
 *  ③ **整词**含疑问词就不切：「看哪本书比较好」整句是问法，
 *     尾巴「比较好」不是要找的东西，只查尾巴会把它当成书名去搜；
 *  ④ 切之前先剥结构尾巴（"的书""书籍""书"）：不剥的话「王阳明的书」
 *     切出来是「明的书」这种碎片——这本就是这条通道存在的理由，
 *     剥完才切得出真正想要的「王阳明」；
 *  ⑤ 后缀里不许有疑问词：「什么书」「怎么学」是问法，不是要找的东西。
 *
 * 规则多、每条都要单独回归，堆在 local.ts 里既超行数红线也没法独立测。
 */

import { normalize } from '@/engine/text-match.js';

/** 词长不足不做后缀兜底：切完只剩一两个字，全是噪声 */
export const SUFFIX_MIN_TERM = 4;

/** 后缀最少汉字数：单字一律不用 */
export const SUFFIX_MIN_CHARS = 2;

/**
 * 疑问词：句尾的「什么书」「怎么学」是问法，不是要找的东西。
 * 「怎么学」曾把《胖东来，你要怎么学》当成「想学代码」的答案。
 *
 * 「么」「什」也单列：它们是疑问词的**残留**——「怎么学」被整词排除后，
 * 末 2 字切出来的是「么学」，仍带着问法尾巴，照样会命中
 * 《为什么学生不喜欢上学?》（书名里真有两个字连着是「么学」）。
 */
const QUESTION_WORDS = [
  '什么', '怎么', '怎样', '如何', '哪个', '哪本', '为什么', '为啥',
  '多少', '几本', '啥', '哪', '么', '什',
];

/** 纯汉字：后缀不能带标点，也不能带空格 */
const HAN_ONLY = /^[\u4e00-\u9fff]+$/;

/**
 * 结构尾巴：这些成分挂在词尾时不承载要找的东西，必须先剥掉再切。
 *
 * 「王阳明的书」是这条通道最初要接住的句式：不剥「的书」，
 * 末 3 字是「明的书」——纯汉字、无疑问词，所有门槛都过得去，
 * 于是照样被当成书名去搜，结果是零命中加一堆噪声。
 */
const STRUCTURAL_TAILS = [
  '的书', '书籍', '书单', '书', '的',
  '呢', '吧', '啊', '呀', '哦', '嘛', '哈',
];

/** 后缀里含疑问词 → 丢弃 */
export function hasQuestionWord(suffix: string): boolean {
  return QUESTION_WORDS.some((w) => suffix.includes(w));
}

/**
 * 剥掉词尾的结构成分（可叠剥：「王阳明的书」→「王阳明」）。
 *
 * 剥到不能剥为止，但保留至少 1 个字——全剥光说明这个词本身
 * 就是结构词（「的书」「书单」），没有可切的内容。
 */
export function stripStructuralTail(text: string): string {
  let out = text;
  let changed = true;
  while (changed && out.length > 1) {
    changed = false;
    for (const t of STRUCTURAL_TAILS) {
      if (out.length > t.length && out.endsWith(t)) {
        out = out.slice(0, -t.length);
        changed = true;
        break;
      }
    }
  }
  return out;
}

/**
 * 从词尾切候选后缀：末 3 字一批，末 2 字一批（后者误报多，只在前者落空时用）。
 *
 * 切之前先归一化：老实现切的是带空格的原始串，「下一本书」切出 " 书"，
 * 归一化后只剩 1 个字却在长度检查里冒充「2 字」——单字泛词漏进来的
 * 直接原因就在这里。归一化后再剥结构尾巴、再要求纯汉字，单字就彻底进不来了。
 */
export function suffixBatches(terms: readonly string[]): string[][] {
  const words = terms
    .map((t) => normalize(t))
    .filter((t) => t.length >= SUFFIX_MIN_TERM && /[\u4e00-\u9fff]/.test(t));

  const cut = (n: number): string[] => {
    const out: string[] = [];
    for (const raw of words) {
      // 整词是问法 → 不切。「看哪本书比较好」的尾巴「比较好」不是要找的东西
      if (hasQuestionWord(raw)) continue;
      const stripped = stripStructuralTail(raw);
      if (stripped.length < SUFFIX_MIN_CHARS) continue;
      const s = stripped.slice(-n);
      if (s.length < SUFFIX_MIN_CHARS) continue;
      if (!HAN_ONLY.test(s)) continue;
      if (hasQuestionWord(s)) continue;
      // 后缀不能与原词重复：原词已经查过了，再查一遍是白费
      if (out.includes(s) || words.includes(s)) continue;
      out.push(s);
    }
    return out;
  };

  const last3 = cut(3);
  const last2 = cut(2).filter((s) => !last3.includes(s));
  const batches: string[][] = [];
  if (last3.length > 0) batches.push(last3);
  if (last2.length > 0) batches.push(last2);
  return batches;
}
