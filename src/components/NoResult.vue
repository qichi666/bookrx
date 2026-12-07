<script setup lang="ts">
/**
 * 空态：本地与在线都没有结果时，给用户一个能继续走的路。
 *
 * 为什么强调「库里」而不是「没有这本书」：我们只知道自己库里没有，
 * 不能替整个互联网下结论。所以文案是「库里没找到」，并给三个站外入口。
 */
import { computed } from 'vue';
import { outsideSearchTerm } from '@/lib/book-search/nl-parse.js';
import { bookDouban, bookOpenLibrary, bookWeread } from '@/lib/book-search/links.js';

const props = defineProps<{ query: string }>();

/** 外链只带抽出来的词：整句搜出去必然 0 结果，等于把失败转嫁给用户 */
const term = computed(() => outsideSearchTerm(props.query));
const douban = computed(() => bookDouban(term.value));
const weread = computed(() => bookWeread(term.value));
const openlibrary = computed(() => bookOpenLibrary(term.value));
</script>

<template>
  <div class="search-empty">
    <p class="empty-lead">库里没找到和「{{ term }}」相关的书。</p>
    <p class="empty-links">
      去外面找找：
      <a :href="douban" target="_blank" rel="noopener noreferrer">豆瓣</a> ·
      <a :href="weread" target="_blank" rel="noopener noreferrer">微信读书</a> ·
      <a :href="openlibrary" target="_blank" rel="noopener noreferrer">OpenLibrary</a>
    </p>
    <p class="empty-quiz">或者回答下面 4 个小问题，我们对你的处境来推荐。</p>
  </div>
</template>

<style scoped>
.search-empty {
  background: var(--surface);
  border: 1px dashed var(--border);
  border-radius: 10px;
  padding: 16px;
  margin-top: 12px;
}

.empty-lead {
  margin: 0 0 8px;
}

.empty-links,
.empty-quiz {
  color: var(--text-secondary);
  font-size: 0.8125rem;
  margin: 0 0 6px;
}

.empty-links a {
  color: var(--accent);
  text-decoration: none;
}
</style>
