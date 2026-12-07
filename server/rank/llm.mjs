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
 * 走 OpenAI 兼容协议，所以智谱 / DeepSeek / 通义 / Kimi / 硅基流动 /
 * OpenAI 都能用同一套调用逻辑——换厂商只换 baseUrl 与 model。
 * 厂商表在 `providers.mjs`，那里是唯一的事实来源。
 */

import { resolveProvider } from './providers.mjs';

const MAX_CANDIDATES = 20;

/**
 * 推理模型要把 max_tokens 抬到远高于普通模型的量级。
 *
 * 推理模型会先切一大块预算给思考过程，剩下的才留给正文。给 600 的话，
 * 智谱 GLM / DeepSeek thinking / Kimi 思考系都可能只还回来几十 token——
 * 表现是「调用成功、花了钱、content 是空字符串」。抬到 4000 是最便宜的
 * 保险：多给的额度只是没被用掉，不会额外计费。
 */
const MAX_TOKENS_NORMAL = 600;
const MAX_TOKENS_REASONING = 4000;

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
    providerId,
    baseUrl: baseUrlInput,
    model: modelInput,
    timeoutMs = 12000,
    fetchImpl = fetch,
  } = options;

  if (typeof apiKey !== 'string' || apiKey.trim().length === 0) {
    throw new Error('没有可用的 key');
  }
  if (books.length === 0) return { picks: [], model: modelInput ?? '' };

  const resolved = resolveProvider({ providerId, baseUrl: baseUrlInput, model: modelInput });
  if (resolved.baseUrl.length === 0) {
    throw new Error('没有可用的模型地址');
  }
  if (resolved.model.length === 0) {
    throw new Error('没有可用的模型名');
  }

  const candidates = books.slice(0, MAX_CANDIDATES);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const body = {
    model: resolved.model,
    temperature: 0,
    max_tokens: resolved.reasoningHeavy ? MAX_TOKENS_REASONING : MAX_TOKENS_NORMAL,
    messages: [{ role: 'user', content: buildPrompt(query, candidates) }],
  };
  // JSON 模式能显著降低解析失败率：模型被强制输出合法 JSON，
  // 不用再从「我认为是第 1 本」这种自然语言里抠数组。
  if (resolved.supportsJsonMode) {
    body.response_format = { type: 'json_object' };
    // 有的厂商在 JSON 模式下要求 prompt 里出现 "json" 字样，否则报错
    body.messages = [
      { role: 'system', content: '你只输出一个 JSON 数组，不要任何其他文字。' },
      body.messages[0],
    ];
  }

  try {
    const res = await fetchImpl(`${resolved.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey.trim()}`,
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      // 只带状态码，绝不把请求头或 key 写进错误
      throw new Error(`模型接口返回 ${res.status}`);
    }
    const data = await res.json();
    const message = data?.choices?.[0]?.message;
    // 推理模型有时把结果放在 reasoning_content 里（尤其当正文被思考
    // 挤空的时候）。两个都读，哪个有内容用哪个。
    //
    // 这里必须用「长度判断」而不是 `??`：正文被挤空时 content 是**空字符串**，
    // 不是 null——`??` 不会回落到 reasoning_content，兜底正好在最需要它的
    // 时候失效（表现：调用成功、花了钱、拿到空数组）。
    const content = String(message?.content ?? '');
    const reasoning = String(message?.reasoning_content ?? '');
    const text = content.trim().length > 0 ? content : reasoning;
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
    return { picks, model: resolved.model, provider: resolved.label };
  } finally {
    clearTimeout(timer);
  }
}
