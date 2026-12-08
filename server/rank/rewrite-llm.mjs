/**
 * 精准档查询改写：用用户自己的 key，先把「用户的话」翻译成「检索词」。
 *
 * 为什么放在检索之前（Rewrite-Retrieve-Read）：
 * 模型排序只能在**已经找到的候选**里挑。检索词是「8岁小孩」时豆瓣按书名
 * 匹配返回 0 本，再聪明的模型也无米下锅。治本要治在检索这一步——
 * 先把受众话术翻成书名里真会出现的题材词，再去检索，最后才排序。
 *
 * 三道纪律：
 * 1. **意图分流**：不是找书的话（问诊、闲聊、点歌），直接如实回绝不硬凑书单。
 *    这是找书产品，不扮医生、不写论文、不答天气。
 * 2. **只给检索词，不造书**：模型只输出题材词，书从哪来仍由豆瓣决定。
 * 3. **失败降级**：模型超时/格式坏掉，由网关退回本地词典改写，不阻断搜索。
 *
 * 与本地词典（rewrite.mjs）的分工：词典收常见受众词，零成本零延迟；
 * 模型处理词典没收的长尾（「给我爸找本讲 Docker 的书」），但要花用户的钱。
 */

import { callLlmText } from './llm.mjs';

const SYSTEM_PROMPT = '你只输出一个 JSON 对象，不要任何其他文字。';

function buildPrompt(query) {
  return [
    '你是中文图书检索的查询改写助手。用户说了一句话，你要判断它是不是在找书，并把找书的话改写成适合检索的关键词。',
    '',
    '第一步：判断意图。',
    '- 如果用户在问身体症状、疾病诊断、用药、求医（例如「我昨天拉屎拉出血了怎么办」「头疼该吃什么药」），输出 {"not_book":true}。这不是找书，我们不扮医生。',
    '- 如果用户只是闲聊、点歌、问天气、求写文章，也输出 {"not_book":true}。',
    '- 只有在用户明确想找书/推荐书时，才进入第二步。',
    '',
    '第二步：改写检索词。',
    '- 豆瓣按**书名匹配**检索。用户说的是「给谁看」（受众），书名写的是「讲什么」（题材）——你要把受众翻成题材。',
    '- 例：「给我一本8岁小孩读的书」→ {"terms":["绘本","童书","儿童文学"],"via":"小孩"}',
    '- 例：「孕妇看什么书好」→ {"terms":["怀孕","孕期","胎教"],"via":"孕妇"}',
    '- 例：「想给老人买本书」→ {"terms":["养生","保健"],"via":"老人"}；注意别写「老人」，那会搜出《老人与海》。',
    '- 例：「三体」→ {"terms":["三体"],"via":""}——本来就是书名，原样返回。',
    '- terms 最多 3 个，每个都必须是**书名里真会出现的词**，不要给「儿童教育」这种检索不到具体书的泛化词。',
    '',
    '只输出 JSON 对象，不要解释、不要代码块标记。格式：{"not_book":false,"terms":["词1","词2"],"via":"命中的受众说法"}',
    '',
    `用户原话：${query}`,
  ].join('\n');
}

/**
 * 从模型输出里抠出改写 JSON。
 *
 * 容忍三件事：```json 代码块、前后废话、全角引号；JSON 模式下模型可能
 * 把对象包在别的结构里，逐个候选键试。
 */
export function parseRewriteOutput(text) {
  const raw = String(text ?? '');
  let body = raw;
  const fence = raw.indexOf('```');
  if (fence >= 0) {
    const start = raw.indexOf('\n', fence);
    const end = raw.indexOf('```', start < 0 ? fence : start + 1);
    if (start >= 0 && end > start) body = raw.slice(start + 1, end);
  }
  body = body.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");

  const candidates = [body.trim()];
  const firstBrace = body.indexOf('{');
  const lastBrace = body.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(body.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    let obj;
    try {
      obj = JSON.parse(candidate);
    } catch {
      continue;
    }
    if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) continue;

    if (obj.not_book === true) return { notBook: true, terms: [], via: '' };

    const terms = Array.isArray(obj.terms)
      ? obj.terms
          .filter((t) => typeof t === 'string' && t.trim().length > 0)
          .map((t) => t.trim().slice(0, 20))
          .filter((t, i, arr) => arr.indexOf(t) === i)
          .slice(0, 3)
      : [];
    if (terms.length === 0) continue; // 格式对但没词，当作解析失败
    return { notBook: false, terms, via: typeof obj.via === 'string' ? obj.via.slice(0, 20) : '' };
  }
  return null; // 解析不出来：让网关退回本地词典
}

/**
 * 调模型改写。失败抛给网关（网关负责降级），不在这里吞。
 */
export async function rewriteWithLlm(options) {
  const { query, ...rest } = options;
  const { text, model, provider } = await callLlmText({
    ...rest,
    prompt: buildPrompt(String(query ?? '').trim()),
    systemPrompt: SYSTEM_PROMPT,
  });
  const parsed = parseRewriteOutput(text);
  if (parsed === null) throw new Error('模型改写结果解析失败');
  return { ...parsed, model, provider };
}
