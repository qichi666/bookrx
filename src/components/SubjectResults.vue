<script setup lang="ts">
/**
 * 学科书目结果区：教材 / 工具书 / 技能书专用。
 *
 * 与 OuterResults 的区别：这里按中图法大类分段显示，且**多说一句**——
 * 「这些是书目，没有按你的处境打过分」。学科书的义务是「有这本书、
 * 可以接着查」，不是「适合你」。
 */
import type { CandidateHit } from '@/engine/search.js';

const props = defineProps<{
  hits: CandidateHit[];
  labels: string[];
  loading: boolean;
  /** 路径意图时的回执文案，如「识别到你在问学完之后的书」 */
  note?: string;
}>();

function douban(hit: CandidateHit): string {
  return hit.book.url;
}
</script>

<template>
  <section v-if="props.loading || props.hits.length > 0 || props.note" class="subjects">
    <h3 class="subjects-title">按学科找的书</h3>
    <p v-if="props.note" class="subjects-note">{{ props.note }}</p>
    <p v-if="props.labels.length > 0" class="subjects-labels">
      类目：{{ props.labels.join(' · ') }}
    </p>
    <p v-if="props.loading" class="subjects-loading">正在查学科书目…</p>
    <article v-for="h in props.hits" :key="h.book.id" class="subject-hit">
      <div class="subject-head">
        <h4 class="subject-name">{{ h.book.title }}</h4>
        <span class="subject-badge">未入库</span>
      </div>
      <p v-if="h.book.subtitle" class="subject-sub">{{ h.book.subtitle }}</p>
      <p class="subject-meta">
        {{ h.book.authors.join(' / ') || '作者未收录' }}
        <template v-if="h.book.publisher"> · {{ h.book.publisher }}</template>
        <template v-if="h.book.year"> · {{ h.book.year }}</template>
      </p>
      <p class="subject-disclaimer">这是书目信息，没有按你的处境打过分。</p>
      <a :href="douban(h)" target="_blank" rel="noopener noreferrer">豆瓣条目</a>
    </article>
  </section>
</template>

<style scoped>
.subjects {
  margin-top: 16px;
}
.subjects-title {
  font-size: 1rem;
  margin: 0 0 8px;
}
.subjects-note,
.subjects-labels,
.subjects-loading {
  color: var(--text-muted);
  font-size: 0.8125rem;
  margin: 0 0 8px;
}
.subject-hit {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px 16px;
  margin-bottom: 8px;
}
.subject-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}
.subject-name {
  font-size: 0.9375rem;
  margin: 0;
}
.subject-badge {
  color: var(--text-muted);
  font-size: 0.75rem;
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 1px 6px;
}
.subject-sub,
.subject-meta,
.subject-disclaimer {
  color: var(--text-secondary);
  font-size: 0.8125rem;
  margin: 6px 0;
}
.subject-disclaimer {
  color: var(--text-muted);
  font-size: 0.75rem;
}
.subject-hit a {
  color: var(--accent);
  font-size: 0.8125rem;
  text-decoration: none;
}
.subject-hit a:hover {
  text-decoration: underline;
}
</style>
