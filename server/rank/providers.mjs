/**
 * 模型厂商表：能填谁的 key，就支持谁。
 *
 * 为什么要有这张表：上一版把智谱写死在代码里，注释却写着「GLM/DeepSeek/
 * OpenAI/通义都支持」——那是句假话。baseUrl 从来没往下传，用户连切换的
 * 入口都没有。现在这张表是唯一的事实来源：前端下拉用它、后端用它、
 * 文档用它。
 *
 * 为什么一张表就够：这几家全都兼容 OpenAI 的 `/chat/completions` 协议
 * （请求体一样、返回体一样、鉴权头一样）。所以调用逻辑只写一遍，换厂商
 * 只换 baseUrl + model。不需要为每家写适配器。
 *
 * 端点与模型名核对于 2026-12-07 的各家官方文档。厂商改模型名是常事，
 * 所以模型名一律允许用户改——表里的只是默认值。
 *
 * 类型声明在同名的 `providers.d.mts`：这个文件是纯 JS（Node 直接跑），
 * 不能带 TypeScript 语法。
 */

/**
 * 厂商表。
 *
 * 收录标准：① 官方文档明确写了 OpenAI 兼容端点；② 国内可直连（用户
 * 不需要梯子）；③ 有公开可自助申请的 key。
 */
export const LLM_PROVIDERS = [
  {
    id: 'zhipu',
    label: '智谱 GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
    keyHint: 'open.bigmodel.cn 控制台 → API Key',
    reasoningHeavy: true,
    supportsJsonMode: true,
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    keyHint: 'platform.deepseek.com → API Key',
    supportsJsonMode: true,
  },
  {
    id: 'qwen',
    label: '通义千问',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    keyHint: '百炼控制台 → API Key',
    supportsJsonMode: true,
  },
  {
    id: 'moonshot',
    label: 'Kimi 月之暗面',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'kimi-k2.5',
    keyHint: 'platform.moonshot.cn → API Key',
    reasoningHeavy: true,
    supportsJsonMode: true,
  },
  {
    id: 'siliconflow',
    label: '硅基流动',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'Qwen/Qwen2.5-7B-Instruct',
    keyHint: 'siliconflow.cn 控制台 → API Key',
    supportsJsonMode: true,
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    keyHint: 'platform.openai.com → API keys',
    supportsJsonMode: true,
  },
];

/** 找不到 id 时返回 null——不猜，也不静默退回某一家的配置 */
export function findProvider(id) {
  const key = String(id ?? '').trim().toLowerCase();
  return LLM_PROVIDERS.find((p) => p.id === key) ?? null;
}

/**
 * 兜底厂商：用户选「其他 / 自定义」时用。
 *
 * 默认给智谱的免费模型，是因为它是少数 key 申请下来就能用、不绑卡的。
 */
export const CUSTOM_PROVIDER = {
  id: 'custom',
  label: '其他（自己填地址）',
  baseUrl: '',
  defaultModel: '',
  keyHint: '填 OpenAI 兼容端点与模型名',
};

/**
 * 解析出实际要用的接入信息。
 *
 * 优先级：用户显式给的 baseUrl/model > 表里的默认值。
 * 全部来自表里（provider 命中且用户没覆盖）时，baseUrl 一定来自表——
 * 表是我们核对过的端点。
 */
export function resolveProvider(input) {
  const known = findProvider(input.providerId ?? '');
  const custom = String(input.baseUrl ?? '').trim();
  const modelInput = String(input.model ?? '').trim();

  const baseUrl = custom.length > 0 ? custom : known?.baseUrl ?? '';
  const model = modelInput.length > 0 ? modelInput : known?.defaultModel ?? '';
  const label = known?.label ?? (custom.length > 0 ? CUSTOM_PROVIDER.label : '');

  // 用户自定义端点时一律按「可能有思考过程」处理：宁可多给 token，
  // 也不能因为 content 空掉而让用户白花钱。
  const reasoningHeavy = known?.reasoningHeavy ?? custom.length > 0;

  return {
    baseUrl,
    model,
    label,
    reasoningHeavy,
    supportsJsonMode: known?.supportsJsonMode ?? true,
  };
}
