<script setup lang="ts">
/**
 * 首页工作台（F1，2026-12-06 重构）。
 *
 * 这一页只回答一个问题：「我现在卡在哪，给我一本读得下去的」。
 * 所以结构是三层，且**不再出现第二排入口**：
 *   ① 主任务——开始诊断（或先导入自己的书）；
 *   ② 可信度——书库规模数字；
 *   ③ 今天——只有这里才有的动态内容（接着读 / 每日一句）。
 *
 * 早先这里的四张功能卡（书库 / 书架 / 统计 / 怎么读书）与全局导航**完全重复**：
 * 同一个入口在一屏里出现两次，导航反而失去"地图"的作用。
 * 参照 Whichbook / StoryGraph 的分法——「发现」和「追踪」分属两个入口，
 * 首页只做发现，追踪交给顶部导航——卡片整排撤掉。
 */
import { computed } from 'vue';
import TodayPanel from './TodayPanel.vue';
import { SEED_BOOKS } from '@/data/catalog.js';

/**
 * 用事件而不是 `<a href="#quiz-start">`：本应用是 **hash 路由**，
 * 任何 `#xxx` 都会被当成路由地址，点了会跳到一个不存在的页面。
 *
 * `search` 是第二条出口：用户明确不填问卷时，不能把他塞回第一屏。
 * 这个按钮和它的样式都留在这里，而不是散在 QuizView 里——
 * 它属于工作台的「还有别的路」，不属于问卷。
 */
const emit = defineEmits<{ start: []; search: [] }>();

const bookCount = computed(() => SEED_BOOKS.length);
/** 去重后的困境标签数。从数据算，不写死——书库变了这个数自己会变 */
const tagCount = computed(() => {
  const s = new Set<string>();
  for (const b of SEED_BOOKS) for (const t of b.problem_tags ?? []) s.add(t.tag);
  return s.size;
});
</script>

<template>
  <section class="workbench">
    <!--
      品牌标记「路径之书」：一本合上的书，一条曲线自书顶升起指向一枚光点——
      正是这一页的承诺「从你卡住的地方，指向一本读得下去的书」。
      配色走项目 token：书与曲线用 --accent，光点用 --text-primary，
      所以浅色 / 深色主题下都成立，不需要两套资源。
      aria-hidden：纯装饰，旁边的标题已经把话说完了，读屏不必重复。
    -->
    <svg
      class="wb-logo"
      viewBox="0 0 120 120"
      aria-hidden="true"
      focusable="false"
    >
      <rect
        x="26" y="54" width="68" height="46" rx="3"
        fill="none" stroke="var(--accent)" stroke-width="2.5"
      />
      <path d="M60 54 V100" stroke="var(--accent)" stroke-width="2" fill="none" />
      <path
        d="M34 68 h18 M34 78 h14"
        stroke="var(--accent)" stroke-width="2" stroke-linecap="round" fill="none"
      />
      <path
        d="M60 54 C60 36 74 32 84 26"
        stroke="var(--accent)" stroke-width="2.5" stroke-linecap="round" fill="none"
      />
      <circle cx="88" cy="23" r="9" fill="none" stroke="var(--accent)" stroke-width="1" opacity="0.35" />
      <circle cx="88" cy="23" r="5" fill="var(--text-primary)" />
    </svg>
    <p class="wb-eyebrow">按你现在卡住的地方找书</p>
    <h1 class="wb-title">先说你最近怎么了，<br />再给你一本读得下去的。</h1>
    <p class="wb-lead">
      四屏问题，大约两分钟。<br />
      答案只用来算推荐，存在你自己的浏览器里，没有账号也没有上传。
    </p>

    <div class="wb-cta">
      <button type="button" class="btn-primary wb-start" @click="emit('start')">开始诊断</button>
      <p class="wb-alt">
        <router-link class="wb-second" to="/import">导入一本你自己的书</router-link>
        <span class="wb-dot" aria-hidden="true">·</span>
        <button type="button" class="wb-direct" @click="emit('search')">不填问卷，直接搜</button>
      </p>
    </div>

    <p class="wb-numbers">
      <span><strong>{{ bookCount }}</strong> 本书</span>
      <span aria-hidden="true">·</span>
      <span><strong>{{ tagCount }}</strong> 类困境</span>
      <span aria-hidden="true">·</span>
      <span>每本 <strong>34</strong> 项人工标注</span>
    </p>

    <TodayPanel />
  </section>
</template>

<style scoped src="../../styles/home-workbench.css"></style>
