<script setup lang="ts">
/**
 * 写操作的确认卡。
 *
 * 这张卡存在的唯一理由：`log_progress` 会改用户数据，而**确认只能来自按钮**。
 * 所以它必须同时满足三件事，缺一件就等于让用户闭着眼睛签：
 *  ① 说清要写什么（哪一本、多少分钟）；
 *  ② 候选书目是**本机真实存在的 id**，不让用户手填；
 *  ③ 写之前什么都不做——点了按钮才发 `confirm`。
 *
 * 分钟数默认取 "今天读了 30 分钟" 里解析出来的值，取不到就是 20：
 * 预填是界面的事，解析层不替用户编数字。
 */
import { computed, ref, watch } from 'vue';
import type { ActivitySummary } from '@/agent/index.js';

const props = defineProps<{ activity: ActivitySummary | null; suggested: number }>();
const emit = defineEmits<{ (e: 'confirm', value: { book_id: string; minutes: number }): void }>();

const MIN_MINUTES = 1;
const MAX_MINUTES = 600;

const minutes = ref(props.suggested);
watch(
  () => props.suggested,
  (v) => {
    minutes.value = v;
  },
);

const candidates = computed(() => props.activity?.recent_books ?? []);
const valid = computed(
  () => Number.isInteger(minutes.value) && minutes.value >= MIN_MINUTES && minutes.value <= MAX_MINUTES,
);

function pick(bookId: string): void {
  if (!valid.value) return;
  emit('confirm', { book_id: bookId, minutes: minutes.value });
}
</script>

<template>
  <section class="confirm">
    <h2>记一条阅读时长</h2>
    <p class="confirm-lead">这一步会写进本机记录，不点按钮就不会写。</p>

    <label class="confirm-field">
      <span>读了多少分钟</span>
      <input v-model.number="minutes" type="number" :min="MIN_MINUTES" :max="MAX_MINUTES" step="1" inputmode="numeric" />
    </label>
    <p v-if="!valid" class="confirm-warn">分钟数要在 {{ MIN_MINUTES }} 到 {{ MAX_MINUTES }} 之间，且是整数。</p>

    <template v-if="candidates.length > 0">
      <p class="confirm-lead">记到哪一本：</p>
      <div class="confirm-books">
        <button
          v-for="b in candidates"
          :key="b.book_id"
          class="confirm-book"
          type="button"
          :disabled="!valid"
          @click="pick(b.book_id)"
        >
          {{ b.title }}
        </button>
      </div>
    </template>
    <p v-else class="confirm-lead">
      本机还没有读过任何一本，所以没有能关联的书。先去阅读器读一次（它会把这次阅读记下来），
      或者先让我推荐几本、存进想读之后再回来记。
    </p>
  </section>
</template>

<style scoped>
.confirm {
  border: 1px solid currentColor;
  border-radius: 0.35rem;
  padding: 0.9rem 1rem;
  display: grid;
  gap: 0.5rem;
}
.confirm h2 {
  font-size: 1rem;
  font-weight: 700;
  margin: 0;
}
.confirm-lead {
  margin: 0;
  font-size: 0.9rem;
  line-height: 1.6;
  opacity: 0.72;
}
.confirm-field {
  display: flex;
  gap: 0.5rem;
  align-items: center;
  font-size: 0.9rem;
}
.confirm-field input {
  width: 5rem;
  min-height: 2.75rem;
  padding: 0 0.5rem;
  font: inherit;
  color: inherit;
  background: transparent;
  border: 1px solid currentColor;
  border-radius: 0.35rem;
}
.confirm-warn {
  margin: 0;
  font-size: 0.9rem;
  font-weight: 700;
}
.confirm-books {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.confirm-book {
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
.confirm-book:disabled {
  opacity: 0.5;
  cursor: default;
}
</style>
