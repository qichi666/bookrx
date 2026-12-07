/**
 * 路径图的「语义口径」：判边脚本、修复脚本与校验器共用同一份规则。
 *
 * 为什么单独抽一个文件：判定「这条边说不说自洽」的规则一旦有两份，迟早分叉——
 * 判边的说「同级算合法」，校验的说「同级必须配 same-level」，于是每次重新生成图
 * 都要人肉对一遍。这里让两边 import 同一份规则，改一次两边同时生效。
 *
 * 背景：2026-12 之前，跑学科类目（--clc）时脚本用了一套「禁用 same-level」的
 * 提示词，模型于是把「其实是同级教材」的书对硬标成 next，同时在理由里如实写
 * 「同级教材…」——理由和标签互相打脸。本文件把「理由说了什么」和「标签是什么」
 * 之间的关系写成可执行规则：判边时先对齐，校验时再复查。
 *
 * 口径只有一条：**理由是事实，标签是索引**。理由说同级，标签就得是 same-level；
 * 理由说「先学 A 再学 B」，标签就必须是推进关系。两者冲突时以理由为准。
 */

/** 图里允许的三种关系 */
export const KINDS = ['next', 'prereq', 'same-level'];
/** 有先后顺序的关系：from 在前、to 在后 */
export const SEQUENTIAL_KINDS = ['next', 'prereq'];
/** 置信度下限：低于此值不写进图 */
export const MIN_CONFIDENCE = 0.6;

/**
 * 硬性同级措辞：出现即断言「两本是同一层 / 可互相替代」。
 *
 * 只收**语义上就是同层断言**的词。判据不是「出现频率高不高」，而是
 * 「这个词有没有可能出现在推进型理由里」：
 *  「同级」「可互相替代」「可互换」不会——它们描述的是两本书的关系本身，
 * 不是阅读顺序。所以哪怕理由后半段写了「读完A打基础后再读B深化」，
 * 硬词依然算数：模型嘴上说同级，那就是同级。
 *
 * 「可替换 / 可互换 / 平行」是 2026-12 用新提示词重判时补进去的：
 * 新模型不再用「同级」二字，改说「可互相替代」「是平行的同级入门书」，
 * 词表不跟着扩，这些真同层边会被当成「没有依据」而丢掉。
 */
export const STRONG_SAME_LEVEL = [
  '同级', '同层次', '同一层次', '可互相替代', '互相替代', '互为替代', '并行',
  '可替换', '互相替换', '可互换', '平行',
];

/**
 * 半强同级措辞：只描述「难度/水平接近」，本身不否定先后。
 *
 * 「水平相近」和「姊妹篇」都能和推进语义并存：模型写「水平相近，读完前者再读
 * 后者可作进阶参考」时，它自己也没说清是替代还是顺序。所以这一档要求理由里
 * **不能出现推进信号词**——出现了就按推进处理。
 */
export const BORDERLINE_SAME_LEVEL = [
  '同一水平', '同等水平', '水平相近', '难度相当', '同一难度', '姊妹篇',
];

/**
 * 弱同级措辞：推进型理由里也常见，单独出现不作数。
 *
 * 例：「读完A再读B可巩固理解」是正常推进理由里的「巩固」；
 * 而「两本入门教材，读完A再读B来巩固」里的「巩固」在描述同层替代。
 * 所以弱词必须搭配两项旁证才成立——理由里没有推进信号词，且两本书「长得像」
 * （标题同族）。旁证就是「两本书长得像」（标题同族）。
 *
 * 「同为/均为…教材」也放在这一档：「同为塞奇威克系列」是同一丛书的不同版次
 * （推进关系），「两本均为离散数学入门教材」才是同层，得靠标题同族来分辨。
 */
export const WEAK_SAME_LEVEL = [
  '巩固', '对照', '替代',
  /同为.{0,20}(教材|书|读物|入门教材)/,
  /均为.{0,20}(教材|书|读物|入门教材)/,
  /都是.{0,20}(教材|书|读物)/,
];

/**
 * 推进信号词：理由里出现这些词，说明模型在说「先后 / 深入」，不是在说「同层替代」。
 *
 * 这一档是整个文件里最吃真实数据的地方。2026-12 用 39 条真实边回放校准过：
 * 加上这一 veto 之后，误伤从 5 条降到 0——「读完A再读B来巩固」「同为C++教材，
 * 可衔接…拓展视角」这类理由不再被误判成同层，而 8 条真矛盾（理由明写「同级」）
 * 一条没漏。
 */
export const PROGRESSION_WORDS = [
  '进阶', '深入', '进一步', '之后', '后续', '衔接', '拓展', '深化', '补强',
  '打基础', '入门后', '继续学习', '接着', '先读', '再读', '下一本', '下一步',
];

/**
 * 配套册标志词。
 *
 * 「《算法导论》的姊妹篇《算法导论习题解答》」——同系列，但习题册不是
 * 「同层的另一本教材」，它是主书的配套；「教材 → 配套习题册」是推进关系。
 * 理由或书名里出现这些词时，「姊妹篇」作废，同族判定也不成立。
 */
export const COMPANION_WORDS = ['习题', '解答', '答案', '题解', '解析', '配套', '实验'];

/** 同层边在整张图里的占比上限：超过就说明图退化成「互相替代」，没有推进关系了 */
export const SAME_LEVEL_MAX_SHARE = 0.5;
/** 单本书最多挂几个同层替代：防止某本书成了替代品集散地 */
export const SAME_LEVEL_MAX_PER_NODE = 4;

function hits(text, list) {
  const s = String(text ?? '');
  if (!s) return [];
  const out = [];
  for (const item of list) {
    if (item instanceof RegExp) {
      if (item.test(s)) out.push(String(item));
    } else if (s.includes(item)) out.push(item);
  }
  return out;
}

/** 理由里的推进信号词 */
export function progressionHits(rationale) {
  return hits(rationale, PROGRESSION_WORDS);
}

/** 理由里有没有硬性同级措辞 */
export function strongSameLevel(rationale) {
  return hits(rationale, STRONG_SAME_LEVEL);
}

/**
 * 理由里有没有需要旁证的同级措辞（半强 + 弱）。
 *
 * 「姊妹篇」在「习题册 / 配套册」语境里要作废——那不是同层替代，是配套。
 */
export function weakSameLevel(rationale) {
  const s = String(rationale ?? '');
  const companion = COMPANION_WORDS.some((w) => s.includes(w));
  return [...hits(s, BORDERLINE_SAME_LEVEL), ...hits(s, WEAK_SAME_LEVEL)]
    .filter((w) => !(companion && w === '姊妹篇'));
}

/**
 * 两本书「长得像」吗：标题归一后一方包含另一方。
 *
 * 只看标题不看作者——作者相同的两本不同教材（严蔚敏 / 殷人昆）恰恰是
 * 最容易被误判成「同一个人写的所以同级」的一类。
 */
export function titlePeerLike(a, b) {
  const s = String(a ?? ''), t = String(b ?? '');
  // 教材与它的配套册不是同族：「数据结构」与「数据结构习题与解答」
  if (COMPANION_WORDS.some((w) => s.includes(w) || t.includes(w))) return false;
  const norm = (x) => String(x ?? '')
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/第[0-9一二三四五六七八九十]+版/g, '')
    .replace(/[\s·・:：,，.。、_\-—]/g, '')
    .toLowerCase();
  const x = norm(a), y = norm(b);
  if (!x || !y) return false;
  const shorter = x.length <= y.length ? x : y;
  const longer = x.length <= y.length ? y : x;
  if (shorter.length < 3) return false;
  return longer.includes(shorter);
}

/**
 * 这条理由是不是在断言「同层」？
 *
 * 三档判定：
 *  ① 硬词（同级 / 可互相替代）→ 直接算数，不看后半句；
 *  ② 半强词（水平相近 / 姊妹篇）→ 理由里没有推进信号才算数；
 *  ③ 弱词（巩固 / 同为…教材）→ 还要两本书标题同族才算数。
 *
 * 这一档的取舍决定了校验器的误伤率，是整个文件里最需要拿真实数据校准的一处。
 */
export function claimsSameLevel(rationale, titleA = '', titleB = '') {
  const s = String(rationale ?? '');
  const progression = progressionHits(s);
  const strong = strongSameLevel(s);
  if (strong.length > 0) return { claimed: true, tier: 'strong', words: strong, progression };
  const companion = COMPANION_WORDS.some((w) => s.includes(w));
  const borderline = hits(s, BORDERLINE_SAME_LEVEL)
    .filter((w) => !(companion && w === '姊妹篇'));
  if (borderline.length > 0 && progression.length === 0) {
    return { claimed: true, tier: 'borderline', words: borderline, progression };
  }
  const weak = hits(s, WEAK_SAME_LEVEL).filter((w) => !(companion && w === '姊妹篇'));
  if (weak.length > 0 && progression.length === 0 && titlePeerLike(titleA, titleB)) {
    return { claimed: true, tier: 'weak', words: weak, progression };
  }
  return { claimed: false, tier: 'none', words: [...borderline, ...weak], progression };
}

/**
 * 理由与标签冲突时以理由为准。
 *
 * 两个方向都要对齐：
 *  ① 标签说 next/prereq，理由却在断言同层 → 翻成 same-level
 *     （这是当初「禁用 same-level」留下的历史债）；
 *  ② 标签说 same-level，理由却不自证 → 翻回 next；
 *     若理由连推进信号都没有，说明这条边没有任何依据，返回空串由调用方丢弃。
 */
export function reconcileKind(kind, rationale, titleA = '', titleB = '') {
  const k = String(kind ?? '');
  const claim = claimsSameLevel(rationale, titleA, titleB);
  if (k === 'next' || k === 'prereq') return claim.claimed ? 'same-level' : k;
  if (k === 'same-level') {
    if (claim.claimed) return 'same-level';
    return claim.progression.length > 0 ? 'next' : '';
  }
  return k;
}

/**
 * 同层边必须自证：理由里得有「同层 / 可替代」的意思，
 * 否则这一条只是模型随口贴的标签，丢掉。
 */
export function sameLevelJustified(rationale, titleA = '', titleB = '') {
  return claimsSameLevel(rationale, titleA, titleB).claimed;
}

/**
 * 找出「理由自陈同级、标签却是推进关系」的边。
 *
 * @param edges 图里的边
 * @param titleOf (id) => 书名，用来判断两本是不是同族
 * @returns [{ index, from, to, kind, rationale, tier, words, reason }]
 */
export function findContradictions(edges, titleOf = () => '') {
  const out = [];
  const list = Array.isArray(edges) ? edges : [];
  for (let i = 0; i < list.length; i += 1) {
    const e = list[i] || {};
    const kind = String(e.kind ?? '');
    if (kind !== 'next' && kind !== 'prereq') continue;
    const rationale = String(e.rationale ?? '');
    const claim = claimsSameLevel(rationale, titleOf(e.from), titleOf(e.to));
    if (!claim.claimed) continue;
    out.push({
      index: i, from: String(e.from ?? ''), to: String(e.to ?? ''), kind,
      rationale, tier: claim.tier, words: claim.words,
      reason: '理由自陈同级（' + claim.words.join('、') + '），标签却是 ' + kind,
    });
  }
  return out;
}

/**
 * 同一对书只允许一种关系。
 *
 * 同层边是**无向**关系：谁先谁后没有意义，所以判边去重按 id 排序算键；
 * 但存进图里仍保留模型给的方向，方便理由读起来通顺，运行时按无向处理。
 * 推进关系是有向的，但同一对书也不该同时挂 next 和 prereq 两种说法。
 */
export function pairKeyOf(edge) {
  const a = String(edge?.from ?? ''), b = String(edge?.to ?? '');
  return a <= b ? a + '|' + b : b + '|' + a;
}

/** 每本书挂了多少条同层边 */
export function sameLevelDegree(edges) {
  const map = new Map();
  for (const e of Array.isArray(edges) ? edges : []) {
    if (String(e?.kind ?? '') !== 'same-level') continue;
    for (const id of [String(e.from ?? ''), String(e.to ?? '')]) {
      map.set(id, (map.get(id) || 0) + 1);
    }
  }
  return map;
}

/**
 * 同层配额：同层边不能挤掉推进关系。
 *
 * 两道闸：
 *  ① 每本书最多挂 SAME_LEVEL_MAX_PER_NODE 个同层替代（置信度高的先留）；
 *  ② 同层边占比不超过 SAME_LEVEL_MAX_SHARE（超了从置信度最低的删起）。
 *
 * 这正是当年「跑学科类目就禁掉 same-level」想达到的目的——只是不再靠禁止模型
 * 输出，而是靠配额回收。这样「确实是同级教材」的书对能留下来，
 * 又不会让整张图退化成互相替代。
 */
export function applySameLevelQuota(edges, opts = {}) {
  const maxShare = typeof opts.maxShare === 'number' ? opts.maxShare : SAME_LEVEL_MAX_SHARE;
  const maxPerNode = typeof opts.maxPerNode === 'number' ? opts.maxPerNode : SAME_LEVEL_MAX_PER_NODE;
  const list = Array.isArray(edges) ? edges.slice() : [];
  const peers = list.filter((e) => e.kind === 'same-level');
  if (peers.length === 0) return { edges: list, dropped: [] };

  const rank = (e) => (typeof e.confidence === 'number' ? e.confidence : 0);
  const ordered = peers.slice().sort((a, b) => rank(b) - rank(a));
  const degree = new Map();
  const accepted = new Set();
  for (const e of ordered) {
    const dFrom = degree.get(e.from) || 0;
    const dTo = degree.get(e.to) || 0;
    if (dFrom >= maxPerNode || dTo >= maxPerNode) continue;
    accepted.add(e);
    degree.set(e.from, dFrom + 1);
    degree.set(e.to, dTo + 1);
  }
  let kept = [...accepted];
  const cap = Math.floor(list.length * maxShare);
  while (kept.length > cap && kept.length > 0) {
    const victim = kept.slice().sort((a, b) => rank(a) - rank(b))[0];
    kept = kept.filter((e) => e !== victim);
  }
  const dropped = peers.filter((e) => !kept.includes(e));
  return { edges: list.filter((e) => e.kind !== 'same-level' || kept.includes(e)), dropped };
}

/** 同层边占比，给校验器和脚本的日志用 */
export function sameLevelShare(edges) {
  const list = Array.isArray(edges) ? edges : [];
  if (list.length === 0) return 0;
  return list.filter((e) => e.kind === 'same-level').length / list.length;
}

/**
 * 按当前口径把一批原始边收拾干净：标签对齐、去重、拆环、过配额。
 *
 * 判边脚本与修复脚本都走这一条路，避免两边各自实现一遍「怎么算干净」。
 *
 * @param edges 原始边（标签可能与理由冲突）
 * @param titleOf (id) => 书名
 * @returns { edges, stats, dropped }
 */
export function applySemantics(edges, titleOf = () => '') {
  const list = Array.isArray(edges) ? edges : [];
  const stats = { reconciled: 0, unjustified: 0, deduped: 0, cyclic: 0, quotaDropped: 0 };
  const best = new Map();
  for (const e of list) {
    const from = String(e.from ?? ''), to = String(e.to ?? '');
    const rationale = String(e.rationale ?? '').trim();
    if (!from || !to || from === to) continue;
    const conf = Number(e.confidence);
    if (!Number.isFinite(conf) || conf < MIN_CONFIDENCE || conf > 1) continue;
    if (!KINDS.includes(String(e.kind ?? ''))) continue;
    if (!rationale) continue;
    const kind = reconcileKind(String(e.kind), rationale, titleOf(from), titleOf(to));
    if (!kind) { stats.unjustified += 1; continue; }
    if (kind !== String(e.kind)) stats.reconciled += 1;
    const rec = { ...e, from, to, kind, rationale, confidence: Math.round(conf * 1000) / 1000 };
    const key = pairKeyOf(rec);
    const prev = best.get(key);
    const better = !prev || rec.confidence > prev.confidence
      || (rec.confidence === prev.confidence && rec.kind !== 'same-level' && prev.kind === 'same-level');
    if (better) {
      if (prev) stats.deduped += 1;
      best.set(key, rec);
    } else {
      stats.deduped += 1;
    }
  }
  const ordered = [...best.values()].sort((a, b) =>
    b.confidence - a.confidence || a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  const adj = new Map();
  const kept = [];
  for (const e of ordered) {
    // 同层边无方向，不参与有向环检测
    if (e.kind !== 'same-level') {
      const stack = [e.to];
      const seen = new Set();
      let cyclic = false;
      while (stack.length && !cyclic) {
        const n = stack.pop();
        if (n === e.from) cyclic = true;
        if (seen.has(n)) continue;
        seen.add(n);
        for (const m of adj.get(n) || []) stack.push(m);
      }
      if (cyclic) { stats.cyclic += 1; continue; }
      if (!adj.has(e.from)) adj.set(e.from, []);
      adj.get(e.from).push(e.to);
    }
    kept.push(e);
  }
  const quota = applySameLevelQuota(kept);
  stats.quotaDropped = quota.dropped.length;
  return { edges: quota.edges, stats, dropped: quota.dropped };
}
