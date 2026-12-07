<script setup lang="ts">
/**
 * 危机资源块。
 *
 * 单独成组件的原因很实际：这块的文案有**独立的合规红线**
 * （不承诺、不引导回书单、不把阅读当疗法），`tools/copy-audit.mjs`
 * 也是按文件名含 `crisis` 来收窄规则的。把它混在通用面板里，
 * 那些规则就得放宽到整块面板上——而放宽的规则最终会被关掉。
 */
import type { CrisisSummary } from '@/agent/index.js';
import CrisisContacts from '@/components/CrisisContacts.vue';

defineProps<{ crisis: CrisisSummary }>();
</script>

<template>
  <section class="crisis">
    <h2>先联系得上人，比读书要紧</h2>
    <p>这次没有给书目。下面是能直接拨出去的号码，手机上点一下就能打通。</p>
    <ul class="tel">
      <li v-for="c in crisis.channels" :key="c.name">
        <span class="tel-name">{{ c.name }}</span>
        <CrisisContacts :resource="c" />
      </li>
    </ul>
  </section>
</template>

<style scoped>
.crisis {
  border: 2px solid currentColor;
  border-radius: 0.35rem;
  padding: 0.9rem 1rem;
}
.crisis h2 {
  font-size: 1rem;
  font-weight: 700;
  margin: 0 0 0.5rem;
}
.tel {
  list-style: none;
  margin: 0.5rem 0 0;
  padding: 0;
  display: grid;
  gap: 0.4rem;
}
.tel li {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
  align-items: baseline;
}
.tel-name {
  opacity: 0.72;
}
</style>
