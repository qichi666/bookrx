<script setup lang="ts">
/**
 * 在线检索结果区（网上找到的书，单独立段）。
 *
 * 与核心库 / 外围库都分开：这些书来自公网书目 API，没有 34 字段标注、
 * 也没有外围池的质量档，**只保证「网上真有这本书」**——所以：
 * 一、明说「未入库」；二、不给任何契合度措辞；三、每本挂源站链接。
 * LLM 转述是后续增强：转述可以写得像聊天，但书的清单必须来自真实检索。
 */
import { computed } from 'vue';
import type { OnlineBook, OnlineSource } from '@/lib/book-search/types.js';
import type { OnlineState } from '@/lib/book-search/lookup.js';

const props = defineProps<{
  state?: OnlineState;
  books: OnlineBook[];
  message?: string;
  loading: boolean;
}>();

const SOURCE_NAME: Record<OnlineSource, string> = {
  openlibrary: 'Open Library',
  googlebooks: 'Google Books',
};

const lead = computed(() => {
  const q = (props.books ?? []).length;
  return `网上帮你找到了 ${q} 本。都还没进库、没法给契合度，点来源链接看详情。`;
});

function truncate(s: string, max = 84): string {
  const t = s.trim();
  return t.length <= max ? t : `${t.slice(0, max)}…`;
}

function meta(b: OnlineBook): string {
  const parts: string[] = [];
  if (b.publisher !== undefined) parts.push(b.publisher);
  if (b.published_year !== undefined) parts.push(String(b.published_year));
  return parts.join(' · ');
}
</script>

<template>
  <p v-if="loading" class="online-note">正在到网上找书，可能要几秒…</p>

  <template v-else-if="state !== undefined">
    <p v-if="state === 'vague' || state === 'error' || state === 'off'" class="online-note">
      {{ message }}
    </p>
    <p v-else-if="state === 'empty'" class="online-note">
      网上也没找到能对上的书。换个说法再搜，或直接去豆瓣、微信读书翻翻。
    </p>

    <template v-else-if="state === 'books' && books.length > 0">
      <h3 class="online-title">网上找到的书</h3>
      <p class="online-note">{{ lead }}</p>
      <article v-for="b in books" :key="b.book_id" class="online-item">
        <img
          v-if="b.cover_url"
          class="online-cover"
          :src="b.cover_url"
          :alt="`《${b.title}》封面`"
          loading="lazy"
        />
        <div class="online-body">
          <div class="online-head">
            <h4 class="online-name">{{ b.title }}</h4>
            <span v-if="b.authors.length > 0" class="online-author">{{ b.authors.join(' / ') }}</span>
          </div>
          <p v-if="meta(b)" class="online-meta">{{ meta(b) }}<span class="online-tag">未入库</span></p>
          <p v-if="b.intro" class="online-intro">{{ truncate(b.intro) }}</p>
          <a class="online-link" :href="b.source_url" target="_blank" rel="noopener noreferrer">
            来源：{{ SOURCE_NAME[b.source] }}
          </a>
        </div>
      </article>
    </template>
  </template>
</template>

<style scoped>
.online-title {
  font-size: 1rem;
  margin: 16px 0 8px;
}

.online-note {
  color: var(--text-muted);
  font-size: 0.75rem;
  margin: 8px 0;
}

.online-item {
  display: flex;
  gap: 12px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px 16px;
  margin-bottom: 8px;
}

.online-cover {
  width: 56px;
  height: 76px;
  object-fit: cover;
  border-radius: 4px;
  flex-shrink: 0;
  background: var(--surface-sunken);
}

.online-body {
  flex: 1;
  min-width: 0;
}

.online-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}

.online-name {
  font-size: 0.9375rem;
  margin: 0;
}

.online-author {
  color: var(--text-muted);
  font-size: 0.75rem;
}

.online-meta {
  color: var(--text-secondary);
  font-size: 0.8125rem;
  margin: 6px 0 0;
}

.online-tag {
  display: inline-block;
  margin-left: 8px;
  padding: 0 6px;
  border: 1px solid var(--border-control);
  border-radius: 4px;
  color: var(--text-muted);
}

.online-intro {
  color: var(--text-secondary);
  font-size: 0.8125rem;
  margin: 6px 0 0;
}

.online-link {
  color: var(--accent);
  font-size: 0.8125rem;
  text-decoration: none;
}

.online-link:hover {
  text-decoration: underline;
}
</style>
