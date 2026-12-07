/**
 * 路径检索：给定命中书，沿 AI 推断的边取「前置 → 当前 → 进阶」三段，
 * 并把「同一层的其它选择」单独摘出来。
 *
 * 四条硬规则：
 *  ① 只读静态图，不现场调用模型；
 *  ② 边指向的书必须在书目里查得到，查不到就跳过（AI 不许造书）；
 *  ③ 同层替代**不冒充**推进关系：同层的书单独成段，
 *     绝不塞进「先补这块 / 接下来可以读」的位置——那是两回事；
 *  ④ 没有任何可用边时，返回 hasPath=false，界面降级为普通学科书目——
 *     说「顺序还没整理好」，绝不编一条。
 *
 * 措辞边界：这里输出的是「阅读顺序参考」，不是学习方案；
 * 界面必须带「AI 推断、未经人工逐本审校」的说明。
 */

import { loadCandidateBooks } from '@/data/candidates.js';
import type { CandidateBook } from '@/data/candidates.js';
import { loadPathGraph, SAME_LEVEL_MAX_PER_NODE, type PathEdge } from '@/data/path-graph.js';
import { loadSubjectShard } from '@/data/subjects.js';
import type { CandidateHit } from '@/engine/search.js';

export interface PathStep {
  role: 'prereq' | 'current' | 'next' | 'peer';
  label: string;
  hit: CandidateHit;
  rationale: string;
  confidence: number;
}

export interface PathOutcome {
  hasPath: boolean;
  steps: PathStep[];
  /** 图里找不到这本书的任何边：明确告诉界面降级 */
  reason: 'no-edges' | 'books-missing' | 'graph-unavailable';
}

const ROLE_LABEL: Record<PathStep['role'], string> = {
  prereq: '先补这块',
  current: '你现在这本',
  next: '接下来可以读',
  peer: '同一层的其它选择',
};

function toHit(book: CandidateBook): CandidateHit {
  return { book, field: 'title', snippet: book.title, editions: 0 };
}

export async function findPath(
  current: CandidateHit | null,
  clc?: string,
): Promise<PathOutcome> {
  const graph = await loadPathGraph();
  // 文件损坏 / 部署了旧格式 / 被其它响应顶掉时，edges 可能不是数组——
  // 一律当「图不可用」降级，不能让路径功能把整个搜索框带崩。
  if (graph === null || !Array.isArray(graph.edges) || graph.edges.length === 0) {
    return { hasPath: false, steps: [], reason: 'graph-unavailable' };
  }
  if (current === null) return { hasPath: false, steps: [], reason: 'no-edges' };

  // 边指向的书可能不在当前结果里：把外围库 + 本书所在分片一起拿来解析，
  // 查不到才真丢弃——不能因为「没加载那一页」就说 AI 造了书。
  const [outer, shard] = await Promise.all([
    loadCandidateBooks(),
    clc === undefined ? Promise.resolve(null) : loadSubjectShard(clc),
  ]);
  const pool: readonly CandidateBook[] = [...(outer ?? []), ...(shard ?? [])];
  const byId = new Map(pool.map((b) => [String(b.id), b]));
  const currentId = String(current.book.id);
  const outgoing = graph.edges.filter((e) => e.from === currentId && e.kind === 'next');
  const incoming = graph.edges.filter((e) => e.to === currentId && e.kind === 'next');
  // 同层关系是无向的：边从哪头指向哪头都算命中当前书。
  const peerEdges = graph.edges.filter((e) => e.kind === 'same-level'
    && (e.from === currentId || e.to === currentId));

  const steps: PathStep[] = [];
  const used = new Set<string>([currentId]);
  const push = (edge: PathEdge, id: string, role: PathStep['role']): boolean => {
    const book = byId.get(String(id));
    if (book === undefined) return false; // AI 指向了不存在的书：丢弃，不显示
    if (used.has(String(id))) return false; // 同一本书不在两处重复出现
    used.add(String(id));
    steps.push({
      role,
      label: ROLE_LABEL[role],
      hit: toHit(book),
      rationale: edge.rationale,
      confidence: edge.confidence,
    });
    return true;
  };

  for (const e of incoming.slice(0, 2)) push(e, e.from, 'prereq');
  steps.push({
    role: 'current',
    label: ROLE_LABEL.current,
    hit: current,
    rationale: '',
    confidence: 1,
  });
  for (const e of outgoing.slice(0, 3)) push(e, e.to, 'next');

  // 同层替代单独成段，并且按上限截断：同层不是「下一本」，也不该无限铺开。
  let peerCount = 0;
  for (const e of peerEdges) {
    if (peerCount >= SAME_LEVEL_MAX_PER_NODE) break;
    const otherId = e.from === currentId ? e.to : e.from;
    if (push(e, otherId, 'peer')) peerCount += 1;
  }

  const linked = outgoing.length + incoming.length + peerEdges.length;
  if (steps.length <= 1) {
    return { hasPath: false, steps: [], reason: linked > 0 ? 'books-missing' : 'no-edges' };
  }
  return { hasPath: true, steps, reason: 'no-edges' };
}
