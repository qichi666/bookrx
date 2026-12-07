/**
 * 语义扩展：把用户的话拆成「意图块」，再把每个块扩成几个能真正检索到的词。
 *
 * 这一层是「增强档」的发动机。它不是模型、不是向量、不下载任何东西——
 * 只是一张人工维护的近义词表加一段切块逻辑。为什么要它：
 *
 * 豆瓣检索是**按书名匹配**的。用户打「学车考驾照要看什么书」，整句送过去
 * 只会匹配到标题含「学车考驾照」的书（几乎没有）。剥完问句剩下「学车考驾照」，
 * 直接拿去搜也只匹配到含这一整串的书。真正的书名是《考驾照一本通》
 * 《学车手册》——它们**说的是同一件事，但不是同一串字**。
 *
 * 所以这里做两件事：
 * ① **切块**：把核心词按词典键切开（「学车考驾照」→ 学车 + 考驾照）；
 * ② **扩词**：每个块换成一组同义说法（学车 → 驾照、驾驶），多路检索后合并。
 *
 * 为什么不用模型来做这件事：模型要联网、要钱、要等，而这件事是**有限枚举**
 * ——常见的口语说法就那么几百个，词典比模型更快也更可控。词典没收录的词，
 * 就老老实实按字面排，不假装懂你。
 *
 * 收录标准（三条都要过）：
 * ① 用户真的会这么打（不是「上位词→下位词」的学术分类）；
 * ② 扩展词**真的会出现在书名里**（否则检索不到，等于没扩）；
 * ③ 扩展词与原词的语义关系是确定的，不是「沾边」。
 */

import { normalize } from './rules.mjs';

/**
 * 近义词表。
 *
 * 值的第一个元素通常是「被扩展词的近义/上位说法」，后面的更远一些。
 * 只收**一对一也能说清**的关系：学车↔驾照、焦虑↔焦虑症、简历↔求职。
 * 「学车→交通运输」这种上位泛化不进这张表——它检索不到具体的书。
 */
export const SEMANTIC_DICTIONARY = {
  学车: ['驾照', '驾驶'],
  考驾照: ['驾照'],
  驾照: ['驾驶', '交通'],
  驾驶: ['驾照'],
  焦虑: ['焦虑症', '心理'],
  情绪: ['情商', '情绪管理'],
  情商: ['情绪', '人际关系'],
  减肥: ['瘦身', '减脂'],
  瘦身: ['减肥'],
  失眠: ['睡眠'],
  睡眠: ['失眠'],
  理财: ['投资', '基金'],
  投资: ['理财', '基金'],
  副业: ['兼职'],
  兼职: ['副业'],
  简历: ['求职', '面试'],
  求职: ['简历', '面试'],
  面试: ['求职', '简历'],
  考公: ['公务员考试', '申论'],
  考研: ['研究生'],
  沟通: ['表达', '非暴力沟通'],
  表达: ['沟通', '演讲'],
  演讲: ['表达', '口才'],
  时间管理: ['效率'],
  效率: ['时间管理'],
  写作: ['文案'],
  文案: ['写作'],
  拖延: ['拖延症'],
  自律: ['习惯'],
  习惯: ['养成', '自律'],
  原生家庭: ['家庭'],
  亲密关系: ['恋爱', '婚姻'],
  恋爱: ['亲密关系'],
  婚姻: ['亲密关系', '亲密'],
  人际: ['沟通', '人际关系'],
  人际关系: ['沟通', '情商'],
  认知: ['思维', '思考'],
  思维: ['认知', '思考'],
  思考: ['思维', '认知'],
  心理: ['心理学', '情绪'],
  心理学: ['心理'],
  记忆: ['记忆术'],
  婚姻观: ['婚姻'],
  自由: ['自由主义'],
  极简: ['极简主义'],
  冥想: ['正念'],
  正念: ['冥想'],
};

/** 扩展词最多取几条：再多就是往豆瓣身上压请求，不划算 */
export const MAX_TERMS = 3;
/** 长键优先：先匹配「考驾照」再匹配「驾照」，避免被短键截胡 */
export function dictionaryKeys(text) {
  const s = normalize(text);
  return Object.keys(SEMANTIC_DICTIONARY)
    .filter((k) => s.includes(normalize(k)))
    .sort((a, b) => b.length - a.length);
}

/**
 * 把核心词切成「词典块 + 字面块」。
 *
 * 切法是贪心最长匹配：走到某个位置时，先看有没有词典键在这里开头。
 * 没命中的字就攒进字面块——字面块里可能混着没收录的说法，那部分仍然按
 * 字面检索，不假装它有语义。
 */
export function splitBlocks(core) {
  const s = normalize(core);
  const keys = dictionaryKeys(s);
  const blocks = [];
  let literal = '';
  let i = 0;

  const flushLiteral = () => {
    if (literal.length > 0) {
      blocks.push({ kind: 'literal', text: literal });
      literal = '';
    }
  };

  while (i < s.length) {
    const hit = keys.find((k) => s.startsWith(normalize(k), i));
    if (hit !== undefined) {
      flushLiteral();
      blocks.push({ kind: 'dict', text: hit, key: hit });
      i += normalize(hit).length;
      continue;
    }
    literal += s[i];
    i += 1;
  }
  flushLiteral();
  return blocks;
}

/**
 * 展开成检索词。
 *
 * 返回三样东西：
 * - `terms`：拿去打上游的检索式（已去重、已限量）
 * - `extras`：原句里没有、只有扩出来才有的词——**排序时只有这些算「语义加分」**
 * - `via`：命中的词典键，用来在界面上如实说明「按什么扩的」
 *
 * 为什么把 extras 单独拎出来：原句里本来就有的词，字面匹配已经算过分了，
 * 再加一次就是重复计分。语义加分只该给「扩出来才得到的信息」。
 *
 * 一个词典都没命中时，terms 就是原核心词本身——增强档此时与免费档的
 * 检索完全一样（只是缓存键不同）。这是有意的：没有扩展就没有扩展，
 * 不该为了「看起来更聪明」而多打一次上游。
 */
export function expandQuery(core) {
  const s = normalize(core);
  const blocks = splitBlocks(s);
  const dictBlocks = blocks.filter((b) => b.kind === 'dict');

  if (dictBlocks.length === 0) {
    return { terms: s.length >= 2 ? [s] : [], extras: [], via: [] };
  }

  const terms = [];
  const extras = [];
  const via = [];

  const pushTerm = (t) => {
    const n = normalize(t);
    if (n.length >= 2 && !terms.includes(n)) terms.push(n);
  };

  for (const b of blocks) {
    if (b.kind === 'dict') {
      via.push(b.key);
      // 块本身先入列：它多半就是书名（「学车手册」）
      pushTerm(b.key);
      for (const alt of SEMANTIC_DICTIONARY[b.key] ?? []) {
        const n = normalize(alt);
        if (n.length === 0) continue;
        // 与原词互相包含的扩展（焦虑→焦虑症）没有新增信息，跳过
        if (n.includes(normalize(b.key)) || normalize(b.key).includes(n)) continue;
        pushTerm(alt);
        if (!s.includes(n) && !extras.includes(n)) extras.push(n);
      }
      continue;
    }
    // 字面块：太短（单字）不拿去检索——豆瓣对单字几乎必返噪声
    pushTerm(b.text);
  }

  return { terms: terms.slice(0, MAX_TERMS), extras: extras.slice(0, MAX_TERMS), via };
}

/**
 * 语义加分：这本书记不记着那些「扩出来」的词。
 *
 * 只看书名与作者——它们是书目事实里最硬的部分（标签抓不到、简介抓不到，
 * 也不该在这一档靠猜）。命中就给分并给一句人话。
 */
export function semanticHit(book, extras) {
  if (extras.length === 0) return null;
  const hay = normalize(`${book.title ?? ''} ${(book.authors ?? []).join(' ')}`);
  for (const e of extras) {
    if (e.length >= 2 && hay.includes(e)) return e;
  }
  return null;
}
