/**
 * 外围书库检索的统一入口：字面精确 + 主题近似，合并去重后一起返回。
 *
 * 为什么合并在一个地方：两条通道都是「在 6551 本里找」，各自实现一遍就会
 * 出现「精确命中显示 3 条、主题命中又显示同 3 本」的情况。合并后按
 * 「精确在前、主题在后」排，同一本书只出现一次。
 *
 * 主题通道为什么必要：用户的输入常常不是书名（「给我推荐一本毛概」），
 * 字面匹配必然 0 命中；而此时往网上找的路在国内又常常不通，
 * 本地这一层必须自己接住主题级请求。
 *
 * 注意这个池子的性质必须先说清楚：6551 本**全是心理 / 成长 / 职场类**的书，
 * 豆瓣标签只有 16 个泛化词（哲学 / 思维 / 管理 / 人生 / 沟通…），每个覆盖
 * 450~500 本。用户实测「我刚学完…英语单词…下一本书」时，它给出 8 本
 * 《金刚经·心经》《维摩诘经》《苏轼十讲》——全是误报。所以：
 *
 *  ① 学科 / 路径意图**不进这个池子**：学科分片才是那类请求的答案，
 *     外围池在这里只会制造噪声（这一条是用户实测逼出来的）。
 *  ② 逐词精确通道**禁用模糊兜底**：按词查时每个词都可能触发一次全库
 *     模糊扫描，一句长话切成几个词就是几次——「学日语」会因此带出
 *     《现代性的哲学话语》（窗口「学话语」与「学日语」只差一个字）。
 */

import { loadCandidateBooks } from '@/data/candidates.js';
import { searchCandidates, type CandidateHit } from '@/engine/search.js';
import { searchLocalTerms } from './local.js';
import { classifyIntent } from './intent.js';
import { queryTerms } from './nl-parse.js';

/** 主题通道最多取几条：这一档误报率高于精确命中，不能让它淹没真结果 */
const TOPIC_LIMIT = 8;

/** 合计上限：结果太多用户也不会往下翻 */
const TOTAL_LIMIT = 12;

/** 书名归一：去空白，用于「完整书名相等」的判断 */
function flatTitle(t: string): string {
  return t.replace(/\s+/g, '');
}

export async function searchPool(query: string): Promise<CandidateHit[]> {
  const books = await loadCandidateBooks();
  if (books === null) return [];

  // 学科意图交给学科分片，路径意图也不在这里出书——理由见文件头①。
  // 路径意图尤其不能：锚点书是用户**刚看完的那本**，混进「外围书库」
  // 会让它出现在推荐位一次（实测《活着》就是这么重复的），
  // 锚点由 findAnchor 单独解析、在路径区以「你现在这本」显示。
  const intent = classifyIntent(query);
  if (intent.primary === 'subject' || intent.primary === 'path') return [];

  // 精确通道按词逐个查：整句「推荐一本王阳明的书」永远匹配不上任何字段，
  // 拆出「王阳明」才能命中作者与书名。词序即优先级，先查的词排前面。
  //
  // 这一通道**禁用模糊兜底**：它按词查，每个词都可能触发一次全库模糊扫描，
  // 一句长话切成几个词就是几次——「学日语」会因此带出《现代性的哲学话语》
  // （窗口「学话语」与「学日语」只差一个字，编辑距离确实是 1）。
  // 模糊只留给专门的兜底通道，且必须明确标注。
  const terms = queryTerms(query);
  const seen = new Set<string>();
  const exact: CandidateHit[] = [];
  for (const t of terms) {
    for (const h of searchCandidates(t, books, 12, { fuzzy: false })) {
      if (seen.has(h.book.id)) continue;
      seen.add(h.book.id);
      exact.push(h);
    }
  }

  const topic = await searchLocalTerms(terms, books, TOPIC_LIMIT);
  const fresh = topic.filter((h) => !seen.has(h.book.id));

  return [...exact, ...fresh].slice(0, TOTAL_LIMIT);
}

/**
 * 路径意图的锚点书：「刚看完《活着》，接下来读什么」里的《活着》。
 *
 * 必须**完整书名相等**才算命中——「活着」二字在库里能撞出《活着多好呀》
 * 《活着之上》《活着意味着什么》，那些是别的书，拿它们当锚点会排出一条
 * 完全无关的路径。找不到就返回 null，由调用方如实说「库里没有这本」。
 */
export async function findAnchor(query: string): Promise<CandidateHit | null> {
  const title = classifyIntent(query).anchorTitle;
  if (title === undefined) return null;
  const books = await loadCandidateBooks();
  if (books === null) return null;
  const target = flatTitle(title);
  return searchCandidates(title, books, 4, { fuzzy: false })
    .find((h) => flatTitle(h.book.title) === target) ?? null;
}
