<script setup lang="ts">
/**
 * 档位选择器：免费 / 精准，以及精准档要 key 的那一步。
 *
 * 上一版这里写死了「目前只接智谱 GLM，别家的 key 会调不通」。那句话与其说是
 * 产品限制，不如说是把一个 bug 包装成了限制：baseUrl 与 model 根本没往下传，
 * 谁家的 key 都调不通，用户连切换入口都没有。现在改成厂商下拉——凡是兼容
 * OpenAI 协议的厂商都能填，选「其他」还能自己填地址与模型名。
 *
 * 厂商列表从服务端拉（真源在 server/rank/providers.mjs）。前端不另存一份：
 * 两份一旦走偏，就会出现「服务端改了端点、前端照旧填」，用户填了 key 调不通，
 * 界面上完全看不出原因。
 */
import { ref } from 'vue';
import { GEAR_HINT, GEAR_LABEL, type Gear, type LlmConfig } from '@/lib/online-settings.js';
import LlmKeyForm from '@/components/LlmKeyForm.vue';

const props = withDefaults(
  defineProps<{ gear?: Gear; hasKey?: boolean; config?: LlmConfig }>(),
  {
    gear: 'free',
    hasKey: false,
    config: () => ({ providerId: 'zhipu', baseUrl: '', model: '' }),
  },
);

const emit = defineEmits<{
  (e: 'gear-change', payload: { gear: Gear; key?: string; config?: LlmConfig }): void;
}>();

const editingKey = ref(false);

/** 三档按代价从低到高排：越往右越贵 */
const GEARS: readonly Gear[] = ['free', 'enhanced', 'precise'];

function pick(next: Gear): void {
  if (next === 'precise' && !props.hasKey) {
    editingKey.value = true;
    return;
  }
  emit('gear-change', { gear: next });
}

/** 表单交上来的配置直接带走：厂商与模型名要跟这次请求一起生效 */
function onFormSubmit(payload: { key?: string; config: LlmConfig }): void {
  editingKey.value = false;
  const out: { gear: Gear; key?: string; config: LlmConfig } = { gear: 'precise', config: payload.config };
  if (payload.key !== undefined) out.key = payload.key;
  emit('gear-change', out);
}
</script>

<template>
  <div class="gear-bar" role="group" aria-label="在线检索档位">
    <span class="gear-label">联网检索</span>
    <button
      v-for="g in GEARS"
      :key="g"
      type="button"
      class="gear-btn"
      :class="{ 'gear-on': gear === g }"
      @click="pick(g)"
    >
      {{ GEAR_LABEL[g] }}
    </button>
    <span class="gear-hint">{{ GEAR_HINT[gear] }}</span>
    <button v-if="gear === 'precise'" type="button" class="gear-link" @click="editingKey = true">
      换厂商
    </button>
  </div>

  <LlmKeyForm
    v-if="editingKey"
    :has-key="hasKey"
    :config="config"
    @submit="onFormSubmit"
    @cancel="editingKey = false"
  />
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

.gear-link {
  border: 0;
  background: none;
  padding: 0;
  color: var(--accent);
  font-size: 0.75rem;
  cursor: pointer;
  text-decoration: underline;
}
</style>
