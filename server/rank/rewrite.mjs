/**
 * 查询改写：把「用户的话」变成「能检索到书的词」。
 *
 * 这一层治的是这一类查询的根：「给我一本8岁小孩读的书」。
 *
 * 为什么光靠剥壳不够：剥完壳是「8岁小孩」，豆瓣按书名匹配，
 * 真实书名是《童书是童书》《小熊宝宝绘本》《儿童文学的乐趣》——
 * 它们说的是同一件事，但**没有一个字**跟「8岁小孩」重合。
 * 用户描述的是「给谁看」（受众），书名写的是「讲什么」（题材）。
 * 这中间差一步翻译：受众 → 题材。
 *
 * 两类改写，各有各的位置：
 * 1. 本地词典（这一文件）：受众词 → 题材词，有限枚举，零成本、零延迟。
 *    免费档与增强档都用它；精准档在模型失败时也退回它。
 * 2. 模型改写（rewrite-llm.mjs）：精准档用用户的 key，处理词典没收的长尾话术，
 *    并做意图分流——「我拉屎出血了怎么办」不是找书，不该硬凑一份书单。
 *
 * 词典的收录标准沿用 semantics.mjs：扩展词必须**真的出现在书名里**。
 * 「8岁小孩 → 儿童教育」不收（检索不到具体书），
 * 「8岁小孩 → 绘本/童书/儿童文学」收（实测这些词在豆瓣有真实结果）。
 */

import { normalize } from './rules.mjs';

/**
 * 受众 → 题材词。键是用户口语里描述「给谁看」的说法，值是书名里真会出现的题材词。
 *
 * 每条都经过实测（2026-12-08，豆瓣移动版检索页）：
 * - 小孩 → 绘本（《小熊宝宝绘本》）、童书（《童书非童书》）、儿童文学（《儿童文学的乐趣》）
 * - 孕妇 → 怀孕（《怀孕圣经》《西尔斯怀孕百科》）、孕期、胎教
 * - 老人 → 养生（《中医养生》）、老年（老年读物）；**不含「老人」本身**
 *
 * 最后一条尤其要紧：搜「老人」会出《老人与海》《疯癫老人日记》——
 * 那些书里「老人」是主角，不是给老人看的书。受众词必须从检索式里**换掉**，
 * 不能只追加同义词。
 */
export const AUDIENCE_DICTIONARY = {
  小孩: ['绘本', '童书', '儿童文学'],
  孩子: ['绘本', '童书', '儿童文学'],
  儿童: ['绘本', '童书', '儿童文学'],
  幼儿: ['绘本', '童书'],
  宝宝: ['绘本', '童书'],
  学生: ['教辅', '教材'],
  小学生: ['儿童文学', '绘本'],
  初中生: ['教辅', '中学'],
  孕妇: ['怀孕', '孕期', '胎教'],
  产妇: ['产后', '月子'],
  老人: ['养生', '老年', '保健'],
  老年人: ['养生', '老年', '保健'],
  长辈: ['养生', '保健'],
  病人: ['康复', '护理'],
  新手妈妈: ['育儿', '母乳喂养'],
  新手爸爸: ['育儿', '胎教'],
};

/** 年龄段说法：「8岁小孩」「三岁的孩子」——数字本身不是题材，但能佐证受众 */
const AGE_RE = /(\d+|[一二三四五六七八九十]+)\s*(岁|周岁|个月)/;

/**
 * 找出命中了哪些受众词。返回按长度降序——「新手妈妈」要先于「妈妈」「孩子」匹配，
 * 否则短键截胡会把「新手」这个限定丢掉。
 */
export function audienceKeys(core) {
  const s = normalize(core);
  return Object.keys(AUDIENCE_DICTIONARY)
    .filter((k) => s.includes(normalize(k)))
    .sort((a, b) => b.length - a.length);
}

/**
 * 本地改写：受众 → 题材词。
 *
 * 返回：
 * - `terms`：拿去打上游的检索式。受众词命中时**只**给题材词——留着原词就是
 *   《老人与海》混进来的入口；没命中就返回空数组，由调用方按原词检索。
 * - `extras`：原话里没有的词，排序时给语义加分用（与 semantics 的同名概念一致）。
 * - `via`：命中的受众词，用来在界面上如实说「按「小孩→绘本」找的」。
 */
export function localRewrite(core) {
  const s = normalize(core);
  const keys = audienceKeys(s);
  if (keys.length === 0) return { terms: [], extras: [], via: [] };

  const terms = [];
  const extras = [];
  const via = [];
  // 长键优先处理，且被长键覆盖的短键不再单独记一次
  let consumed = s;

  for (const key of keys) {
    const nk = normalize(key);
    if (!consumed.includes(nk)) continue;
    via.push(key);
    consumed = consumed.replace(nk, '');
    if (!s.includes(nk)) extras.push(nk);
    for (const alt of AUDIENCE_DICTIONARY[key] ?? []) {
      const na = normalize(alt);
      if (na.length === 0) continue;
      if (!terms.includes(na)) terms.push(na);
      if (!s.includes(na) && !extras.includes(na)) extras.push(na);
    }
  }

  return { terms: terms.slice(0, 3), extras: extras.slice(0, 3), via };
}

/**
 * 本地意图识别：只拦**明确不是找书**的高置信度句式，其余一律按找书处理。
 *
 * 为什么保守：把「减肥Capsule怎么吃」误判成非找书，用户就少了一次本来能找
 * 到书的机会。本地规则只认「问身体出了什么毛病该怎么办」这种找书产品答不了
 * 也不该答的话——这类话送进检索也只会得到《不存在的骑士》式噪声。
 * 更细的长尾交给精准档的模型分流。
 */
const MEDICAL_RE = /(怎么办|怎么回事|什么原因|要紧吗|严重吗|该不该|需不需要|吃什么药|看哪个科)/;
// 注意「失眠」不在列：它既是症状也是常见书籍主题（词典里有《失眠》），
// 「失眠怎么办」在这个找书产品里应该给出书，而不是回一句「这不是找书」。
const BODY_RE = /(拉屎|大便|出血|便血|头疼|头痛|肚子疼|胃疼|发烧|咳嗽|胸闷|心慌|呕吐|腰疼|牙疼|流血|尿血|头晕)/;

export function looksLikeMedicalQuestion(text) {
  const s = normalize(text);
  return MEDICAL_RE.test(s) && BODY_RE.test(s);
}

/**
 * 把改写结果并进现有的检索词列表。
 *
 * 受众词命中时，**原核心词不再单独检索**——留着它就是用《老人与海》污染
 * 「给老人看的书」。没命中时维持原样，不改变原有行为。
 */
export function rewriteLookups(core, rewrite) {
  const base = String(core ?? '').trim();
  if (rewrite === null || rewrite === undefined || !Array.isArray(rewrite.terms) || rewrite.terms.length === 0) {
    return base.length >= 2 ? [base] : [];
  }
  return rewrite.terms.slice(0, 3);
}
