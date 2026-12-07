/**
 * tools/path-edge-rules.mjs 的类型声明。
 *
 * 规则文件是构建期用的 .mjs（Node 直接跑），但测试要用 TypeScript import 它。
 * 没有这份声明，vue-tsc 会报 TS7016（找不到声明文件）而整包 check 变红。
 *
 * 注意：这份声明只描述**被用到的**签名，改了 .mjs 的签名要同步改这里。
 * 运行时行为由 tests/lib/book-search/path-search.test.ts 的校准用例兜底，
 * 这里只是让类型检查过得去。
 */

export interface SameLevelClaim {
  claimed: boolean;
  tier: 'strong' | 'borderline' | 'weak' | 'none';
  words: string[];
  progression: string[];
}

export interface PathContradiction {
  index: number;
  from: string;
  to: string;
  kind: string;
  rationale: string;
  tier: string;
  words: string[];
  reason: string;
}

export interface PathEdgeLike {
  from?: string;
  to?: string;
  kind?: string;
  rationale?: string;
  confidence?: number;
  source?: string;
}

export interface SemanticsStats {
  reconciled: number;
  unjustified: number;
  deduped: number;
  cyclic: number;
  quotaDropped: number;
}

export declare const KINDS: string[];
export declare const SEQUENTIAL_KINDS: string[];
export declare const MIN_CONFIDENCE: number;
export declare const STRONG_SAME_LEVEL: (string | RegExp)[];
export declare const BORDERLINE_SAME_LEVEL: string[];
export declare const WEAK_SAME_LEVEL: (string | RegExp)[];
export declare const PROGRESSION_WORDS: string[];
export declare const SAME_LEVEL_MAX_SHARE: number;
export declare const SAME_LEVEL_MAX_PER_NODE: number;

export declare function strongSameLevel(rationale: string): string[];
export declare function weakSameLevel(rationale: string): string[];
export declare function progressionHits(rationale: string): string[];
export declare function titlePeerLike(a: string, b: string): boolean;
export declare function claimsSameLevel(rationale: string, titleA?: string, titleB?: string): SameLevelClaim;
export declare function reconcileKind(kind: string, rationale: string, titleA?: string, titleB?: string): string;
export declare function sameLevelJustified(rationale: string, titleA?: string, titleB?: string): boolean;
export declare function findContradictions(edges: PathEdgeLike[], titleOf?: (id: string) => string): PathContradiction[];
export declare function pairKeyOf(edge: { from?: string; to?: string }): string;
export declare function sameLevelDegree(edges: PathEdgeLike[]): Map<string, number>;
export declare function applySameLevelQuota(
  edges: PathEdgeLike[],
  opts?: { maxShare?: number; maxPerNode?: number },
): { edges: PathEdgeLike[]; dropped: PathEdgeLike[] };
export declare function sameLevelShare(edges: PathEdgeLike[]): number;
export declare function applySemantics(
  edges: PathEdgeLike[],
  titleOf?: (id: string) => string,
): { edges: PathEdgeLike[]; stats: SemanticsStats; dropped: PathEdgeLike[] };
