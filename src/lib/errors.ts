/**
 * 把存储层的原始异常翻成一句中文。
 *
 * 起因是体检里的一条实测：禁用 IndexedDB 后，书架页的提示行原样打印了
 * `Cannot read properties of undefined (reading 'open')`——中文界面里突然一段英文堆栈，
 * 用户既不知道发生了什么，也不知道该做什么。
 *
 * 两条纪律：
 * 1. **先给"怎么办"**。原文只用来对照，不承担解释责任。
 * 2. **原文不删**。删掉就等于以后排查只能靠猜；这里只把它挪到句尾。
 *
 * 不认识的异常原样返回：编一句"出错了"比英文原文更没用。
 */

/** 这几类几乎都指向"存储打不开/写不进"，也是隐私模式与配额耗尽时的典型表现 */
const STORAGE_HINT = /indexeddb|idbdatabase|reading 'open'|quota|securityerror|invalidstate/i;

export function describeFailure(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  if (STORAGE_HINT.test(raw)) {
    return `本机存储用不了，这一页的数据没能读出来。换普通窗口、关掉隐私模式再试一次。原始信息：${raw}`;
  }
  return raw;
}
