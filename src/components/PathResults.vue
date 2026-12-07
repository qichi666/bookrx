<script setup lang="ts">
/**
 * 路径结果区：只输出阅读顺序参考，不做学习方案、不做疗效承诺。
 * 「AI 推断」的说明必须在视觉上独立于书目卡片，不能藏进小字里。
 *
 * 三段必须分开渲染，混在一起就是把三件不同的事说成一件：
 *   order（前置 / 进阶）—— AI 推断的先后关系，才需要「未经审校」的声明
 *   author（同作者）      —— 书自带的硬事实，不是推断，也不是顺序
 *   peer（同层替代）      —— 可以换成这本，不是读完这本再读那本
 *
 * 锚点书单独一行置顶：用户在问「看完这本读什么」，先得让他确认
 * 「你说的是这本」；锚点认错了，后面排得再整齐也是错的。
 */
import { computed } from 'vue';
import type { PathStep } from '@/lib/book-search/path-search.js';

const props = defineProps<{
  steps: PathStep[];
  hasPath: boolean;
  reason?: string;
}>();

const current = computed(() => props.steps.find((s) => s.role === 'current') ?? null);
const ordered = computed(() => props.steps.filter((s) => s.role === 'prereq' || s.role === 'next'));
const authors = computed(() => props.steps.filter((s) => s.role === 'author'));
const peers = computed(() => props.steps.filter((s) => s.role === 'peer'));
const hasOrder = computed(() => ordered.value.length > 0);

const DISCLAIMER = '以下顺序由 AI 按分类号与书目关系推断，未经人工逐本审校；只是阅读顺序参考，不是学习方案。';

function authorLine(step: PathStep): string {
  return step.hit.book.authors.join(' / ') || '作者未收录';
}
</script>

<template>
  <section v-if="hasPath && steps.length > 0" class="path">
    <div v-if="current" class="path-current">
      <span class="path-role">{{ current.label }}</span>
      <div class="path-book">
        <strong>{{ current.hit.book.title }}</strong>
        <span class="path-author">{{ authorLine(current) }}</span>
        <span class="path-badge">未入库</span>
      </div>
    </div>

    <template v-if="hasOrder">
      <h3 class="path-title">这本书的阅读顺序</h3>
      <p class="path-disclaimer">{{ DISCLAIMER }}</p>
      <ol class="path-steps">
        <li v-for="(s, i) in ordered" :key="`${s.role}-${s.hit.book.id}-${i}`" class="path-step">
          <span class="path-role">{{ s.label }}</span>
          <div class="path-book">
            <strong>{{ s.hit.book.title }}</strong>
            <span class="path-author">{{ authorLine(s) }}</span>
            <span class="path-badge">未入库</span>
            <p v-if="s.rationale" class="path-why">{{ s.rationale }}</p>
          </div>
        </li>
      </ol>
    </template>

    <div v-if="authors.length > 0" class="path-group path-authors">
      <h4 class="path-group-title">同一个作者的其他书</h4>
      <p class="path-group-note">
        这本的阅读顺序还没整理好。同一个作者是书自带的硬事实，不需要推断——想接着读这位作者的东西，从这里挑。
      </p>
      <ul class="path-list path-author-list">
        <li v-for="(s, i) in authors" :key="`author-${s.hit.book.id}-${i}`" class="path-row path-author-row">
          <span class="path-role">{{ s.label }}</span>
          <div class="path-book">
            <strong>{{ s.hit.book.title }}</strong>
            <span class="path-author">{{ authorLine(s) }}</span>
            <span class="path-badge">未入库</span>
            <p v-if="s.rationale" class="path-why">{{ s.rationale }}</p>
          </div>
        </li>
      </ul>
    </div>

    <div v-if="peers.length > 0" class="path-group path-peers">
      <h4 class="path-group-title">同一层的其它选择</h4>
      <p class="path-group-note">
        这些书和你手里这本在同一层，可以互相替换；它们不是「先补这块」或「接下来可以读」的下一步。
      </p>
      <ul class="path-list path-peer-list">
        <li v-for="(s, i) in peers" :key="`peer-${s.hit.book.id}-${i}`" class="path-row path-peer">
          <span class="path-role">{{ s.label }}</span>
          <div class="path-book">
            <strong>{{ s.hit.book.title }}</strong>
            <span class="path-author">{{ authorLine(s) }}</span>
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
.path-current {
  display: flex;
  gap: 12px;
  padding: 0 0 12px;
  border-bottom: 1px solid var(--border);
}
.path-current .path-book strong {
  font-size: 1rem;
}
.path-title {
  font-size: 1rem;
  margin: 16px 0 8px;
}
.path-disclaimer {
  color: var(--text-muted);
  font-size: 0.75rem;
  line-height: 1.7;
  margin: 0 0 16px;
  padding: 8px 10px;
  border-left: 2px solid var(--border);
}
.path-steps,
.path-list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.path-step,
.path-row {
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
.path-group {
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
.path-group-title {
  font-size: 0.9375rem;
  margin: 0 0 6px;
}
.path-group-note {
  color: var(--text-muted);
  font-size: 0.75rem;
  line-height: 1.7;
  margin: 0 0 8px;
}
</style>
