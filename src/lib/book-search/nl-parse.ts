/**
 * 自然语言找书 → 结构化查询（纯规则，确定性，无网络无 LLM）。
 *
 * 「有没有什么好书读一下」「村上春树的书」「关于焦虑的书」「9787115428028」
 * 都要能拆成 BookQuery。GLM 做语义增强属于后续可选项；规则解析是兜底，
 * 必须在 LLM 不可用时也给出可预测的拆法。
 *
 * 优先级：ISBN > 书名 > 作者 > 主题 > 剩余关键词。命中前面的就把那段从
 * 原句里挖掉，剩下的再给下一级，避免「东野圭吾的书」同时被当主题。
 */

import type { BookQuery } from './types.js';

/** 口语填充词：拆完作者 / 主题后剩下的这类词不算检索词 */
const FILLERS = [
  '有没有', '推荐一下', '推荐', '介绍一下', '介绍', '几本', '一些',
  '好书', '书单', '想读', '想看', '读一下', '读读', '看看', '给我',
  '类似', '之类', '值得读', '找到', '找', '搜', '查一下', '什么', '一下', '想',
  '帮我', '帮我找', '请', '麻烦', '来个', '来一本', '想要', '我想',
  // 「一边」：实测用户会把「一本」打成「一边」（「推荐一边王阳明的书」），
  // 不清掉它，作者会被抽成「一边王阳明」，整串都匹配不上任何字段。
  '一边',
];

/**
 * 数量词单独用正则剥：「一本 / 两本 / 3 本」里的「本」与前面的数字都要去。
 * 放进 FILLERS 表不行——「本」是单字，会把「日本」「课本」这类词打散。
 */
const COUNT_WORDS = /[一二三四五六七八九十两几半\d]+\s*[本册部个套]/g;

/** 候选 ISBN：允许连字符 / 空格分隔的 9~14 位数字加可能的校验位 X */
const ISBN_CANDIDATE = /(?:\d[ -]?){9,14}[\dXx]/g;

/** 归一化后必须恰好是合法 ISBN 长度（13 位且 978/979 开头，或 10 位） */
function extractIsbn(text: string): string | null {
  const raw = text.match(ISBN_CANDIDATE);
  if (raw === null) return null;
  for (const r of raw) {
    const digits = r.replace(/[ -]/g, '');
    if (digits.length === 13 && (digits.startsWith('978') || digits.startsWith('979'))) {
      return digits;
    }
    if (digits.length === 10 && /^\d{9}[\dXx]$/.test(digits)) {
      return digits.toUpperCase();
    }
  }
  return null;
}

/** 《xxx》→ 书名；「书名：xxx」→ 书名 */
function extractTitle(text: string): { title: string; rest: string } | null {
  const bracketed = text.match(/《(.+?)》/);
  if (bracketed) {
    return { title: group1(bracketed), rest: text.replace(bracketed[0] ?? '', ' ') };
  }
  const prefixed = text.match(/书名[:：]\s*(\S{1,40})/);
  if (prefixed) {
    return { title: group1(prefixed), rest: text.replace(prefixed[0] ?? '', ' ') };
  }
  return null;
}

/** 作者：「作者：X」「by X」「X 的书（单 / 籍）」。抽取结果再过一遍填充词清洗 */
function extractAuthor(text: string): { author: string; rest: string } | null {
  const labeled = text.match(/[作著]者[:：为]?\s*([^\s，。,]{1,30})/);
  if (labeled) {
    return { author: stripFillers(group1(labeled)), rest: text.replace(labeled[0] ?? '', ' ') };
  }
  const by = text.match(/\bby\s+([A-Za-z .'-]{1,40})/i);
  if (by) {
    return { author: group1(by).trim(), rest: text.replace(by[0] ?? '', ' ') };
  }
  // 「村上春树的书」：以「的书 / 的书单 / 的书籍」收尾，前面的整段是作者
  const tail = text.match(/([^\s，。,]{2,30})的书(?:单|籍)?$/);
  if (tail) {
    return { author: stripFillers(group1(tail)), rest: text.replace(tail[0] ?? '', ' ') };
  }
  return null;
}

/** 主题：「关于 X 的书」「X 方面的书」「X 主题的书」 */
function extractSubject(text: string): { subject: string; rest: string } | null {
  const about = text.match(/关于([^\s，。,]{1,20}?)(?:方面的|类的|主题的)?的书(?:单|籍)?/);
  if (about) {
    return { subject: stripFillers(group1(about)), rest: text.replace(about[0] ?? '', ' ') };
  }
  const aspect = text.match(/([^\s，。,]{2,15}?)方面的书(?:单|籍)?/);
  if (aspect) {
    return { subject: stripFillers(group1(aspect)), rest: text.replace(aspect[0] ?? '', ' ') };
  }
  const theme = text.match(/([^\s，。,]{2,10}?)主题的书(?:单|籍)?/);
  if (theme) {
    return { subject: stripFillers(group1(theme)), rest: text.replace(theme[0] ?? '', ' ') };
  }
  return null;
}

function stripFillers(text: string): string {
  let out = text.replace(COUNT_WORDS, ' ');
  for (const f of FILLERS) {
    out = out.split(f).join(' ');
  }
  // 清掉挖词后残留的孤立的标点与空白
  return out.replace(/^[\s，。、,：:的]+|[\s，。、,]+$/g, '').trim();
}

/**
 * 只做口语清洗、保留原意的那一层。
 *
 * 「给我推荐一本毛概」→ 「毛概」；「有没有什么好书读一下」→ 空。
 * 本地检索与在线检索**共用**这一层：两边拿到的是同一个干净的查询词，
 * 不然本地查「毛概」、在线查「一本毛概」，永远对不上。
 */
export function cleanQueryTerms(input: string): string {
  return stripFillers(input.trim());
}

/**
 * 外链兜底专用：从长句里抠出最短的实质检索词。
 *
 * 与 queryTerms 的区别：这里是「最后一步」，宁可略微激进也不许把整句
 * 塞进豆瓣搜索框——「我刚学完高等数学2，但是我想继续专研下去…」
 * 搜出去必然 0 结果，等于把系统自己的失败转嫁给用户。
 * 只用于外链文案，**不参与本地检索**，所以不会污染 queryTerms 的确定性。
 */
const OUTSIDE_SPLIT = /[，。？！；,?!;]|但是|不过|然后|接下来|之后|我想|帮我|请问/g;
const OUTSIDE_LEAD = /^(?:我|刚|已经|曾|之前|现在|最近|刚学完|学完|看完|读过|学过|听说|想|要|在|准备|打算|继续|该|请|给我)+/;

export function outsideSearchTerm(input: string): string {
  const first = queryTerms(input)[0] ?? input.trim();
  if (first.length <= 18 && !OUTSIDE_SPLIT.test(first)) return first;
  OUTSIDE_SPLIT.lastIndex = 0;
  const parts = first
    .split(OUTSIDE_SPLIT)
    .map((s) => stripFillers(s))
    .map((s) => s.replace(OUTSIDE_LEAD, '').replace(/^[的了过呀吗呢]+/, '').trim())
    .filter((s) => s.length >= 2 && s.length <= 24);
  if (parts.length === 0) return first.slice(0, 24);
  // 带数字的段优先（「高等数学2」这种学科名），否则取最短的一段
  return parts.find((s) => /\d/.test(s)) ?? parts.reduce((a, b) => (b.length < a.length ? b : a));
}

/** 正则第 1 个捕获组：match 成功但 TS 层面仍可能 undefined，统一兜成空串 */
function group1(m: RegExpMatchArray): string {
  return m[1] ?? '';
}

/** 全部字段皆空 → 输入是纯闲聊，界面应引导用户给出主题，而不是瞎搜 */
export function isVague(q: BookQuery): boolean {
  return (
    (q.keywords === undefined || q.keywords.length === 0) &&
    (q.title === undefined || q.title.length === 0) &&
    (q.author === undefined || q.author.length === 0) &&
    (q.isbn === undefined || q.isbn.length === 0) &&
    (q.subject === undefined || q.subject.length === 0)
  );
}

export function parseBookQuery(input: string): BookQuery {
  let rest = input.trim();
  if (rest.length === 0) return {};

  const isbn = extractIsbn(rest);
  if (isbn !== null) {
    rest = rest.replace(ISBN_CANDIDATE, ' ');
  }

  const title = extractTitle(rest);
  if (title !== null) rest = title.rest;

  // 主题必须在作者之前：否则「亲子沟通方面的书」会被「X 的书」尾缀
  // 抢成作者=「亲子沟通方面」。主题词表能识别的先挖掉，剩下才轮到作者。
  const subject = extractSubject(rest);
  if (subject !== null) rest = subject.rest;

  const author = extractAuthor(rest);
  if (author !== null) rest = author.rest;

  const keywords = stripFillers(rest);
  return {
    ...(isbn !== null ? { isbn } : {}),
    ...(title !== null ? { title: title.title.trim() } : {}),
    ...(subject !== null ? { subject: subject.subject.trim() } : {}),
    ...(author !== null ? { author: author.author.trim() } : {}),
    ...(keywords.length > 0 ? { keywords } : {}),
  };
}

/**
 * 拆出一份「检索词清单」：本地主题检索与精确检索共用的词面来源。
 *
 * 为什么整句清洗结果不够用：「推荐一本王阳明的书」清洗完是「王阳明的书」，
 * 带着尾巴整串去子串匹配，作者字段 `includes('王阳明的书')` 永远不中。
 * 必须把结构化拆解出的书名 / 作者 / 主题单独列进来。顺序即优先级：
 * 越靠前越接近用户原话；每个词再剥一次「的书 / 书籍 / 书单」尾巴。
 */
export function queryTerms(input: string): string[] {
  const out: string[] = [];
  const push = (t: string | undefined): void => {
    const v = (t ?? '').trim();
    if (v.length < 2 || out.includes(v)) return;
    out.push(v);
    const stripped = v.replace(/^(.+?)(?:的书(?:单|籍)?)$/, '$1');
    if (stripped.length >= 2 && !out.includes(stripped)) out.push(stripped);
  };
  push(cleanQueryTerms(input));
  const q = parseBookQuery(input);
  push(q.title);
  push(q.author);
  push(q.subject);
  return out;
}
