/**
 * 规则排序（免费档）。
 *
 * 为什么免费档也值得认真排：豆瓣返回的顺序是它自己的相关度，里面混着
 * 丛书页、不同版本、同名的外文书。用户真正要的是「我要的那本」。
 * 这里只用**可解释的信号**——书名匹配、作者匹配、评分、评价人数、
 * 出版年——每条都能在界面上写成一句人话，让用户知道为什么它排第一。
 *
 * 不做什么：不猜意图、不做语义扩展。语义留给「精准档」的模型，
 * 免费档宁可老实按证据排，也不假装懂你。
 */

const PUNCT_RE = /[\s《》「」『』〈〉()（）\[\]【】:：,，.。!！?？;；'"“”‘’·—\-/\\|]/g;

/** 归一化：去空白与标点、统一小写。中文不做分词，靠字面与二元组 */
export function normalize(text) {
  return String(text ?? '').toLowerCase().replace(PUNCT_RE, '');
}

/**
 * 去掉问句外壳，留下「要找的东西」。
 *
 * 这一步不只是为了排序好看：豆瓣的检索是**按书名匹配**的，把整句
 * 「余华有什么书」原样送过去，它只会返回标题里带「有什么书」的书
 * （实测：绘本有什么了不起 / 书包里面有什么）。所以网关必须先用
 * 这里的结果去查上游，再用原句来排序。
 */
export function coreQuery(text) {
  let out = String(text ?? '').trim();

  /**
   * 先剥头部套话：用户说「给我一本8岁小孩读的书」，真正要找的是「8岁小孩」。
   * 只剥**请求动作**，不碰名词——「老人与海」开头的「老人」是书名的一部分，
   * 绝不能当套话去掉。所以这里只认一整串固定说法，不做单字删除。
   *
   * 为什么必须剥：豆瓣按书名匹配，「给我一本8岁小孩」整串送过去 total=0，
   * 剥成「8岁小孩」再搜 total=740（实测 2026-12-08）。这不是排序问题，
   * 是检索词本身就搜不出东西——不剥头，后面再聪明也无米下锅。
   */
  const heads = [
    '给我推荐一本', '给我推荐几本', '帮我推荐一本', '帮我推荐几本',
    '推荐一本', '推荐几本', '给我找一本', '帮我找一本',
    '给我一本', '给我几本', '帮我一本', '来一本',
    '求一本', '求几本', '求推荐',
    '我想看一本', '我想读一本', '想找一本', '找一本',
    '请给我', '帮我找', '给我找', '推荐一下', '我想看', '我想读',
  ];
  for (const h of heads) {
    if (out.startsWith(h) && out.length > h.length + 1) {
      out = out.slice(h.length).trim();
      break;
    }
  }

  const tails = [
    '这本书怎么样', '这本书讲什么', '值得看吗', '好看吗', '怎么样',
    '有什么书', '有哪些书', '有什么', '有哪些', '的书', '书单',
    '看什么书', '读什么书', '看哪本', '读哪本', '看什么', '读什么',
    '推荐', '书',
  ];
  for (const t of tails) {
    if (out.endsWith(t) && out.length > t.length) {
      out = out.slice(0, -t.length);
      break;
    }
  }
  // 剥完还会剩语气助词（「学车考驾照要看什么书」→「学车考驾照要」）
  out = out.replace(/[要该想请帮给看读学说]+$/, '');
  return out.trim();
}

/** 字符二元组集合：中文按字切，英文按词切（英文用空格分词更稳） */
function bigrams(text) {
  const s = normalize(text);
  const set = new Set();
  if (s.length === 0) return set;
  if (/^[a-z0-9]+$/.test(s)) {
    if (s.length >= 2) set.add(s);
    return set;
  }
  for (let i = 0; i < s.length - 1; i += 1) set.add(s.slice(i, i + 2));
  if (s.length === 1) set.add(s);
  return set;
}

function overlapRatio(querySet, targetSet) {
  if (querySet.size === 0) return 0;
  let hit = 0;
  for (const g of querySet) if (targetSet.has(g)) hit += 1;
  return hit / querySet.size;
}

/** 评分与评价人数：两者都高才算「公认好书」，只有评分没有人数容易被小样本骗 */
function reputation(book) {
  const rating = typeof book.rating === 'number' ? book.rating : 0;
  const count = typeof book.ratingCount === 'number' ? book.ratingCount : 0;
  const byRating = Math.max(0, Math.min(1, (rating - 6) / 4)) * 12; // 6 分以下不给分
  const byCount = Math.min(1, Math.log10(count + 1) / 5.5) * 10; // 30 万人≈满分
  /**
   * 人气分层是必需的：同一本书在豆瓣有几十个版本，新版常常只有几百人评价、
   * 评分还更高（「三体」2022 版 9.3 / 1248 人 vs 2008 版 9.0 / 48 万人）。
   * 纯按分数加权时新版会赢，用户看到的就不是那本「大家说的三体」。
   * 这里给高人气版本一个明确加分，让「公认版本」压过「小众高分版本」。
   */
  const tier = count >= 100000 ? 14 : count >= 30000 ? 9 : count >= 10000 ? 4 : 0;
  return byRating + byCount + tier;
}

/**
 * 给一本书打分，并给出**可展示的证据**。
 * 返回的 `why` 是给用户看的，不是日志：每条都得是能验证的事实。
 *
 * `extras` 是「扩出来才有的词」（见 semantics.mjs）。它们命中时给的是
 * 语义加分——比字面重合度高一档，但比「书名完全对上」低一档：毕竟
 * 「近义说法对得上」不如「书名就是它」那么硬。
 *
 * `authorMode` 是「用户问的就是这个作者」时的作者名。为空时按普通查询排；
 * 不为空时换一套规则，见下面那段注释。
 */
export function scoreCandidate(book, query, extras = [], authorMode = null) {
  const q = normalize(coreQuery(query));
  const title = normalize(titleCore(book.title));
  const authors = (book.authors ?? []).map(normalize);
  const why = [];
  let score = 0;

  /**
   * 作者模式下，**书名匹配一律不算分**。
   *
   * 查「余华」时，《余华长篇小说》《余华散文》这些合集的书名里就带着
   * 「余华」两个字，按普通查询会拿到「书名开头就是它」的 +80——结果合集
   * 压过了《活着》。用户问的是「余华有什么书」，不是「哪本书名字里有余华」，
   * 所以书名这层信号在作者模式下必须闭嘴，只剩「谁写的」和「口碑」说话。
   */
  if (authorMode === null) {
    if (q.length > 0 && title === q) {
      score += 120;
      why.push('书名完全对上');
    } else if (q.length > 1 && title.startsWith(q)) {
      score += 80;
      why.push('书名开头就是它');
    } else if (q.length > 1 && title.includes(q)) {
      score += 65;
      why.push('书名里有这几个字');
    } else if (title.length > 1 && q.includes(title)) {
      score += 55;
      why.push('书名出现在你的问题里');
    }
  }

  const authorHit = authors.some((a) => a.length > 0 && (a === q || a.includes(q) || q.includes(a)));
  if (authorHit) {
    // 作者模式下这一条是主信号：它决定「这本是这个人写的」
    score += authorMode === null ? 50 : 60;
    why.push('作者对得上');
  }

  const qGrams = bigrams(coreQuery(query));
  const tGrams = bigrams(`${book.title} ${(book.authors ?? []).join(' ')}`);
  const ratio = overlapRatio(qGrams, tGrams);
  score += ratio * 30;
  if (ratio >= 0.5 && why.length === 0) why.push('字面重合度高');

  const rep = reputation(book);
  score += rep;
  if (typeof book.rating === 'number' && book.rating > 0) {
    const count = typeof book.ratingCount === 'number' ? book.ratingCount : 0;
    const people = count >= 10000 ? `${(count / 10000).toFixed(1)} 万人评价` : `${count} 人评价`;
    why.push(`评分 ${book.rating.toFixed(1)}（${people}）`);
  }

  /**
   * 无人评价的书要明显降权：豆瓣里大量条目评分人数为 0（冷门书、占位条目）。
   * 「失恋」精确命中的是一本 0 人评价的日文小说，而《失恋33天》有 4 万人
   * 评价——精确匹配不该把没人读过的书顶到第一。降 30 分是有意的：它足以
   * 抵消「精确匹配比前缀匹配多出的 40 分」中的大部分，又不至于把新书埋掉。
   */
  if ((book.ratingCount ?? 0) === 0 && (book.rating ?? 0) === 0) score -= 30;

  if (typeof book.year === 'number' && book.year >= new Date().getFullYear() - 3) {
    score += 3;
  }

  /**
   * 语义加分（增强档才有 extras）。
   *
   * 只看书名与作者——它们是书目事实里最硬的部分。这一档不猜标签、不猜简介：
   * 扩展词命中书名是**可验证的事实**，写成理由给用户看也站得住。
   */
  if (extras.length > 0) {
    const hay = normalize(`${book.title ?? ''} ${(book.authors ?? []).join(' ')}`);
    const hit = extras.find((e) => e.length >= 2 && hay.includes(normalize(e)));
    if (hit !== undefined) {
      score += 35;
      why.push(`近义说法对得上：${hit}`);
    }
  }

  return { score, why };
}

/**
 * 主标题：豆瓣把副标题接在冒号后面（`三体 : “地球往事”三部曲之一`）。
 * 匹配时必须先切掉副标题，否则同一本书的「正名版」和「带副标题版」
 * 会被判成两种匹配程度——2008 年初版就是这么被 2022 年重印版挤下去的。
 */
export function titleCore(title) {
  return String(title ?? '').split(/[:：]/)[0].trim();
}

/**
 * 合并同一本书的不同版本。
 *
 * 豆瓣检索「三体」会返回十几个版本（2008 初版、2012 全集、2022 新版…），
 * 全列出来等于让用户在版本之间做无意义的选择。同一「主标题 + 首作者」
 * 只留评价人数最多的那一版——它是大众实际在读的那本。
 *
 * 作者解析失败（空）时不合并：那可能是两本同名但无关的书，宁多勿错。
 */
export function collapseEditions(books) {
  const best = new Map();
  for (const b of books) {
    const author = normalize((b.authors ?? [])[0] ?? '');
    if (author.length === 0) {
      best.set(`solo|${normalize(b.title)}|${b.sourceId}`, b);
      continue;
    }
    const key = `${normalize(titleCore(b.title))}|${author}`;
    const cur = best.get(key);
    if (cur === undefined || (b.ratingCount ?? 0) > (cur.ratingCount ?? 0)) best.set(key, b);
  }
  return [...best.values()];
}

/**
 * 排序：分数 → 评价人数 → sourceId 升序（保证同输入同输出）
 *
 * `extras` 透传给打分函数：增强档把「扩出来的词」带进来，免费档不传。
 * `authorMode` 同理：作者查询时换一套打分规则（书名不算分）。
 */
export function rankByRules(books, query, limit = 10, extras = [], authorMode = null) {
  const scored = collapseEditions(books).map((book) => {
    const { score, why } = scoreCandidate(book, query, extras, authorMode);
    return { ...book, score: Math.round(score * 100) / 100, why };
  });
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const ac = a.ratingCount ?? 0;
    const bc = b.ratingCount ?? 0;
    if (bc !== ac) return bc - ac;
    return String(a.sourceId) < String(b.sourceId) ? -1 : 1;
  });
  return scored.slice(0, limit);
}
