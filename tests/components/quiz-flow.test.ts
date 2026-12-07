// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { makeTestRouter } from '../router-helper.js';
import QuizView from '@/views/QuizView.vue';

/**
 * 问卷流的关键行为（真实 DOM，不 grep 模板）：
 * ① 多选 ≥2 时追问主诉；② 未指定主诉时「下一步」禁用；
 * ③ 只选 1 项时不追问；④ 三选上限。
 *
 * 挂载必须带 router：QuizView 里有 `useRouter()` 和 `<router-link>`。
 * 不装也能渲染，但 router-link 会解析成空元素、useRouter 返回 undefined——
 * 断言拿到空列表，看起来像"入口不存在"，控制台一路刷 Vue warn 却照样绿。
 * 这种"错了也不响"比红更危险，所以统一走 mountQuiz()。
 */

async function mountQuiz() {
  // 路径表统一走 router-helper：首页工作台新增了 /books /library /stats /import 等链接，
  // 自建残缺路由会让它们在控制台刷 "No match found"，而断言依然绿——静默失败比红更危险。
  const router = makeTestRouter();
  // 先 mount（plugins 触发初始导航），再等 isReady——顺序反了会一直挂起
  const w = mount(QuizView, { global: { plugins: [router] } });
  await router.isReady();
  await flushPromises();
  // 首页默认态只有一个决策入口；问卷用例必须先表态进来
  const start = w.findAll('button').find((b) => b.text().trim() === '开始诊断');
  if (start === undefined) throw new Error('默认态缺少「开始诊断」入口');
  await start.trigger('click');
  await flushPromises();
  return w;
}

type QuizWrapper = Awaited<ReturnType<typeof mountQuiz>>;

function findBtn(w: QuizWrapper, text: string) {
  const btn = w.findAll('button').find((b) => b.text().trim() === text);
  if (!btn) throw new Error(`找不到按钮「${text}」—— 扫描对象为空，属未验证`);
  return btn;
}

/**
 * 类目卡片带一句例子，按钮文本是「情绪与自我 + 总是低落…」，整串不等于类目名。
 * 按前缀找，而不是放宽 findBtn 的精确匹配——精确匹配是防止误点到别的按钮的护栏。
 */
function findDomain(w: QuizWrapper, label: string) {
  const btn = w.findAll('button').find((b) => b.text().trim().startsWith(label));
  if (!btn) throw new Error(`找不到类目「${label}」`);
  return btn;
}

async function gotoStep2(w: QuizWrapper): Promise<void> {
  await findDomain(w, '情绪与自我').trigger('click');
  await findBtn(w, '下一步').trigger('click');
}

describe('QuizView 四屏流', () => {
  it('默认态只给决策入口：不摊开 6 域、不显示搜索框', async () => {
    const router = makeTestRouter();
    const w = mount(QuizView, { global: { plugins: [router] } });
    await router.isReady();
    await flushPromises();
    expect(w.text()).not.toContain('情绪与自我');
    expect(w.findAll('input').length).toBe(0); // 搜索框未展开
    expect(w.text()).not.toContain('第 1 / 4 屏');
    expect(w.text()).toContain('开始诊断');
  });

  it('首页就有读书框架入口（用户反馈「找不到」的直接回归）', async () => {
    // 入口在**默认态**：进问卷后底部只留「← 返回」，两个次要出口不叠在一起
    const router = makeTestRouter();
    const w = mount(QuizView, { global: { plugins: [router] } });
    await router.isReady();
    await flushPromises();
    const links = w.findAll('a').map((a) => a.attributes('href'));
    expect(links).toContain('/framework');
    expect(w.text()).toContain('读书框架');
  });

  it('「直接搜」不显示步骤标签和类目（用户已明确拒绝问卷）', async () => {
    const router = makeTestRouter();
    const w = mount(QuizView, { global: { plugins: [router] } });
    await router.isReady();
    await flushPromises();
    const direct = w.findAll('button').find((b) => b.text().includes('不填问卷'));
    if (!direct) throw new Error('缺少「不填问卷，直接搜」入口');
    await direct.trigger('click');
    await flushPromises();
    expect(w.text()).toContain('搜你想读的书');
    expect(w.text()).not.toContain('第 1 / 4 屏');
    expect(w.text()).not.toContain('情绪与自我');
    expect(w.findAll('input').length).toBeGreaterThan(0);
  });

  it('第 1 屏未选域时下一步禁用', async () => {
    const w = await mountQuiz();
    expect(findBtn(w, '下一步').attributes('disabled')).toBeDefined();
  });

  it('多选 2 项后追问主诉；未指定前下一步禁用', async () => {
    const w = await mountQuiz();
    await gotoStep2(w);
    await findBtn(w, '情绪一直很低落').trigger('click');
    // 只选 1 项：不追问，可直接下一步
    expect(w.text()).not.toContain('哪个最急');
    await findBtn(w, '总是担心，停不下来').trigger('click');
    expect(w.text()).toContain('哪个最急');
    expect(findBtn(w, '下一步').attributes('disabled')).toBeDefined();
  });

  it('选定主诉后放行', async () => {
    const w = await mountQuiz();
    await gotoStep2(w);
    await findBtn(w, '情绪一直很低落').trigger('click');
    await findBtn(w, '总是担心，停不下来').trigger('click');
    await findBtn(w, '情绪一直很低落').trigger('click'); // 追问里选它为主诉
    expect(findBtn(w, '下一步').attributes('disabled')).toBeUndefined();
  });

  it('第 3 屏全部可跳（不选也能下一步）', async () => {
    const w = await mountQuiz();
    await gotoStep2(w);
    await findBtn(w, '情绪一直很低落').trigger('click');
    await findBtn(w, '下一步').trigger('click');
    expect(w.text()).toContain('读书偏好');
    await findBtn(w, '下一步').trigger('click');
    expect(w.text()).toContain('第 4 / 4 屏');
  });

  it('标签选择上限 3 项：第 4 项不可再点', async () => {
    const w = await mountQuiz();
    await gotoStep2(w);
    for (const label of ['情绪一直很低落', '总是担心，停不下来', '一件事翻来覆去地想']) {
      await findBtn(w, label).trigger('click');
    }
    const fourth = w.findAll('button').find((b) => b.text().trim() === '总觉得自己不行');
    expect(fourth?.attributes('disabled')).toBeDefined();
  });
});
