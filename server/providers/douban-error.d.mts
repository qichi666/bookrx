/** HTTP 状态码；网络层失败（超时/断连）时为 undefined */
export declare class DoubanError extends Error {
  constructor(message: string, status?: number);
  name: 'DoubanError';
  status?: number;
}
