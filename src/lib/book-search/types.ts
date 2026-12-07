/**
 * 在线书籍检索的类型契约（检索范围严格限定为书籍）。
 *
 * 与 `engine/search.ts` 的 BookHit 刻意区分开：那里的书来自本地库（有 34 字段
 * 人工标注，有打分资格）；这里的书来自公网书目 API，**只用于浏览**，
 * 永远不进推荐引擎的打分链路，界面上必须带「未入库」标。
 */

export interface BookQuery {
  /** 自由关键词：聊出来的主题词、残句 */
  keywords?: string;
  /** 书名（含书名号或「书名：」前缀识别出的） */
  title?: string;
  /** 作者 */
  author?: string;
  /** ISBN-10 / ISBN-13（已去掉连字符与空格） */
  isbn?: string;
  /** 主题 / 分类 */
  subject?: string;
  /** 语言过滤（ISO 码，如 zh） */
  lang?: string;
  /** 单源最多取几条 */
  limit?: number;
}

export type OnlineSource = 'openlibrary' | 'googlebooks' | 'douban';

/** 一条从公网书目 API 归一化后的书。字段差异锁在各自的适配器里。 */
export interface OnlineBook {
  source: OnlineSource;
  /** 源站内部 ID（works key / volume id），用作列表 key 与去重兜底 */
  book_id: string;
  title: string;
  authors: string[];
  publisher?: string;
  published_year?: number;
  isbn13?: string;
  /** 简介（截断前的原文，展示端自行截断） */
  intro?: string;
  /** 封面图 URL（可能缺省：老条目没有 cover_i / imageLinks） */
  cover_url?: string;
  /** 源站条目页，点开看详情 */
  source_url: string;
  subjects?: string[];
  /** 相关度得分（merge 阶段统一计算；越大越靠前） */
  score: number;
  /** 排序依据：来自服务端规则或模型，界面上如实展示，不做「契合度」包装 */
  why?: string[];
  /** 豆瓣评分与评价人数（只在 douban 源有） */
  rating?: number;
  rating_count?: number;
}

/** 单个数据源的检索结果。网络失败不是异常，是 ok:false —— 调用方按状态机处理。 */
export interface ProviderResult {
  ok: boolean;
  books: OnlineBook[];
  /** ok:false 时给界面的一句话（中文，先说怎么办） */
  error?: string;
}
