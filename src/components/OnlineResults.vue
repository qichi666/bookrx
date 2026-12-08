<script setup lang="ts">
/**
 * 在线检索结果区（网上找到的书，单独立段）。
 *
 * 与核心库 / 外围库都分开：这些书来自公网书目，没有 34 字段标注、
 * 也没有外围池的质量档，**只保证「网上真有这本书」**——所以：
 * 一、明说「未入库」；二、不给任何契合度措辞；三、每本挂源站链接。
 *
 * 档位是用户自己选的，不是我们偷偷降级：
 * - 快速（免费）：纯检索 + 规则排序，每条都写出排序依据
 * - 精准（用自己的 key）：模型重排，花的是用户自己的钱
 * 所以这里必须把「钱是谁的」说清楚，且 key 只存本地。
 */
import { computed } from 'vue';
import type { OnlineBook, OnlineSource } from '@/lib/book-search/types.js';
import type { OnlineState } from '@/lib/book-search/lookup.js';
import type { Gear, LlmConfig } from '@/lib/online-settings.js';
import GearPicker from '@/components/GearPicker.vue';

const props = withDefaults(
  defineProps<{
    state?: OnlineState;
    books: OnlineBook[];
    message?: string;
    loading: boolean;
    gear?: Gear;
    hasKey?: boolean;
    rerank?: string | null;
    config?: LlmConfig;
  }>(),
  {
    gear: 'free',
    hasKey: false,
    rerank: null,
    config: () => ({ providerId: 'zhipu', baseUrl: '', model: '' }),
  },
);

const emit = defineEmits<{
  (e: 'gear-change', payload: { gear: Gear; key?: string; config?: LlmConfig }): void;
}>();

const SOURCE_NAME: Record<OnlineSource, string> = {
  openlibrary: 'Open Library',
  googlebooks: 'Google Books',
  douban: '豆瓣',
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
  if (b.rating !== undefined) {
    const people = b.rating_count !== undefined ? ` / ${b.rating_count} 人` : '';
    parts.push(`豆瓣 ${b.rating}${people}`);
  }
  return parts.join(' · ');
}

</script>

<template>
  <!--
    没搜过就不出现档位：用户还没走到「要不要花钱」这一步，
    先把「快速 / 精准 / key」摊在入口页是技术选型前置，是噪音。
    档位属于结果的一部分——搜过之后才和结果一起出现。
  -->
  <GearPicker
    v-if="loading || state !== undefined"
    :gear="gear"
    :has-key="hasKey"
    :config="config"
    @gear-change="emit('gear-change', $event)"
  />

  <p v-if="loading" class="online-note">正在到网上找书，可能要几秒…</p>

  <template v-else-if="state !== undefined">
    <p
      v-if="state === 'vague' || state === 'error' || state === 'off' || state === 'not_book'"
      class="online-note"
    >
      {{ message }}
    </p>
    <p v-else-if="state === 'empty'" class="online-note">
      网上也没找到能对上的书。换个说法再搜，或直接去豆瓣、微信读书翻翻。
    </p>

    <template v-else-if="state === 'books' && books.length > 0">
      <h3 class="online-title">网上找到的书</h3>
      <p class="online-note">{{ lead }}</p>
      <p v-if="rerank" class="online-note">{{ rerank }}</p>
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
          <p v-if="b.why && b.why.length > 0" class="online-why">为什么是它：{{ b.why.join('；') }}</p>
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

.online-why {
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
