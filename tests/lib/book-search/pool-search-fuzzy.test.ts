import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

/**
 * 外围池逐词精确通道的硬约束：**不许启用模糊兜底**。
 *
 * 中文按字符算编辑距离，3～4 个字就能撞出「假命中」：
 * 「哲学写作指南」与「想学写作」编辑距离恰好是 1，算法判它「书名差一个字」，
 * 于是用户问「想学写作」会被推来一本哲学写作指南。
 *
 * 这条约束写在实现里（`searchCandidates(..., { fuzzy: false })`），
 * 光看结果数据抓不住——那 6551 本里本来就有几本带「写作」二字的书，
 * 命中与不命中在书单上看不出区别。所以这里直接盯住**调用契约**：
 * 外围池这一层调 searchCandidates 时必须显式关闭模糊。
 *
 * 语料要挑**真的会走到这条通道**的句子：学科 / 路径意图会被前置分流
 * （学科走分片、路径只留锚点书），压根不查这一层，拿它们来断言只会得到
 * 零次调用——这是这条守卫第一次写时踩的坑。
 */

const calls: { query: string; options: { fuzzy?: boolean } | undefined }[] = [];

vi.mock('@/engine/search.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/engine/search.js')>();
  return {
    ...actual,
    searchCandidates: (
      query: string,
      books: unknown,
      limit?: number,
      options?: { fuzzy?: boolean },
    ) => {
      calls.push({ query, options });
      return actual.searchCandidates(
        query,
        books as never,
        limit,
        options,
      );
    },
  };
});

const { searchPool, findAnchor } = await import('@/lib/book-search/pool-search.js');

/** 本地书目层只从本站加载，测试里直接喂本地文件，不打公网 */
function stubLocalCatalog(): void {
  vi.stubGlobal(
    'fetch',
    async () => ({
      ok: true,
      json: async () => JSON.parse(readFileSync('public/catalog/candidates/all.json', 'utf8')),
    }),
  );
}

describe('外围池精确通道的调用契约', () => {
  it('逐词精确通道每次调用都显式关闭模糊', async () => {
    calls.length = 0;
    stubLocalCatalog();
    await searchPool('推荐一边王阳明的书');
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      expect(c.options?.fuzzy, `查询「${c.query}」没有显式关闭模糊`).toBe(false);
    }
  });

  it('路径意图解析锚点书时同样关闭模糊', async () => {
    calls.length = 0;
    stubLocalCatalog();
    const anchor = await findAnchor('刚看完《活着》，接下来读什么');
    expect(anchor?.book.title).toBe('活着');
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      expect(c.options?.fuzzy, `查询「${c.query}」没有显式关闭模糊`).toBe(false);
    }
  });

  it('路径意图不往外围池吐书：锚点属于「你现在这本」，不是外围书库结果', async () => {
    stubLocalCatalog();
    expect(await searchPool('刚看完《活着》，接下来读什么')).toEqual([]);
  });
});
