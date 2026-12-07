<script setup lang="ts">
/**
 * 首页通用搜索栏（M1a-S + 书目层 + 在线找书）。
 *
 * 一个框、自动分流、不做模式切换：
 * ① 核心库命中 → 就地列书（打过分但不显示档位）；② 外围库命中 →「未入库」段；
 * ③ 困境词命中 → 跳结果页；④ 全 0 → 在线检索 → 外链兜底 + 问卷。
 * 在线书只浏览、不打分；合成诊断带 `dxs:` 前缀，本地计数跳过。
 */
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import type { Diagnosis } from '@/contracts/diagnosis.js';
import { loadCandidateIndex } from '@/data/candidates.js';
import { SEED_BOOKS } from '@/data/catalog.js';
import { saveDiagnosis } from '@/engine/session.js';
import { searchBooks, searchQuestion, type BookHit, type CandidateHit } from '@/engine/search.js';
import { bookDouban, bookWeread } from '@/lib/book-search/links.js';
import { useOnlineSearch } from '@/lib/book-search/use-online.js';
import type { Gear, LlmConfig } from '@/lib/online-settings.js';
import { searchPool } from '@/lib/book-search/pool-search.js';
import { useSubjectSearch } from '@/lib/book-search/subject-flow.js';
import NoResult from '@/components/NoResult.vue';
import OuterResults from '@/components/OuterResults.vue';
import OnlineResults from '@/components/OnlineResults.vue';
import SubjectResults from '@/components/SubjectResults.vue';
import PathResults from '@/components/PathResults.vue';

const router = useRouter();
const query = ref('');
const bookHits = ref<BookHit[]>([]);
const candidateHits = ref<CandidateHit[]>([]);
const questionDiagnosis = ref<Diagnosis | null>(null);
const searched = ref(false);
const lastQuery = ref('');
const hasOuter = ref(false);
const outerLoading = ref(false);
const noResult = computed(
  () =>
    searched.value &&
    bookHits.value.length === 0 &&
    candidateHits.value.length === 0 &&
    questionDiagnosis.value === null &&
    !outerLoading.value &&
    !onlineLoading.value &&
    (online.value?.books.length ?? 0) === 0 &&
    !subject.value.loading &&
    subject.value.hits.length === 0 &&
    // 路径区有内容（「你现在这本」/同作者）就不算空，否则同页自相矛盾
    subject.value.pathSteps.length === 0,
);
/** 有一本以上是「差一个字」兜底命中的——必须在标题上方说清楚，不能让它冒充精确命中 */
const hasFuzzy = computed(() => bookHits.value.some((h) => h.fuzzy));

onMounted(async () => {
  hasOuter.value = (await loadCandidateIndex()) !== null;
});

/** 提交序号：旧请求返回更慢时一律丢弃，不许盖掉后一次的结果 */
let searchSeq = 0;
const { subject, run: runSubject, clear: clearSubject } = useSubjectSearch();
const {
  online,
  loading: onlineLoading,
  gear,
  apiKey,
  llmConfig,
  run: runOnline,
  reset: resetOnline,
  setGear,
} = useOnlineSearch();

/** 本地已有的书名：在线结果里不再重复列一遍 */
function localTitleSet(): Set<string> {
  const flat = (t: string): string => t.replace(/\s+/g, '').toLowerCase();
  return new Set([...bookHits.value, ...candidateHits.value].map((h) => flat(h.book.title)));
}

/** 切档位要重搜：免费与精准的排序结果不同，不能拿旧结果冒充 */
function onGearChange(payload: { gear: Gear; key?: string; config?: LlmConfig }): void {
  setGear(payload.gear, payload.key, payload.config);
  if (lastQuery.value.length === 0) return;
  const seq = (searchSeq += 1);
  resetOnline();
  void runOnline(lastQuery.value, () => seq === searchSeq, localTitleSet());
}

async function outerSearch(q: string, seq: number): Promise<void> {
  candidateHits.value = [];
  // 不依赖 onMounted 的预取：索引 promise 有缓存，这里等一次即可（避免"手快过预取"）
  hasOuter.value = (await loadCandidateIndex()) !== null;
  if (seq !== searchSeq || !hasOuter.value) return;
  outerLoading.value = true;
  try {
    const hits = await searchPool(q);
    if (seq !== searchSeq) return;
    const inCore = new Set(bookHits.value.map((h) => h.book.title.replace(/\s+/g, '')));
    candidateHits.value = hits.filter((h) => !inCore.has(h.book.title.replace(/\s+/g, '')));
  } finally {
    if (seq === searchSeq) outerLoading.value = false;
  }
}

async function submit(): Promise<void> {
  const q = query.value.trim();
  // 空输入直接不响应：既不清空上一次的结果，也不假装搜过（按钮同时置灰）
  if (q.length === 0) return;
  const seq = (searchSeq += 1);
  lastQuery.value = q;
  searched.value = true;
  bookHits.value = searchBooks(q, SEED_BOOKS);
  questionDiagnosis.value = searchQuestion(q);
  resetOnline();
  clearSubject();
  void runSubject(q, seq, () => searchSeq);
  await outerSearch(q, seq);
  if (seq !== searchSeq) return; // 已被后一次提交取代，不许按旧结果跳转
  const p = subject.value.intent?.primary;
  if (p === 'subject' || p === 'path') return; // 学科就地展示，不打网络、不跳问卷
  // 困境词有问卷出口，先让用户把处境说清楚；否则直接联网找书
  if (questionDiagnosis.value !== null) {
    goQuestion();
    return;
  }
  await runOnline(q, () => seq === searchSeq, localTitleSet());
}


function goQuestion(): void {
  if (!questionDiagnosis.value) return;
  saveDiagnosis(questionDiagnosis.value);
  void router.push('/result');
}
</script>

<template>
  <section class="search">
    <form class="search-bar" @submit.prevent="submit">
      <input
        v-model="query"
        class="search-input"
        type="search"
        placeholder="搜书名 / 作者 / ISBN，或直接说想看什么书"
        aria-label="搜索书籍、描述你的问题，或说说想看什么书"
      />
      <button type="submit" class="btn-primary" :disabled="query.trim().length === 0">搜一下</button>
    </form>

    <template v-if="bookHits.length > 0">
      <h3 class="search-title">找到了这些书</h3>
      <p v-if="hasFuzzy" class="search-hint">没有书名完全对上的，下面是按「差一个字」找到的。</p>
      <article v-for="h in bookHits" :key="h.book.book_id" class="search-hit">
        <div class="hit-head">
          <h4 class="hit-name">{{ h.book.title }}</h4>
          <span class="hit-author">{{ h.book.author_display.join(' / ') }}</span>
        </div>
        <p class="hit-what">{{ h.book.one_line_what }}</p>
        <div class="hit-links">
          <a :href="bookWeread(h.book.title)" target="_blank" rel="noopener noreferrer">微信读书</a>
          <a :href="bookDouban(h.book.title)" target="_blank" rel="noopener noreferrer">豆瓣</a>
        </div>
      </article>
      <button v-if="questionDiagnosis" type="button" class="btn-ghost" @click="goQuestion">
        想按你的问题推荐？点这里
      </button>
    </template>

    <OuterResults :hits="candidateHits" :loading="outerLoading" />

    <SubjectResults :hits="subject.hits" :labels="subject.labels" :loading="subject.loading" :note="subject.note" />
    <PathResults :steps="subject.pathSteps" :has-path="subject.pathSteps.length > 0" :reason="subject.pathNote" />
    <p v-if="subject.pathNote" class="search-hint">{{ subject.pathNote }}</p>

    <OnlineResults
      :state="online?.state"
      :books="online?.books ?? []"
      :message="online?.message"
      :loading="onlineLoading"
      :gear="gear"
      :has-key="apiKey.length > 0"
      :rerank="online?.rerank ?? null"
      :config="llmConfig"
      @gear-change="onGearChange"
    />

    <NoResult v-if="noResult" :query="lastQuery" />
  </section>
</template>

<style scoped>
.search {
  margin-bottom: 24px;
}

.search-bar {
  display: flex;
  gap: 8px;
}

.search-input {
  flex: 1;
  min-height: 44px;
  padding: 8px 12px;
  border-radius: 6px;
  border: 1px solid var(--border-control);
  background: var(--surface);
  color: var(--text-primary);
  font: inherit;
}

.search-title {
  font-size: 1rem;
  margin: 16px 0 8px;
}

.search-hint {
  color: var(--text-muted);
  font-size: 0.75rem;
  margin: 0 0 8px;
}

.search-hit {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px 16px;
  margin-bottom: 8px;
}

.hit-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}

.hit-name {
  font-size: 0.9375rem;
  margin: 0;
}

.hit-author {
  color: var(--text-muted);
  font-size: 0.75rem;
}

.hit-what {
  color: var(--text-secondary);
  font-size: 0.8125rem;
  margin: 6px 0;
}

.hit-links {
  display: flex;
  gap: 16px;
}

.hit-links a {
  color: var(--accent);
  font-size: 0.8125rem;
  text-decoration: none;
}

.hit-links a:hover {
  text-decoration: underline;
}

.btn-primary,
.btn-ghost {
  /* 按钮本体在 styles/controls.css */
  padding: 8px 20px;
}
</style>
