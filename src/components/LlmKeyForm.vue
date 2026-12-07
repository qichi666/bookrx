<script setup lang="ts">
/**
 * 精准档的接入表单：选厂商、填 key、覆盖地址与模型名。
 *
 * 为什么单独成组件：这一段有两类职责——「让用户选得对」（厂商下拉、
 * 默认模型提示、缺项当场报错）与「把选择变成一份配置」（providerId /
 * baseUrl / model）。它有自己的状态（草稿、校验），也有自己的失败模式
 * （拉不到厂商表、选了「其他」却没填地址）。塞进 GearPicker 会让那个组件
 * 同时管档位与表单两件事，谁都说不清。
 *
 * 表单只做两件事，不做第三件：**它不替用户决定用哪家**。默认给智谱是因为
 * 它的免费模型申请下来就能用、不绑卡；换成哪家由用户点。
 */
import { computed, ref } from 'vue';
import type { LlmConfig } from '@/lib/online-settings.js';
import { loadProviders, type LlmProvider } from '@/lib/llm-providers.js';

const props = withDefaults(
  defineProps<{ hasKey?: boolean; config?: LlmConfig }>(),
  {
    hasKey: false,
    config: () => ({ providerId: 'zhipu', baseUrl: '', model: '' }),
  },
);

const emit = defineEmits<{
  (e: 'submit', payload: { key?: string; config: LlmConfig }): void;
  (e: 'cancel'): void;
}>();

const draftKey = ref('');
const formError = ref('');
const providers = ref<LlmProvider[]>([]);
const providerId = ref(props.config.providerId);
const modelDraft = ref(props.config.model);
const baseUrlDraft = ref(props.config.baseUrl);
const customAddress = ref(
  props.config.baseUrl.length > 0 || props.config.providerId === 'custom',
);

const current = computed<LlmProvider | null>(
  () => providers.value.find((p) => p.id === providerId.value) ?? null,
);
const isCustom = computed(() => providerId.value === 'custom');
const keyHint = computed(() => current.value?.keyHint ?? '从厂商控制台复制 API key');
/**
 * 模型名输入框的提示。
 *
 * 已知厂商：留空就用表里的默认模型（服务端会补上），所以写成「留空用默认（…）」。
 * 选「其他」时没有默认可借，留空就是错的——这时必须明说「必填」。
 */
const modelPlaceholder = computed(() => {
  const m = current.value?.defaultModel ?? '';
  if (m.length === 0) return '必填：模型名，例如 glm-4-flash';
  return `留空用默认（${m}）`;
});

/** 取厂商表；已经取过就不再取 */
async function ensureProviders(): Promise<void> {
  if (providers.value.length > 0) return;
  const list = await loadProviders();
  // 用户存过的厂商即使不在最新列表里，也要留在下拉里：不然会静默换掉他的选择
  if (!list.some((p) => p.id === providerId.value)) {
    providers.value = [
      { id: providerId.value, label: providerId.value, baseUrl: '', defaultModel: '', keyHint: '' },
      ...list,
    ];
    return;
  }
  providers.value = list;
}

void ensureProviders();

/** 换厂商时，之前那份覆盖用的地址与模型名就不作数了 */
function onProviderChange(): void {
  modelDraft.value = '';
  baseUrlDraft.value = '';
  // 选了「其他」就必须填地址：这时直接把地址框亮出来，
  // 否则用户会撞上「得填接口地址」的错误提示，却看不到能填的输入框。
  customAddress.value = providerId.value === 'custom';
}

function submit(): void {
  const key = draftKey.value.trim();
  if (key.length === 0 && !props.hasKey) {
    formError.value = '填上 key 才能用精准档。';
    return;
  }
  const baseUrl = customAddress.value ? baseUrlDraft.value.trim() : '';
  const model = modelDraft.value.trim();
  // 选了「其他」就得把地址与模型名都填全：这两样没有默认值可借，
  // 缺了服务端只能报错，而报错对用户来说等于「精准档莫名其妙不生效」。
  if (isCustom.value && baseUrl.length === 0) {
    formError.value = '选「其他」就得自己填接口地址。';
    return;
  }
  if (isCustom.value && model.length === 0) {
    formError.value = '选「其他」就得自己填模型名。';
    return;
  }
  const config: LlmConfig = { providerId: providerId.value, baseUrl, model };
  const payload: { key?: string; config: LlmConfig } = { config };
  if (key.length > 0) payload.key = key;
  emit('submit', payload);
  draftKey.value = '';
  formError.value = '';
}
</script>

<template>
  <form class="key-form" @submit.prevent="submit">
    <p class="key-note">
      精准档要把候选书单交给模型重排，花的是你自己的额度。哪家都行——只要它兼容
      OpenAI 的接口（智谱、DeepSeek、通义、Kimi、硅基流动、OpenAI 都能），填上 key
      就能用。key 只存在这台设备的浏览器里，不上传、不写日志；公共电脑上别填。
    </p>

    <label class="key-field">
      <span class="key-label">用哪家</span>
      <select v-model="providerId" class="key-select" @change="onProviderChange">
        <option v-for="p in providers" :key="p.id" :value="p.id">{{ p.label }}</option>
      </select>
    </label>

    <label class="key-field">
      <span class="key-label">API key</span>
      <input
        v-model="draftKey"
        class="key-input"
        type="password"
        autocomplete="off"
        :placeholder="hasKey ? '已经存过一个，留空就沿用' : '粘贴你的 key'"
        aria-label="模型 API key"
      />
      <span class="key-hint">{{ keyHint }}</span>
    </label>

    <label class="key-field">
      <span class="key-label">模型名</span>
      <input
        v-model="modelDraft"
        class="key-input"
        type="text"
        autocomplete="off"
        :placeholder="modelPlaceholder"
        aria-label="模型名"
      />
    </label>

    <div class="key-field">
      <label class="key-check">
        <input v-model="customAddress" type="checkbox" />
        <span>自己指定接口地址</span>
      </label>
      <input
        v-if="customAddress"
        v-model="baseUrlDraft"
        class="key-input"
        type="url"
        autocomplete="off"
        placeholder="https://…/v1"
        aria-label="接口地址"
      />
    </div>

    <p v-if="formError" class="key-error">{{ formError }}</p>

    <div class="key-row">
      <button type="submit" class="btn-primary" :disabled="draftKey.trim().length === 0 && !hasKey">
        保存并重搜
      </button>
      <button type="button" class="btn-ghost" @click="emit('cancel')">先不用</button>
    </div>
  </form>
</template>

<style scoped>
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
  margin: 0 0 10px;
}

.key-field {
  display: block;
  margin-bottom: 10px;
}

.key-label {
  display: block;
  color: var(--text-secondary);
  font-size: 0.75rem;
  margin-bottom: 4px;
}

.key-hint {
  display: block;
  color: var(--text-muted);
  font-size: 0.6875rem;
  margin-top: 3px;
}

.key-input,
.key-select {
  width: 100%;
  min-height: 36px;
  padding: 6px 10px;
  border-radius: 6px;
  border: 1px solid var(--border-control);
  background: var(--surface);
  color: var(--text-primary);
  font: inherit;
  font-size: 0.8125rem;
}

.key-check {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text-secondary);
  font-size: 0.75rem;
  margin-bottom: 6px;
  cursor: pointer;
}

.key-error {
  color: var(--danger);
  font-size: 0.75rem;
  margin: 0 0 8px;
}

.key-row {
  display: flex;
  gap: 8px;
  align-items: center;
}
</style>
