// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetCandidateCacheForTests } from '@/data/candidates.js';
import { resetSubjectCacheForTests } from '@/data/subjects.js';
import { resetPathGraphForTests } from '@/data/path-graph.js';
import { findPath } from '@/lib/book-search/path-search.js';
import { findContradictions, pairKeyOf, reconcileKind } from '../../../tools/path-edge-rules.mjs';
import type { CandidateHit } from '@/engine/search.js';
import type { CandidateBook } from '@/data/candidates.js';

const ALL = JSON.parse(readFileSync('public/catalog/candidates/all.json', 'utf8')) as CandidateBook[];
const O = JSON.parse(readFileSync('public/catalog/subjects/O.json', 'utf8')) as CandidateBook[];
const CALIBRATION = JSON.parse(
  readFileSync('tests/fixtures/path-edge-calibration.json', 'utf8'),
) as {
  titles: Record<string, string>;
  edges: { from: string; to: string; kind: string; rationale: string }[];
  expected_contradictions: string[];
  expected_misfires: string[];
};

function hit(b: CandidateBook): CandidateHit {
  return { book: b, field: 'title', snippet: b.title, editions: 0 };
}

function stubGraph(edges: unknown[]): void {
  vi.stubGlobal('fetch', async (url: string) => {
    const u = String(url);
    if (u.includes('path/graph.json')) {
      return { ok: true, json: async () => ({ generated_at: 'x', model: 'x', embedding_model: 'x', edges }) };
    }
    if (u.includes('subjects/O.json')) return { ok: true, json: async () => O };
    if (u.includes('candidates/all.json')) return { ok: true, json: async () => ALL };
    return { ok: false, json: async () => null };
  });
}

describe('路径检索（AI 推断产物）', () => {
  beforeEach(() => {
    resetCandidateCacheForTests();
    resetSubjectCacheForTests();
    resetPathGraphForTests();
  });

  it('沿 next 边给出前置 → 当前 → 进阶三段，带 rationale', async () => {
    const from = O.find((b) => b.title.includes('高等数学'))!;
    const next = O.find((b) => b.id !== from.id && b.title.includes('数学'))!;
    stubGraph([
      { from: String(from.id), to: String(next.id), kind: 'next', rationale: '同类的进阶读物', confidence: 0.8, source: 'ai' },
    ]);
    const out = await findPath(hit(from), 'O');
    expect(out.hasPath).toBe(true);
    expect(out.steps.map((s) => s.role)).toEqual(['current', 'next']);
    expect(out.steps[1]?.rationale).toBe('同类的进阶读物');
  });

  it('AI 指向不存在的书：丢弃该边，不编造书目', async () => {
    const from = O.find((b) => b.title.includes('高等数学'))!;
    stubGraph([
      { from: String(from.id), to: '99999999999999', kind: 'next', rationale: 'AI 编的', confidence: 0.9, source: 'ai' },
    ]);
    const out = await findPath(hit(from), 'O');
    expect(out.hasPath).toBe(false);
    expect(out.steps).toHaveLength(0);
    expect(out.reason).toBe('books-missing');
  });

  it('图里没有这本书的边：hasPath=false，界面可降级', async () => {
    stubGraph([]);
    const out = await findPath(hit(O[0]!), 'O');
    expect(out.hasPath).toBe(false);
    expect(out.reason).toBe('graph-unavailable');
  });

  it('图加载失败：返回 graph-unavailable，不抛异常', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: false, json: async () => null }));
    const out = await findPath(hit(O[0]!), 'O');
    expect(out.hasPath).toBe(false);
    expect(out.reason).toBe('graph-unavailable');
  });

  it('prereq 边放在当前书之前', async () => {
    const current = O.find((b) => b.title.includes('数学分析')) ?? O[1]!;
    const pre = O.find((b) => b.id !== current.id)!;
    stubGraph([
      { from: String(pre.id), to: String(current.id), kind: 'next', rationale: '先修', confidence: 0.75, source: 'ai' },
    ]);
    const out = await findPath(hit(current), 'O');
    expect(out.steps.map((s) => s.role)).toEqual(['prereq', 'current']);
  });
});

describe('同层边（same-level）单独成段', () => {
  const current = O.find((b) => b.title.includes('高等数学'))!;
  const peer = O.find((b) => b.id !== current.id && b.title.includes('数学'))!;
  const next = O.find((b) => b.id !== current.id && b.id !== peer.id && b.title.includes('数学'))!;

  beforeEach(() => {
    resetCandidateCacheForTests();
    resetSubjectCacheForTests();
    resetPathGraphForTests();
  });

  it('同层书不占「先补这块 / 接下来可以读」的位置', async () => {
    stubGraph([
      { from: String(current.id), to: String(peer.id), kind: 'same-level',
        rationale: '两本都是同层的数学教材', confidence: 0.8, source: 'ai' },
      { from: String(current.id), to: String(next.id), kind: 'next',
        rationale: '读完这本再往深一层读', confidence: 0.8, source: 'ai' },
    ]);
    const out = await findPath(hit(current), 'O');
    expect(out.hasPath).toBe(true);
    const peers = out.steps.filter((s) => s.role === 'peer');
    expect(peers).toHaveLength(1);
    expect(peers[0]?.label).toBe('同一层的其它选择');
    expect(peers[0]?.hit.book.id).toBe(peer.id);
    const ordered = out.steps.filter((s) => s.role !== 'peer');
    expect(ordered.map((s) => s.role)).toEqual(['current', 'next']);
    // 同层的那本绝不能被当成推进关系塞进顺序里
    expect(ordered.some((s) => s.hit.book.id === peer.id)).toBe(false);
  });

  it('同层关系是无向的：边指向当前书也算命中', async () => {
    stubGraph([
      { from: String(peer.id), to: String(current.id), kind: 'same-level',
        rationale: '两本同层，可以互相替换', confidence: 0.8, source: 'ai' },
    ]);
    const out = await findPath(hit(current), 'O');
    const peers = out.steps.filter((s) => s.role === 'peer');
    expect(peers).toHaveLength(1);
    expect(peers[0]?.hit.book.id).toBe(peer.id);
  });

  it('同层替代有上限：最多 4 个', async () => {
    const many = O.filter((b) => b.id !== current.id).slice(0, 6);
    stubGraph(many.map((b) => ({
      from: String(current.id), to: String(b.id), kind: 'same-level',
      rationale: '两本同层教材', confidence: 0.8, source: 'ai',
    })));
    const out = await findPath(hit(current), 'O');
    expect(out.steps.filter((s) => s.role === 'peer')).toHaveLength(4);
  });

  it('同层边指向不存在的书：丢弃，不编书目', async () => {
    stubGraph([
      { from: String(current.id), to: '99999999999999', kind: 'same-level',
        rationale: 'AI 编的同层书', confidence: 0.9, source: 'ai' },
    ]);
    const out = await findPath(hit(current), 'O');
    expect(out.hasPath).toBe(false);
    expect(out.steps).toHaveLength(0);
    expect(out.reason).toBe('books-missing');
  });
});

describe('语义口径（判边与校验共用同一份规则）', () => {
  const titleOf = (id: string): string => CALIBRATION.titles[id] ?? '';

  it('理由自陈同级、标签却是 next：被 findContradictions 拦下', () => {
    const edges = [
      { from: '1081005', to: '26745780', kind: 'next',
        rationale: '同级教材，Sahni掌握实现后读Weiss深化复杂度分析' },
    ];
    const found = findContradictions(edges, titleOf);
    expect(found).toHaveLength(1);
    expect(found[0]?.tier).toBe('strong');
    expect(found[0]?.reason).toContain('理由自陈同级');
  });

  it('reconcileKind 双向对齐：理由说了算', () => {
    // 理由自陈同级 → 标签翻成 same-level
    expect(reconcileKind('next', '两本都是同层的经典教材，可互相替代', '数据结构', '数据结构与算法分析'))
      .toBe('same-level');
    // 理由没有同层依据、却贴了 same-level → 翻回推进关系
    expect(reconcileKind('same-level', '先读这本再读那本可以深化一层', '数据结构', '数据结构与算法分析'))
      .toBe('next');
    // 理由既没说同层也没说推进 → 没有依据，调用方丢弃
    expect(reconcileKind('same-level', '两本都收录了', '数据结构', '数据结构与算法分析'))
      .toBe('');
  });

  it('校准基线：39 条真实边上只命中 8 条真矛盾，误伤 0 条', () => {
    const edges = CALIBRATION.edges.map((e) => ({ ...e, confidence: 0.7, source: 'ai' }));
    const found = findContradictions(edges, titleOf);
    const got = found.map((c) => pairKeyOf(c)).sort();
    expect(got).toEqual([...CALIBRATION.expected_contradictions].sort());
    // 词表改一次就可能把好边误判成同层：这条断言就是防这个的
    const flagged = new Set(got);
    expect(CALIBRATION.expected_misfires.filter((k) => flagged.has(k))).toEqual([]);
  });
});
