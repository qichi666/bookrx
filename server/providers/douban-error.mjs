/**
 * 豆瓣检索失败时抛的错。
 *
 * 单独成文件，是因为两个通道（桌面版、移动版）都要抛它，而它们互相调用：
 * 桌面版挂了要退到移动版，移动版又要用同一个错误类型。不拆开就会变成
 * 循环导入，顶层 `class X extends DoubanError` 会在模块求值时撞上 TDZ。
 */

/** HTTP 状态码；网络层失败（超时/断连）时为 undefined */
export class DoubanError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'DoubanError';
    this.status = status;
  }
}
