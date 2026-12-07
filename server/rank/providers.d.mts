/**
 * 厂商表的类型声明（实现见同目录的 providers.mjs）。
 *
 * 单独放一个 .d.mts 是因为 .mjs 必须是纯 JS：Node 直接跑它，
 * 里面不能出现 interface / 类型标注。
 */

/** 一个厂商的接入信息 */
export interface LlmProvider {
  /** 内部标识，用于前端持久化与请求透传 */
  id: string;
  /** 界面上的名字 */
  label: string;
  /** OpenAI 兼容端点（到 /v1 这一层，不含 /chat/completions） */
  baseUrl: string;
  /** 默认模型名。用户可以在界面上改 */
  defaultModel: string;
  /** 界面提示：这个厂商的 key 从哪里拿 */
  keyHint: string;
  /**
   * 该厂商是否把 max_tokens 大部分分给 reasoning_tokens。
   *
   * 推理模型（智谱 GLM、DeepSeek 的 thinking 系、Kimi 的思考系）会把
   * max_tokens 预算先切给思考过程，留给正文的可能只剩几十 token——表现
   * 是「花了两千 token 的钱，回来一个空字符串」。这类厂商必须把
   * max_tokens 抬到远高于 600 的值。
   */
  reasoningHeavy?: boolean;
  /** 该厂商是否支持 response_format: json_object（用它能显著降低解析失败率） */
  supportsJsonMode?: boolean;
}

/** resolveProvider 的返回值 */
export interface ResolvedProvider {
  baseUrl: string;
  model: string;
  label: string;
  reasoningHeavy: boolean;
  supportsJsonMode: boolean;
}

export declare const LLM_PROVIDERS: readonly LlmProvider[];

export declare const CUSTOM_PROVIDER: LlmProvider;

export declare function findProvider(id: string): LlmProvider | null;

export declare function resolveProvider(input: {
  providerId?: string;
  baseUrl?: string;
  model?: string;
}): ResolvedProvider;
