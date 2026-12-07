// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';

/**
 * 阅读复盘面板的交互契约（agent 内核打桩，面板只负责收一句话与回传）。
 * 面板放在统计页里，所以它必须自己管住三件事：折叠、开始、错误。
 */

const runAgent = vi.fn(async (_input: { text: string }) => ({ run_id: 'r1' }));
const clearAgentState = vi.fn(() => undefined);

vi.mock('@/agent/index.js', () => ({
  runAgent: (input: { text: string }) => runAgent(input),
  clearAgentState: () => clearAgentState(),
}));

vi.mock('@/components/agent/AgentRunPanel.vue', () => ({
  default: {
    name: 'AgentRunPanel',
    props: ['run'],
    template: '<div class="fake-run-panel"></div>',
  },
}));

const ReviewPanel = (await import('@/components/review/ReviewPanel.vue')).default;

function mountPanel() {
  return mount(ReviewPanel);
}

describe('ReviewPanel', () => {
  it('默认折叠：只露出「阅读复盘」一个按钮', () => {
    const w = mountPanel();
    expect(w.text()).toContain('阅读复盘');
    expect(w.find('textarea').exists()).toBe(false);
  });

  it('展开后给出两个可用说法，并说明改排期要先确认', async () => {
    const w = mountPanel();
    await w.find('button').trigger('click');
    expect(w.find('textarea').exists()).toBe(true);
    expect(w.text()).toContain('我最近读得怎么样');
    expect(w.text()).toContain('确认卡');
  });

  it('开始复盘：把输入原样交给 agent 内核', async () => {
    runAgent.mockClear();
    const w = mountPanel();
    await w.find('button').trigger('click');
    await w.find('textarea').setValue('我最近读得怎么样');
    await w.findAll('button')[1]!.trigger('click');
    expect(runAgent).toHaveBeenCalledTimes(1);
    const arg = runAgent.mock.calls[0]![0];
    expect(arg.text).toBe('我最近读得怎么样');
  });

  it('agent 报错：显示错误信息，不静默吞掉', async () => {
    runAgent.mockClear();
    runAgent.mockRejectedValueOnce(new Error('本机记录打不开'));
    const w = mountPanel();
    await w.find('button').trigger('click');
    await w.findAll('button')[1]!.trigger('click');
    await w.vm.$nextTick();
    expect(w.text()).toContain('本机记录打不开');
  });
});
