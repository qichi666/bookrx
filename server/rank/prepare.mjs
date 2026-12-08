/**
 * 检索准备：意图分流 + 查询改写 + 检索词选定。
 *
 * 从网关里抽出来，是因为这段逻辑已经比「取数排序」本身更长了：
 *
 * 1. 先判是不是找书。问诊、闲聊不该硬凑书单——这个产品不扮医生。
 * 2. 把受众话术翻成题材词（「8岁小孩」→「绘本/童书」）。这一步治的是
 *    「搜不到」的根：豆瓣按书名匹配，用户说的是「给谁看」，书写的是「讲什么」。
 * 3. 选定检索词与通道。改写词必须走移动 HTML 通道（按题材召回），
 *    原词继续走桌面/rexxar（按书名召回）。
 *
 * 每一步都返回「做了什么」的说明，让网关如实告诉用户，不假装懂。
 */

import { localRewrite, looksLikeMedicalQuestion } from './rewrite.mjs';
import { expandQuery } from './semantics.mjs';

export const MEDICAL_MESSAGE =
  '这听起来是在问身体状况，不是找书——这里只帮你找书，具体问题请咨询医生。';
export const NOT_BOOK_MESSAGE =
  '这句话不像是在找书，这里只帮你找书。想看哪方面的书，换个说法试试。';

/**
 * 准备一次检索。
 *
 * @returns
 *   `reject` 非 null 时表示不该检索（意图分流拦下），网关据此如实回绝；
 *   `lookups` 检索词；`useHtml` 是否走题材通道；`extras`/`via` 排序与说明用。
 */
export async function prepareSearch(options) {
  const { query, lookup, gear, apiKey, model, providerId, baseUrl, rewriter } = options;

  if (looksLikeMedicalQuestion(query)) {
    return { reject: MEDICAL_MESSAGE, lookups: [], useHtml: false, extras: [], via: [], note: null };
  }

  let rewritten = localRewrite(lookup);
  let note = null;

  // 精准档用模型改写本地词典没收的长尾；失败就退回词典，不阻断搜索
  if (gear === 'precise' && apiKey.length > 0) {
    try {
      const llm = await rewriter({ query, apiKey, model, providerId, baseUrl });
      if (llm.notBook) {
        return { reject: NOT_BOOK_MESSAGE, lookups: [], useHtml: false, extras: [], via: [], note: null };
      }
      rewritten = { terms: llm.terms, extras: llm.extras ?? [], via: llm.via ? [llm.via] : [] };
      note = `模型改写（把「${llm.via || lookup}」翻成「${llm.terms.join('、')}」）`;
    } catch {
      note = '模型改写没成功，这次按本地词典找';
    }
  }

  // 改写命中就换掉原词：《老人与海》就是靠「老人」混进「给老人看的书」的
  const useHtml = rewritten.terms.length > 0;
  let lookups = useHtml ? rewritten.terms : [lookup];

  // 增强档再叠一层近义词扩展（学车→驾照），与受众改写是两回事
  const expansion =
    gear === 'enhanced' && !useHtml
      ? expandQuery(lookup)
      : { terms: [], extras: [], via: [] };
  if (expansion.terms.length > 0) lookups = expansion.terms;

  const extras = [...rewritten.extras, ...expansion.extras].filter((x, i, arr) => arr.indexOf(x) === i);
  const via = [...rewritten.via, ...expansion.via];

  return { reject: null, lookups, useHtml, extras, via, note };
}
