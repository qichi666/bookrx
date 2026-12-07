/**
 * 精准档重排：把「候选书单 + 用户原话」交给模型，让它挑出真正对味的几本，
 * 并给每条写一句「为什么是它」。
 *
 * 三条纪律：
 * 1. **模型只排序，不许造书**：输入是已经检索到的真实条目，输出只能是
 *    这些条目的 id。模型返回不存在的 id 一律丢弃——宁可少给，不许编。
 * 2. **key 只在这一次请求里存在**：不写日志、不落库、不进错误信息。
 * 3. **失败就降级**：超时、限流、返回格式坏掉，都抛给网关，由网关退回
 *    规则排序并如实标注「精准档这次没成功」，不让用户看到空白。
 *
 * 走 OpenAI 兼容协议（GLM / DeepSeek / OpenAI / 通义 都支持），
 * 这样用户填哪家的 key 都能用，不必为每家写适配器。
 */

const MAX_CANDIDATES = 20;

function buildPrompt(query, books) {
  const lines = books.map((b, i) => {
    const meta = [b.authors?.join(' / '), b.publisher, b.year].filter(Boolean).join('，');
    const rating = typeof b.rating === 'number' ? `，评分 ${b.rating}` : '';
    return `${i + 1}. id=${b.sourceId} 《${b.title}》${meta ? `（${meta}${rating}）` : ''}`;
  });

  return [
    '你是中文图书检索的排序助手。用户说了一句话，下面是从豆瓣检索到的候选书。',
    '任务：挑出最多 8 本真正可能满足用户的书，按相关度从高到低排序。',
    '规则：',
    '- 只能从候选里挑，不许新增、不许改名、不许编造 id。',
    '- 如果候选里没有一本对得上，返回空数组。',
    '- 理由必须基于候选里的信息（书名、作者、出版社、评分），一句话，不超过 30 字，不许空话。',
    '- 只输出 JSON 数组，不要解释、不要代码块标记。格式：[{"id":"123","why":"理由"}]',
    '',
    `用户原话：${query}`,
    '候选：',
    ...lines,
  ].join('\n');
}

/** 从模型输出里抠出 JSON 数组：容忍 ```json 包裹、前后废话、全角引号 */
export function parseRerankOutput(text) {
  const raw = String(text ?? '');
  const start = raw.indexOf('[');
  const end = raw.lastIndexOf(']');
  if (start < 0 || end <= start) return [];
  let body = raw.slice(start, end + 1);
  body = body.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
  try {
    const arr = JSON.parse(body);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((x) => x !== null && typeof x === 'object')
      .map((x) => ({ id: String(x.id ?? ''), why: String(x.why ?? '').slice(0, 60) }))
      .filter((x) => x.id.length > 0);
  } catch {
    return [];
  }
}

export async function rerankWithLlm(options) {
  const {
    query,
    books,
    apiKey,
    baseUrl = 'https://open.bigmodel.cn/api/paas/v4',
    model = 'glm-4-flash',
    timeoutMs = 12000,
    fetchImpl = fetch,
  } = options;

  if (typeof apiKey !== 'string' || apiKey.trim().length === 0) {
    throw new Error('没有可用的 key');
  }
  if (books.length === 0) return { picks: [], model };

  const candidates = books.slice(0, MAX_CANDIDATES);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey.trim()}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 600,
        messages: [{ role: 'user', content: buildPrompt(query, candidates) }],
      }),
    });

    if (!res.ok) {
      // 只带状态码，绝不把请求头或 key 写进错误
      throw new Error(`模型接口返回 ${res.status}`);
    }
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content ?? '';
    const parsed = parseRerankOutput(text);

    // 只认候选里真实存在的 id：模型编的 id 直接丢弃
    const byId = new Map(candidates.map((b) => [String(b.sourceId), b]));
    const picks = [];
    const seen = new Set();
    for (const p of parsed) {
      if (seen.has(p.id) || !byId.has(p.id)) continue;
      seen.add(p.id);
      picks.push({ book: byId.get(p.id), why: p.why });
    }
    return { picks, model };
  } finally {
    clearTimeout(timer);
  }
}
