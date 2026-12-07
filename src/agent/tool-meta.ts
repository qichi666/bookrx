/**
 * 工具元数据：名字、等价类、什么时候用、失败了怎么办、要不要确认。
 *
 * 与实现分开写，是因为这两件事的变更频率完全不同：
 * 实现变了，元数据通常不动；而**换一个工具名、改一次等价类**，
 * 意味着计划、评测、trace 的对照表都要跟着改。
 *
 * `when_to_use` / `error_hint` 不是注释，是契约的一部分：
 * 它们最终会进工具清单，是"模型该挑哪个工具"和"失败了下一手做什么"的唯一依据。
 */

import type { EquivClass, ToolName } from './contracts.js';

export interface ToolMeta {
  name: ToolName;
  equiv_class: EquivClass;
  when_to_use: string;
  error_hint: string;
  requires_confirmation: boolean;
  fallback: ToolName | null;
}

export const TOOL_META: readonly ToolMeta[] = [
  {
    name: 'crisis_resources',
    equiv_class: 'care',
    when_to_use: '命中危机信号时唯一该调的工具；它一旦被调用，本次 run 不再产出任何推荐',
    error_hint: '只读静态资源，失败通常是数据文件缺字段，不要重试',
    requires_confirmation: false,
    fallback: null,
  },
  {
    name: 'diagnose',
    equiv_class: 'diagnose',
    when_to_use: 'answers 齐了之后的第一步：把用户的选择变成诊断记录与标签权重',
    error_hint: '缺 domain 或标签 → 走澄清，不要填默认值',
    requires_confirmation: false,
    fallback: null,
  },
  {
    name: 'score_books',
    equiv_class: 'score',
    when_to_use: '拿到 diagnosis 之后调；这是唯一会改变推荐结果的工具',
    error_hint: '参数不合法就回头补诊断，不要在这里改分数',
    requires_confirmation: false,
    fallback: null,
  },
  {
    name: 'explain_choice',
    equiv_class: 'explain',
    when_to_use: '打完分之后调：把分数与档位翻成人话，每条结论挂一条字段证据',
    error_hint: '上游 books 缺失 → 先跑 score_books，不要凭印象写理由',
    requires_confirmation: false,
    fallback: null,
  },
  {
    name: 'recent_activity',
    equiv_class: 'record',
    when_to_use: '用户问"我最近读得怎么样"时调；只读本机会话记录',
    error_hint: '读库失败多半是首次使用尚无记录，当作 0 并说明',
    requires_confirmation: false,
    fallback: null,
  },
  {
    name: 'log_progress',
    equiv_class: 'record',
    when_to_use: '用户说"我读了 X 分钟"且明确同意记录时调',
    error_hint: '没有确认就不执行；缺 book_id 就问是哪一本',
    requires_confirmation: true,
    fallback: null,
  },
  {
    name: 'reading_plan',
    equiv_class: 'plan',
    when_to_use: '用户关心"这几周读什么"时调：把想读队列按每周可用小时排成四周',
    error_hint: '读不到队列多半是首次使用尚无想读，如实说空，不要拿推荐书目凑一个队列',
    requires_confirmation: false,
    fallback: null,
  },
  {
    name: 'diagnose_stall',
    equiv_class: 'plan',
    when_to_use: '已有记录与排期之后：判断"读不动"是排期超载（可改）还是断档（结果）',
    error_hint: '缺记录或排期就先跑 recent_activity / reading_plan，不要用默认值判断',
    requires_confirmation: false,
    fallback: null,
  },
  {
    name: 'replan',
    equiv_class: 'plan',
    when_to_use: '卡点判定为超载、用户明确要改排期时调：只换尾部，首推不动',
    error_hint: '缺 reading_plan 的 weeks 就先排一次；没有候补就如实说没得换',
    requires_confirmation: false,
    fallback: null,
  },
];
