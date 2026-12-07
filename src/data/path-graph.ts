/**
 * 路径图加载器（运行时只读静态 JSON，零 LLM 依赖）。
 *
 * 图是构建期 AI 推断的产物，运行时不调任何模型；加载失败就返回 null，
 * 界面降级为「按学科找的书」并如实说「学习顺序还没整理好」——
 * 绝不现场编一条路径出来。
 */

import { ref } from 'vue';

export type PathKind = 'next' | 'prereq' | 'same-level';

/**
 * 单本书最多展示几个同层替代。
 *
 * 同层关系是无向的：一本书挂太多「可以换成这本」，界面就成了替代品集散地。
 * 构建期的同一道闸在 tools/path-edge-rules.mjs（SAME_LEVEL_MAX_PER_NODE），
 * 两处数值必须一致，verify-path-graph.mjs 会核对。
 */
export const SAME_LEVEL_MAX_PER_NODE = 4;


export interface PathEdge {
  from: string;
  to: string;
  kind: PathKind;
  rationale: string;
  confidence: number;
  source: 'ai' | 'embedding';
}

export interface PathGraph {
  generated_at: string;
  model: string;
  embedding_model: string;
  edges: PathEdge[];
  fallback_reason?: string;
}

const graphRef = ref<PathGraph | null>(null);
let graphPromise: Promise<PathGraph | null> | null = null;

export function loadPathGraph(): Promise<PathGraph | null> {
  if (graphPromise === null) {
    graphPromise = fetch('catalog/path/graph.json')
      .then((r) => (r.ok ? (r.json() as Promise<PathGraph>) : null))
      .then((g) => {
        graphRef.value = g;
        return g;
      })
      .catch(() => null);
  }
  return graphPromise;
}

/** 仅测试用：清空缓存 */
export function resetPathGraphForTests(): void {
  graphPromise = null;
  graphRef.value = null;
}
