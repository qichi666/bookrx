/**
 * 站外搜索链接。
 *
 * 为什么单独一个模块：这些 URL 在空态与书卡里都要用，散在组件里既占行数，
 * 也容易两处不一致（一处带了整句、一处带了关键词，搜出来完全两个结果）。
 * 统一在这里生成，调用方只传「搜什么」。
 */

const encode = encodeURIComponent;

/** 微信读书：站内没有这本书时的首选，中文书覆盖最好 */
export function bookWeread(keyword: string): string {
  return `https://weread.qq.com/web/search/books?keyword=${encode(keyword)}`;
}

/** 豆瓣读书检索 */
export function bookDouban(keyword: string): string {
  return `https://search.douban.com/book/subject_search?search_text=${encode(keyword)}`;
}

/** Open Library：中文书弱，但外文书与 ISBN 查询有用 */
export function bookOpenLibrary(keyword: string): string {
  return `https://openlibrary.org/search?q=${encode(keyword)}`;
}
