<script setup lang="ts">
/**
 * 路径结果区：只输出阅读顺序参考，不做学习方案、不做疗效承诺。
 * 「AI 推断」的说明必须在视觉上独立于书目卡片，不能藏进小字里。
 *
 * 同层替代单独成段：它不是推进关系，混进「先补这块 / 接下来可以读」
 * 就是把「可以换成这本」说成「读完这本再读那本」——两回事。
 */
import { computed } from 'vue';
import type { PathStep } from '@/lib/book-search/path-search.js';

const props = defineProps<{
  steps: PathStep[];
  hasPath: boolean;
  reason?: string;
}>();

/** 有先后顺序的三段与同层替代必须分开渲染：混在一起就成了假的阅读顺序 */
const ordered = computed(() => props.steps.filter((s) => s.role !== 'peer'));
const peers = computed(() => props.steps.filter((s) => s.role === 'peer'));
const hasOrder = computed(() => ordered.value.length > 1);
const title = computed(() => (hasOrder.value ? '这本书的阅读顺序' : '同一层的其它选择'));
const disclaimer = computed(() => (hasOrder.value
  ? '以下顺序由 AI 按分类号与书目关系推断，未经人工逐本审校；只是阅读顺序参考，不是学习方案。'
  : '以下同层书目由 AI 按分类号与书目关系推断，未经人工逐本审校；只是阅读顺序参考，不是学习方案。'));
</script>

<template>
  <section v-if="hasPath && steps.length > 0" class="path">
    <h3 class="path-title">{{ title }}</h3>
    <p class="path-disclaimer">{{ disclaimer }}</p>
    <ol v-if="hasOrder" class="path-steps">
      <li v-for="(s, i) in ordered" :key="`${s.role}-${s.hit.book.id}-${i}`" class="path-step">
        <span class="path-role">{{ s.label }}</span>
        <div class="path-book">
          <strong>{{ s.hit.book.title }}</strong>
          <span class="path-author">{{ s.hit.book.authors.join(' / ') || '作者未收录' }}</span>
          <span class="path-badge">未入库</span>
          <p v-if="s.rationale" class="path-why">{{ s.rationale }}</p>
        </div>
      </li>
    </ol>
    <div v-if="peers.length > 0" class="path-peers">
      <h4 class="path-peers-title">同一层的其它选择</h4>
      <p class="path-peers-note">
        这些书和你手里这本在同一层，可以互相替换；它们不是「先补这块」或「接下来可以读」的下一步。
      </p>
      <ul class="path-peer-list">
        <li v-for="(s, i) in peers" :key="`peer-${s.hit.book.id}-${i}`" class="path-peer">
          <span class="path-role">{{ s.label }}</span>
          <div class="path-book">
            <strong>{{ s.hit.book.title }}</strong>
            <span class="path-author">{{ s.hit.book.authors.join(' / ') || '作者未收录' }}</span>
            <span class="path-badge">未入库</span>
            <p v-if="s.rationale" class="path-why">{{ s.rationale }}</p>
          </div>
        </li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.path {
  margin-top: 16px;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
}
.path-title {
  font-size: 1rem;
  margin: 0 0 8px;
}
.path-disclaimer {
  color: var(--text-muted);
  font-size: 0.75rem;
  line-height: 1.7;
  margin: 0 0 16px;
  padding: 8px 10px;
  border-left: 2px solid var(--border);
}
.path-steps {
  list-style: none;
  margin: 0;
  padding: 0;
}
.path-step {
  display: flex;
  gap: 12px;
  padding: 10px 0;
  border-top: 1px solid var(--border-soft);
}
.path-role {
  flex: 0 0 76px;
  color: var(--text-secondary);
  font-size: 0.8125rem;
  padding-top: 2px;
}
.path-book strong {
  font-size: 0.9375rem;
}
.path-author,
.path-badge {
  color: var(--text-muted);
  font-size: 0.75rem;
  margin-left: 8px;
}
.path-badge {
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 1px 5px;
}
.path-why {
  color: var(--text-secondary);
  font-size: 0.8125rem;
  line-height: 1.6;
  margin: 6px 0 0;
}
.path-peers {
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
.path-peers-title {
  font-size: 0.9375rem;
  margin: 0 0 6px;
}
.path-peers-note {
  color: var(--text-muted);
  font-size: 0.75rem;
  line-height: 1.7;
  margin: 0 0 8px;
}
.path-peer-list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.path-peer {
  display: flex;
  gap: 12px;
  padding: 8px 0;
  border-top: 1px solid var(--border-soft);
}
</style>
