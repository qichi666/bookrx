/**
 * 外链兜底用词：从整句里抠出一个**名词短语**当搜索词。
 *
 * 为什么单独成文件：这段逻辑有自己的规则表（切段 / 剥壳 / 剥尾 / 挑选），
 * 越写越长，塞在 nl-parse.ts 里会把那个文件推到 300 行红线。它又是
 * 「最后一步」的能力——本地检索全落空时才用得上——单独成文件后
 * 反而能独立回归。
 *
 * 口径必须严：整句塞进豆瓣搜索框必然 0 结果（「我要学美术」搜出来
 * 全是这六个字的巧合），半句话也一样（「看 书」搜不到东西）。
 * 这里只认「美术」「摄影」「考研英语」这种可以直接当搜索词用的词。
 */

import { matchSubjectTags } from '@/data/subject-tags.js';

/**
 * 切段：标点 + 连接词。用户在这里换了话头，两头各是一个意思。
 *
 * 故意**不加 g**：带 g 的正则跑 test() 会推进 lastIndex，同一个正则先 test
 * 再 split 时结果不可靠（老实现踩过，只能手动复位 lastIndex 兜命）。
 * 这里只靠 split，用不到全局状态，隐患自然消失。
 */
const OUTSIDE_SPLIT = /[，。？！；、：,?!;:\n]|但是|不过|然后|接下来|之后|而且|所以|以及|还有|我想|帮我|请问/;

/**
 * 段首的句式壳：请求壳 + 请求动词。剥掉后剩下的才是主题。
 *
 * 「要」也在表里：「学车考驾照要看什么书」剥完是「考驾照要看」，
 * 再剥「要」「看」才得到「考驾照」——用户拿去豆瓣搜的是「考驾照」，
 * 不是「考驾照要看」。而「考研英语」不受影响（「要」不在词首，
 * 且「研」不在表里）。
 */
const OUTSIDE_LEADS = [
  '我想了解', '我想知道', '我想学', '我想看', '我想读', '我想', '我要', '我正在', '我已经', '我刚', '我',
  '有没有', '有什么', '想了解', '想知道', '想学', '想看', '想读', '想要',
  '准备', '打算', '正在', '应该', '该', '怎么', '如何', '推荐', '介绍', '请问', '帮我', '给我', '帮忙',
  '刚学完', '学完', '刚看完', '看完', '读过', '学过', '不知道', '学习', '学车', '学', '看', '读', '讲', '了解',
  '要', '一下', '一本', '一边', '一些', '几本', '两本', '什么', '哪', '啥', '要学',
].sort((a, b) => b.length - a.length);

/**
 * 段尾的壳：「的书」「之类」「呢」——不属于主题，但会被算进搜索词。
 *
 * 问法尾巴（「要看什么书」「看什么」）必须**整串**在表里且排在前面：
 * 只剥「书」会剩下「考驾照要看什么」，「要看什么」四个字会一起被丢进
 * 搜索框，豆瓣上搜不到东西。长串优先，所以先按长度降序排。
 */
const OUTSIDE_TAILS = [
  '要看什么书', '该看什么书', '看什么书', '读什么书', '学什么书',
  '要看什么', '该看什么', '看什么', '读什么', '学什么', '什么书', '什么', '啥',
  '比较好', '的入门书', '的进阶书', '的书单', '的书籍', '之类', '方面', '的书',
  '呢', '吗', '吧', '啊', '呀', '了', '书',
].sort((a, b) => b.length - a.length);

/**
 * 剥段首的壳。
 *
 * 「学车」必须单列且排在自己的「学」前面：「学车考驾照」剥掉「学」得到
 * **「车考驾照」**——「学车」是一个词，削掉「学」就削断了它。多字壳恒优先于
 * 单字壳（表按长度降序），所以「学车」一进表，「学」就不会先命中它。
 * 不另设「单字壳是否削断词」的判断：那会把「讲沟通表达」「学拓扑量子场论」
 * 一并挡住（实测两者都被误伤），而单字宾语（学画 / 学琴）剥完只剩一个字，
 * 后面按长度过滤时自然会被丢掉，不会留下坏串。
 */
function stripLead(text: string): string {
  for (const s of OUTSIDE_LEADS) {
    if (text.startsWith(s)) return text.slice(s.length);
  }
  return text;
}

function stripTail(text: string): string {
  for (const s of OUTSIDE_TAILS) {
    if (text.endsWith(s)) return text.slice(0, text.length - s.length);
  }
  return text;
}

/** 一段话洗成短语：去书名号与空白，反复剥壳直到不再变化 */
function cleanPhrase(raw: string): string {
  let s = raw.replace(/[《》「」『』“”‘’]/g, '').replace(/\s+/g, '');
  for (let i = 0; i < 8; i += 1) {
    const before = s;
    s = stripTail(stripLead(s));
    if (s === before) break;
  }
  return s;
}

/**
 * 学科名（标准标签）从这串的第几个字开始。
 *
 * 「考研英语」→ 0；「漫画书记3000英语单词」→ 8（主题是「英语单词」，前面那截
 * 是数量与动作，不是要找的东西）。只认**标准标签**不认别名：别名多是简称
 * （「统计」），从那里切开会把「数据统计」砍成「统计」，反而更糟。
 */
function subjectHeadIndex(text: string): number {
  for (let i = 0; i < text.length; i += 1) {
    const slice = text.slice(i);
    for (const t of matchSubjectTags(slice)) {
      if (slice.toLowerCase().startsWith(t.tag.toLowerCase())) return i;
    }
  }
  return -1;
}

/** 能直接当搜索词：2~12 字，且至少两个汉字或带数字 */
function isSearchTerm(p: string): boolean {
  if (p.length < 2 || p.length > 12) return false;
  const han = p.match(/[\u4e00-\u9fff]/g);
  return (han !== null && han.length >= 2) || /\d/.test(p);
}

function shortest(list: string[]): string {
  return list.reduce((a, b) => (b.length < a.length ? b : a));
}

export function outsideSearchTerm(input: string): string {
  const phrases = input
    .split(OUTSIDE_SPLIT)
    .map(cleanPhrase)
    .flatMap((p) => {
      const head = subjectHeadIndex(p);
      return head > 0 ? [p, p.slice(head)] : [p];
    })
    .filter((p) => p.length >= 2);
  // 合乎搜索词形状的优先；一条都不合时退回「至少两字」，宁可给个长点但能搜的词
  const usable = phrases.filter(isSearchTerm);
  const pool = usable.length > 0 ? usable : phrases;
  if (pool.length === 0) return input.trim().slice(0, 12);
  // 含学科名的段优先（「考研英语」），其次含数字的段（「高等数学2」），最后取最短
  const bySubject = pool.filter((p) => matchSubjectTags(p).length > 0);
  if (bySubject.length > 0) return shortest(bySubject);
  const byDigit = pool.filter((p) => /\d/.test(p));
  if (byDigit.length > 0) return shortest(byDigit);
  return shortest(pool);
}
