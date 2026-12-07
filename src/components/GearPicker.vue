<script setup lang="ts">
/**
 * 档位选择器：免费 / 精准，以及精准档要 key 的那一步。
 *
 * 单独成组件的原因不只是行数：这段逻辑（何时要 key、key 存哪里、
 * 说清「花的是谁的钱」）是这个产品最容易让用户误解的地方，
 * 值得一个能被单独测试和单独评审的位置。
 */
import { ref } from 'vue';
import { GEAR_LABEL, type Gear } from '@/lib/online-settings.js';

const props = withDefaults(defineProps<{ gear?: Gear; hasKey?: boolean }>(), {
  gear: 'free',
  hasKey: false,
});

const emit = defineEmits<{ (e: 'gear-change', payload: { gear: Gear; key?: string }): void }>();

const draftKey = ref('');
const editingKey = ref(false);

function pick(next: Gear): void {
  if (next === 'precise' && !props.hasKey) {
    editingKey.value = true;
    return;
  }
  emit('gear-change', { gear: next });
}

function submit(): void {
  const key = draftKey.value.trim();
  if (key.length === 0) return;
  emit('gear-change', { gear: 'precise', key });
  draftKey.value = '';
  editingKey.value = false;
}
</script>

<template>
  <div class="gear-bar" role="group" aria-label="在线检索档位">
    <span class="gear-label">联网检索</span>
    <button
      type="button"
      class="gear-btn"
      :class="{ 'gear-on': gear === 'free' }"
      @click="pick('free')"
    >
      {{ GEAR_LABEL.free }}
    </button>
    <button
      type="button"
      class="gear-btn"
      :class="{ 'gear-on': gear === 'precise' }"
      @click="pick('precise')"
    >
      {{ GEAR_LABEL.precise }}
    </button>
    <span v-if="gear === 'free'" class="gear-hint">按书名与评分排，可能不够准</span>
    <span v-else-if="hasKey" class="gear-hint">排序由你的 key 完成，费用走你的账户</span>
  </div>

  <form v-if="editingKey" class="key-form" @submit.prevent="submit">
    <p class="key-note">
      精准档要把候选书单交给模型重排，花的是你自己的额度。目前只接智谱 GLM
      （默认 glm-4-flash，单次花费很低），别家的 key 会调不通。key 只存在这台设备的
      浏览器里，不上传、不写日志；公共电脑上别填。
    </p>
    <div class="key-row">
      <input
        v-model="draftKey"
        class="key-input"
        type="password"
        autocomplete="off"
        placeholder="粘贴智谱 GLM 的 key"
        aria-label="模型 API key"
      />
      <button type="submit" class="btn-primary" :disabled="draftKey.trim().length === 0">保存并重搜</button>
    </div>
  </form>
</template>

<style scoped>
.gear-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin: 12px 0 8px;
}

.gear-label {
  color: var(--text-muted);
  font-size: 0.75rem;
}

.gear-btn {
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid var(--border-control);
  background: var(--surface);
  color: var(--text-secondary);
  font-size: 0.75rem;
  cursor: pointer;
}

.gear-on {
  border-color: var(--accent);
  color: var(--accent);
}

.gear-hint {
  color: var(--text-muted);
  font-size: 0.75rem;
}

.key-form {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px 16px;
  margin-bottom: 8px;
}

.key-note {
  color: var(--text-secondary);
  font-size: 0.75rem;
  margin: 0 0 8px;
}

.key-row {
  display: flex;
  gap: 8px;
}

.key-input {
  flex: 1;
  min-height: 36px;
  padding: 6px 10px;
  border-radius: 6px;
  border: 1px solid var(--border-control);
  background: var(--surface);
  color: var(--text-primary);
  font: inherit;
}
</style>
