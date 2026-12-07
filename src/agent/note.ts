/**
 * 一句话交代：这次做了什么、没做什么。
 *
 * 独立于 `collect.ts`（那里负责"从信封里取数据"）：这两件事的判据完全不同——
 * 取数据看字段，说话看**承诺边界**。混在一起时，最容易被顺手写成
 * "为你精准找到"，而那句话在数据上无从验证。
 *
 * 三条纪律：
 *  ① 只陈述这次真的发生了的事（跑了几步、给了几本、写没写进去）；
 *  ② 不承诺效果（"保证适合你""一定会好起来"一律不写）；
 *  ③ 失败要说清是"没跑成"还是"要你确认"，这两件事用户的下一步动作不同。
 */

import type { AgentPlan, ClarifyPrompt, RunStatus, StallSummary } from './contracts.js';

export function noteFor(
  status: RunStatus,
  intent: AgentPlan['intent'],
  clarify: ClarifyPrompt | null,
  books: number,
  stall: StallSummary | null = null,
): string {
  if (clarify !== null) return '还缺一项才能开始，选一个就继续。';
  if (intent === 'crisis') return '这次没有给书单，只给了能打通的求助方式。';
  if (status === 'awaiting_confirm') return '记录阅读时长是写操作：选一本书、确认分钟数，写进本机之后才算数。';
  if (status === 'failed') return '这次没跑出结果。可以从问卷入口重新描述一次。';
  if (status === 'partial') return `跑出了一部分（${books} 本），有一步没成功；原因记在运行记录里。`;
  if (intent === 'replan') {
    return stall?.kind === 'on_track'
      ? '记录看着还在，排期没有非改不可的地方。'
      : '按你的记录重排了一遍：只动了排不下的尾部，第一本没换。';
  }
  if (intent === 'progress') {
    // 没答案时这次不跑推荐，说"推荐 0 本"等于把降级说成结果
    return books > 0
      ? `读了多少、接下来怎么排都在上面；推荐 ${books} 本。`
      : '记录与四周排期在上面。想看具体书目的话，再说一句你现在卡在哪类事上。';
  }
  return `按你的描述给出 ${books} 本，理由都挂在可核对的字段上。`;
}
