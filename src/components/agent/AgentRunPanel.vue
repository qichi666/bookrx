<script setup lang="ts">
/**
 * 一次 run 的结果面板。
 *
 * 纯展示：**不发起任何调用、不自己算任何判断**。
 * 它只读 `run` 里的 events / steps / output，把"跑了什么、为什么给这几本、
 * 哪里没跑成"摆出来。页面自己算一遍，就会和 trace 不一致；
 * 一旦不一致，排查时不知道该信谁。
 *
 * 三个子块各有独立组件：危机资源的文案有合规红线，排期与卡点的判据有出处，
 * 写操作确认必须由按钮产生。混在这一个文件里，这三条约束都会退化成注释。
 */
import { computed } from 'vue';
import type { AgentRun } from '@/agent/index.js';
import AgentCrisisBlock from './AgentCrisisBlock.vue';
import AgentPlanPanel from './AgentPlanPanel.vue';
import AgentConfirm from './AgentConfirm.vue';

const props = defineProps<{ run: AgentRun }>();
const emit = defineEmits<{
  (e: 'pick', value: string): void;
  (e: 'confirm', value: { book_id: string; minutes: number }): void;
}>();

const TIER_TEXT: Record<string, string> = {
  strong: '高度契合',
  worth: '较为契合',
  explore: '换个角度',
};

const DEFAULT_MINUTES = 20;

const crisis = computed(() => props.run.output.crisis);
const clarify = computed(() => props.run.output.clarify);
const activity = computed(() => props.run.output.activity);

/** 步骤条：只认 step_start，再回查同名 step_end 拿结果与耗时 */
const steps = computed(() =>
  props.run.events
    .filter((e) => e.type === 'step_start')
    .map((e) => {
      const end = props.run.events.find((x) => x.type === 'step_end' && x.step_id === e.step_id);
      return {
        id: e.step_id ?? '',
        tool: e.tool ?? '',
        ok: end?.ok ?? null,
        ms: end?.latency_ms ?? null,
        detail: end?.detail ?? '',
      };
    }),
);

/** 预填分钟数取自计划里的解析结果（"今天读了 30 分钟"里的 30），取不到用 20。 */
const suggestedMinutes = computed(() => {
  const step = props.run.plan.steps.find((s) => s.tool === 'log_progress');
  const m = step?.args['minutes'];
  return typeof m === 'number' && m > 0 ? m : DEFAULT_MINUTES;
});

const claimsOf = (bookId: string): string[] =>
  props.run.output.claims.filter((c) => c.book_id === bookId).map((c) => c.text);
</script>

<template>
  <div class="panel">
    <p class="panel-note">{{ run.output.note }}</p>

    <AgentCrisisBlock v-if="crisis !== null" :crisis="crisis" />

    <section v-if="clarify !== null" class="panel-clarify">
      <h2>{{ clarify.question }}</h2>
      <div class="panel-chips">
        <button v-for="o in clarify.options" :key="o.value" class="panel-chip" type="button" @click="emit('pick', o.value)">
          {{ o.label }}
        </button>
      </div>
    </section>

    <section v-if="steps.length > 0" class="panel-steps">
      <h2>这次做了什么</h2>
      <ol>
        <li v-for="s in steps" :key="s.id">
          <span class="panel-step-tool">{{ s.tool }}</span>
          <span class="panel-step-state">{{ s.ok === true ? '完成' : s.ok === false ? '未完成' : '进行中' }}</span>
          <span v-if="s.ms !== null" class="panel-step-ms">{{ s.ms }} ms</span>
          <span v-if="s.detail !== ''" class="panel-step-detail">{{ s.detail }}</span>
        </li>
      </ol>
    </section>

    <section v-if="activity !== null" class="panel-activity">
      <h2>本机记录</h2>
      <p>
        已有 {{ activity.sessions }} 次阅读会话，累计 {{ activity.minutes }} 分钟。
        <template v-if="activity.last_day !== null && activity.days_since_last !== null">
          最后一次在 {{ activity.last_day }}（{{ activity.days_since_last }} 天前）。
        </template>
        <template v-else-if="activity.sessions === 0">还没有任何记录。</template>
      </p>
    </section>

    <AgentPlanPanel
      :plan="run.output.plan"
      :stall="run.output.stall"
      :replan="run.output.replan"
    />

    <section v-if="run.output.books.length > 0" class="panel-books">
      <h2>按你的描述给出 {{ run.output.books.length }} 本</h2>
      <ol>
        <li v-for="b in run.output.books" :key="b.book_id" class="panel-book">
          <p class="panel-book-title">{{ b.title }}</p>
          <p class="panel-book-meta">
            {{ b.author }} · 综合分 {{ (b.score_bp / 100).toFixed(1) }} · {{ TIER_TEXT[b.tier] ?? b.tier }}
            <template v-if="b.est_reading_hours !== null"> · 约 {{ b.est_reading_hours }} 小时</template>
          </p>
          <ul class="panel-claims">
            <li v-for="(c, i) in claimsOf(b.book_id)" :key="`${b.book_id}-${i}`">{{ c }}</li>
          </ul>
        </li>
      </ol>
    </section>

    <AgentConfirm
      v-if="run.status === 'awaiting_confirm'"
      :activity="activity"
      :suggested="suggestedMinutes"
      @confirm="emit('confirm', $event)"
    />

    <p class="panel-boundary">以上是基于书目元数据与你的描述给出的建议，不构成诊断或治疗建议。</p>
  </div>
</template>

<style scoped>
.panel {
  display: grid;
  gap: 1.25rem;
}
.panel-note {
  margin: 0;
  line-height: 1.6;
  font-weight: 700;
}
.panel h2 {
  font-size: 1rem;
  font-weight: 700;
  margin: 0 0 0.5rem;
}
.panel-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.panel-chip {
  min-height: 2.75rem;
  padding: 0 0.9rem;
  font: inherit;
  text-align: left;
  color: inherit;
  background: transparent;
  border: 1px solid currentColor;
  border-radius: 0.35rem;
  cursor: pointer;
}
.panel-steps ol,
.panel-books ol {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 0.6rem;
}
.panel-steps li {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  align-items: baseline;
  font-size: 0.92rem;
}
.panel-step-tool {
  font-weight: 700;
  font-family: ui-monospace, monospace;
}
.panel-step-state,
.panel-step-ms,
.panel-step-detail {
  opacity: 0.72;
}
.panel-activity p {
  margin: 0;
  line-height: 1.6;
}
.panel-book {
  border-left: 2px solid currentColor;
  padding-left: 0.75rem;
}
.panel-book-title {
  margin: 0;
  font-weight: 700;
}
.panel-book-meta {
  margin: 0.2rem 0 0.4rem;
  font-size: 0.9rem;
  opacity: 0.72;
}
.panel-claims {
  margin: 0;
  padding-left: 1.1rem;
  font-size: 0.9rem;
  line-height: 1.6;
}
.panel-boundary {
  margin: 0;
  font-size: 0.85rem;
  opacity: 0.66;
  line-height: 1.6;
}
</style>
