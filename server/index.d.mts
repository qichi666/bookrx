import type { Server } from 'node:http';

export interface AppOptions {
  gateway?: (input: { q: string; gear?: string; apiKey?: string; model?: string }) => Promise<unknown>;
  /** 允许跨域的来源；不传则**不发** CORS 头（前端与接口同源，不需要） */
  allowOrigin?: string | null;
  /** 静态文件根目录，默认仓库下的 dist（测试注入临时目录用） */
  distDir?: string;
}

export declare function createApp(options?: AppOptions): Server;
