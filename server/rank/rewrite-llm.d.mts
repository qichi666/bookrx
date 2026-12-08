export interface LlmRewriteResult {
  /** 不是找书：问诊、闲聊等，网关应如实回绝 */
  notBook: boolean;
  /** 改写成适合检索的题材词，最多 3 个 */
  terms: string[];
  /** 命中的受众说法 */
  via: string;
  model: string;
  provider: string;
}

export declare function parseRewriteOutput(text: unknown): {
  notBook: boolean;
  terms: string[];
  via: string;
} | null;

export declare function rewriteWithLlm(options: {
  query: string;
  apiKey: string;
  model?: string;
  providerId?: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<LlmRewriteResult>;
