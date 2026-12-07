<script setup lang="ts">
/**
 * 第 1 屏困境域单选。
 *
 * 用 3 列网格而不是单列长条：六个 480×44 的等宽长条读起来是「六行表单」，
 * 网格 + 一句例子才读成「一组可以挑的处境」。窄屏退成 2 列 / 1 列。
 *
 * 选中态 = 边框加粗 + 品牌色 + 字重，颜色不单独编码。
 */
import type { ProblemDomain } from '@/contracts/enums.js';
import { DOMAIN_OPTIONS } from '@/data/quiz.js';

defineProps<{ modelValue: ProblemDomain | null }>();

const emit = defineEmits<{ select: [domain: ProblemDomain] }>();
</script>

<template>
  <div class="domain-list">
    <button
      v-for="d in DOMAIN_OPTIONS"
      :key="d.domain"
      type="button"
      class="domain-item"
      :class="{ on: modelValue === d.domain }"
      :aria-pressed="modelValue === d.domain"
      @click="emit('select', d.domain)"
    >
      <span class="domain-name">{{ d.label }}</span>
      <span class="domain-eg">{{ d.example }}</span>
    </button>
  </div>
</template>

<style scoped>
.domain-list {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
}

.domain-item {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 6px;
  min-height: 96px;
  padding: 16px;
  text-align: left;
  border-radius: 10px;
  border: 1px solid var(--border-control);
  background: var(--surface);
  color: var(--text-primary);
  font: inherit;
  cursor: pointer;
}

.domain-item:hover {
  border-color: var(--accent);
  background: var(--surface-brand);
}

.domain-name {
  font-size: 1rem;
  font-weight: 510;
}

.domain-eg {
  font-size: 0.8125rem;
  line-height: 1.5;
  color: var(--text-muted);
}

.domain-item.on {
  border-color: var(--accent);
  border-width: 2px;
  /* 加粗边框后补回 1px，避免布局跳动 */
  padding: 15px;
  background: var(--surface-brand);
}

.domain-item.on .domain-name,
.domain-item.on .domain-eg {
  color: var(--accent);
}

@media (max-width: 640px) {
  .domain-list {
    grid-template-columns: repeat(2, 1fr);
  }
}

@media (max-width: 420px) {
  .domain-list {
    grid-template-columns: 1fr;
  }
}
</style>
