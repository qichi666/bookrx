<script setup lang="ts">
/**
 * 排期与卡点块。
 *
 * 三块数据摆在一起，是因为它们回答的是同一个问题的三个面：
 * "这几周排成什么样、卡在哪、改完是什么样"。
 * 分开摆会让人自己去对数字——而对照本来就是这一块唯一的用处。
 *
 * 纯展示，不算任何东西：周数、小时、超载量都来自工具返回，
 * 界面重算一遍就会出现"面板说 6 小时、trace 说 5.5"。
 */
import { computed } from 'vue';
import type { PlanSummary, ReplanSummary, StallSummary } from '@/agent/index.js';

const props = defineProps<{
  plan: PlanSummary | null;
  stall: StallSummary | null;
  replan: ReplanSummary | null;
}>();

const STALL_TEXT: Record<string, string> = {
  no_record: '还没有记录',
  stalled: '断档',
  overloaded: '排期超载',
  on_track: '节奏还在',
};

const stallLabel = computed(() => {
  if (props.stall === null) return '';
  return STALL_TEXT[props.stall.kind] ?? props.stall.kind;
});

const planEmpty = computed(() => props.plan !== null && props.plan.queued === 0);

/** 队列为空时没有"第一本"，不能写成《》：宁可说"没得重排"，也不摆一对空书名号 */
const replanLine = computed(() => {
  if (props.replan === null) return '';
  if (props.replan.first_title === '') return '队列里还没有书，这次没有可重排的东西。';
  return `换了 ${props.replan.swapped} 本 · 第一本仍是《${props.replan.first_title}》`;
});
</script>

<template>
  <section v-if="plan !== null" class="plan">
    <h2>四周排期</h2>
    <p v-if="planEmpty" class="plan-hint">
      想读队列还是空的。先在书目页存几本想读的，排期才有东西可排。
    </p>
    <template v-else>
      <p class="plan-meta">
        队列 {{ plan.queued }} 本 · 合计 {{ plan.total_hours }} 小时
        <template v-if="plan.overflow > 0"> · 四周装不下 {{ plan.overflow }} 本</template>
        <template v-if="plan.estimated > 0"> · 其中 {{ plan.estimated }} 本缺时长，按 6 小时估</template>
      </p>
      <ol class="plan-weeks">
        <li v-for="w in plan.weeks" :key="w.week">
          <span class="plan-week">第 {{ w.week }} 周</span>
          <span class="plan-hours">{{ w.hours }} 小时</span>
          <span class="plan-titles">{{ w.titles.length === 0 ? '这周没排书' : w.titles.join('、') }}</span>
        </li>
      </ol>
    </template>
  </section>

  <section v-if="stall !== null" class="stall">
    <h2>卡点判断</h2>
    <p class="stall-line"><span class="stall-kind">{{ stallLabel }}</span><span class="stall-sep"> · </span>{{ stall.reason }}</p>
    <p v-if="stall.kind === 'overloaded'" class="stall-hint">
      这一条是可改的：说一句"帮我重排"，我就把排不下的尾部换掉，第一本不动。
    </p>
    <p v-else-if="stall.kind === 'stalled'" class="stall-hint">
      断档通常不是意志问题。把第一周减到一本，先让"打开书"这件事重新发生。
    </p>
  </section>

  <section v-if="replan !== null" class="replan">
    <h2>重排之后</h2>
    <p class="replan-meta">{{ replanLine }}</p>
    <p class="replan-note">{{ replan.note }}</p>
    <ol class="plan-weeks">
      <li v-for="w in replan.weeks" :key="`r-${w.week}`">
        <span class="plan-week">第 {{ w.week }} 周</span>
        <span class="plan-hours">{{ w.hours }} 小时</span>
        <span class="plan-titles">{{ w.titles.length === 0 ? '这周没排书' : w.titles.join('、') }}</span>
      </li>
    </ol>
    <p class="replan-hint">这只是建议排期，不会自动改你的想读队列。</p>
  </section>
</template>

<style scoped>
.plan h2,
.stall h2,
.replan h2 {
  font-size: 1rem;
  font-weight: 700;
  margin: 0 0 0.5rem;
}
.plan-meta,
.plan-hint,
.stall-hint,
.replan-meta,
.replan-note,
.replan-hint {
  margin: 0 0 0.5rem;
  font-size: 0.9rem;
  line-height: 1.6;
  opacity: 0.72;
}
.plan-weeks {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 0.35rem;
}
.plan-weeks li {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  align-items: baseline;
  font-size: 0.9rem;
}
.plan-week {
  font-weight: 700;
  min-width: 4.5rem;
}
.plan-hours {
  opacity: 0.72;
  min-width: 4rem;
}
.plan-titles {
  flex: 1 1 12rem;
}
.stall-line {
  margin: 0 0 0.5rem;
  line-height: 1.6;
}
.stall-kind {
  font-weight: 700;
}
/* 分隔符写进 DOM，不靠 margin：早先只有 margin-right，
   截图里读起来像「排期超载四周排不下 1 本」——视觉间距在窄屏被吃掉后就成了一个词。 */
.stall-sep {
  opacity: 0.72;
}
</style>
