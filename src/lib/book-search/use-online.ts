/**
 * 在线检索的组件侧编排：状态、档位、缓存去重都在这里，SearchPanel 只管显示。
 *
 * 抽出来的直接原因：SearchPanel 已经贴死 300 行红线，再往里塞档位与 key
 * 的处理就会越界。间接原因是档位逻辑本身值得独立测试——「切到精准档
 * 要重新搜一次」「免费档不该带 key」这类规则，放在组件里只能靠挂载测。
 */

import { ref, type Ref } from 'vue';
import { findBooksOnline, onlineSearchEnabled, type OnlineOutcome } from './lookup.js';
import { loadGear, loadKey, saveGear, saveKey, type Gear } from '../online-settings.js';

export interface OnlineSearchApi {
  online: Ref<OnlineOutcome | null>;
  loading: Ref<boolean>;
  gear: Ref<Gear>;
  apiKey: Ref<string>;
  run: (query: string, isCurrent: () => boolean, localTitles: Set<string>) => Promise<void>;
  reset: () => void;
  setGear: (next: Gear, key?: string) => void;
}

function flat(title: string): string {
  return title.replace(/\s+/g, '').toLowerCase();
}

export function useOnlineSearch(): OnlineSearchApi {
  const online = ref<OnlineOutcome | null>(null);
  const loading = ref(false);
  const gear = ref<Gear>(loadGear());
  const apiKey = ref<string>(loadKey());

  function reset(): void {
    online.value = null;
    loading.value = false;
  }

  async function run(query: string, isCurrent: () => boolean, localTitles: Set<string>): Promise<void> {
    // 静态构建没有 `/api`：连请求都不发，界面上也就不会出现「检索失败」
    if (!onlineSearchEnabled()) return;
    loading.value = true;
    try {
      const outcome = await findBooksOnline(query, { gear: gear.value, apiKey: apiKey.value });
      if (!isCurrent()) return;
      // 本地已有的书不必再当「网上找到的」列一遍
      const books = outcome.books.filter((b) => !localTitles.has(flat(b.title)));
      online.value =
        outcome.state === 'books' && books.length === 0
          ? { ...outcome, state: 'empty', books: [] }
          : { ...outcome, books };
    } finally {
      if (isCurrent()) loading.value = false;
    }
  }

  /** 切档位；带了 key 就顺手存下来，下次不用再填 */
  function setGear(next: Gear, key?: string): void {
    gear.value = next;
    saveGear(next);
    if (key !== undefined) {
      apiKey.value = key;
      saveKey(key);
    }
  }

  return { online, loading, gear, apiKey, run, reset, setGear };
}
