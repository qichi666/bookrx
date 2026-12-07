<script setup lang="ts">
/**
 * 阅读复盘（统计页内嵌面板）。
 *
 * 为什么在统计页而不是单独一页：复盘这件事的数据源就是本机阅读记录，
 * 而记录统计与统计页是同一份口径（同一套 storage、同一套日期归一），
 * 放在一处不用在两个页面各读一遍、再各解释一遍。
 *
 * 它跑的是 agent 内核，**没有另写一套判断**：意图识别、降级追问、
 * 排期重排、危机闸门全走 `runAgent`，面板只负责收一句话、把澄清选项
 * 与确认结果原样回传。界面不重算——重算就会出现"界面说有、trace 说没有"。
 *
 * 写操作只有一处：重排会改每周可用小时与排期，必须由用户在确认卡上点确认，
 * 面板不替用户点。
 */
import { computed, ref } from 'vue';
import { clearAgentState, runAgent, type AgentAnswers, type AgentRun } from '@/agent/index.js';
import AgentRunPanel from '@/components/agent/AgentRunPanel.vue';

const open = ref(false);
const text = ref('');
const answers = ref<AgentAnswers>({});
const run = ref<AgentRun | null>(null);
const busy = ref(false);
const problem = ref('');

const dimension = computed(() => run.value?.output.clarify?.dimension ?? null);

function toggle(): void {
  open.value = !open.value;
}

async function execute(confirm?: { book_id: string; minutes: number }): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  problem.value = '';
  try {
    run.value = await runAgent({ text: text.value, answers: answers.value, confirm });
  } catch (e) {
    problem.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
}

/** 澄清选项来自 `run.output.clarify`，面板不自己造候选 */
function onPick(value: string): void {
  if (dimension.value === 'domain') {
    answers.value = { ...answers.value, domain: value as AgentAnswers['domain'] };
  } else if (dimension.value === 'tags') {
    answers.value = {
      ...answers.value,
      tags: [value] as AgentAnswers['tags'],
      primary: value as AgentAnswers['primary'],
    };
  }
  void execute();
}

/** 确认只能来自用户点按钮，面板不推断"他应该同意了吧" */
function onConfirm(payload: { book_id: string; minutes: number }): void {
  void execute(payload);
}

function reset(): void {
  clearAgentState();
  answers.value = {};
  run.value = null;
  text.value = '';
  problem.value = '';
}
</script>

<template>
  <section class="review">
    <button type="button" class="btn-ghost review-toggle" @click="toggle">
      {{ open ? '收起复盘' : '阅读复盘' }}
    </button>

    <div v-if="open" class="review-body">
      <p class="review-hint">
        问我「我最近读得怎么样」，或「读不动了，帮我重排」。复盘只读本机记录；
        真要改排期，会先给你一张确认卡。
      </p>
      <textarea
        v-model="text"
        class="review-input"
        rows="2"
        maxlength="200"
        aria-label="想复盘什么"
        placeholder="例如：我最近读得怎么样"
      />
      <div class="review-actions">
        <button type="button" class="btn-primary" :disabled="busy" @click="execute()">
          {{ busy ? '正在复盘' : '开始复盘' }}
        </button>
        <button type="button" class="btn-ghost" @click="reset">重新开始</button>
      </div>
      <p v-if="problem !== ''" class="review-error">{{ problem }}</p>
      <AgentRunPanel v-if="run !== null" :run="run" @pick="onPick" @confirm="onConfirm" />
    </div>
  </section>
</template>

<style scoped>
.review {
  margin: 20px 0;
}

.review-toggle {
  min-height: 2.75rem;
}

.review-body {
  margin-top: 12px;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
}

.review-hint {
  margin: 0 0 10px;
  color: var(--text-secondary);
  font-size: 0.8125rem;
  line-height: 1.6;
}

.review-input {
  width: 100%;
  box-sizing: border-box;
  padding: 10px 12px;
  font: inherit;
  line-height: 1.6;
  color: var(--text-primary);
  background: var(--surface);
  border: 1px solid var(--border-control);
  border-radius: 6px;
}

.review-actions {
  display: flex;
  gap: 8px;
  margin-top: 10px;
  flex-wrap: wrap;
}

.review-error {
  margin: 10px 0 0;
  color: var(--text-primary);
  font-weight: 700;
}
</style>
