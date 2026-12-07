/**
 * Open Library 适配器（search.json，无需 Key，限速宽松）。
 *
 * 字段差异全部锁在这里：`author_name` 是数组、`isbn` 数组里混着 10/13 位
 * 与各种历史格式、`subject` 可能缺失、封面要拿 `cover_i` 拼图床地址。
 * 坏条目跳过不抛——一次检索不该因为一条脏数据全灭。
 */

import type { BookQuery, OnlineBook, ProviderResult } from '../types.js';
import { asArr, asNum, asStr, fetchJson } from './http.js';

const ENDPOINT = 'https://openlibrary.org/search.json';

function pickIsbn13(list: unknown[]): string | undefined {
  for (const item of list) {
    const s = asStr(item);
    if (s !== undefined && /^97[89]\d{10}$/.test(s)) return s;
  }
  return undefined;
}

/** 单条 doc → OnlineBook；标题缺失视为坏条目返回 null */
export function olBookFromDoc(doc: unknown): OnlineBook | null {
  if (typeof doc !== 'object' || doc === null) return null;
  const d = doc as Record<string, unknown>;
  const key = asStr(d.key);
  const title = asStr(d.title);
  if (key === undefined || title === undefined) return null;
  const authors = asArr(d.author_name).filter((a): a is string => typeof a === 'string');
  const coverId = asNum(d.cover_i);
  return {
    source: 'openlibrary',
    book_id: key,
    title,
    authors,
    publisher: asArr(d.publisher).find((p): p is string => typeof p === 'string'),
    published_year: asNum(d.first_publish_year),
    isbn13: pickIsbn13(asArr(d.isbn)),
    intro: undefined, // search.json 不给简介，详情在 works 页；不编造
    cover_url: coverId !== undefined ? `https://covers.openlibrary.org/b/id/${coverId}-M.jpg` : undefined,
    source_url: `https://openlibrary.org${key}`,
    subjects: asArr(d.subject).filter((s): s is string => typeof s === 'string').slice(0, 8),
    score: 0,
  };
}

function buildUrl(q: BookQuery): string | null {
  const p = new URLSearchParams();
  if (q.keywords !== undefined && q.keywords.length > 0) p.set('q', q.keywords);
  if (q.title !== undefined && q.title.length > 0) p.set('title', q.title);
  if (q.author !== undefined && q.author.length > 0) p.set('author', q.author);
  if (q.isbn !== undefined && q.isbn.length > 0) p.set('isbn', q.isbn);
  if (q.subject !== undefined && q.subject.length > 0) p.set('subject', q.subject);
  if (p.toString().length === 0) return null; // 没有任何检索条件就不发空请求
  p.set('limit', String(Math.min(q.limit ?? 20, 20)));
  p.set(
    'fields',
    'key,title,author_name,first_publish_year,publisher,isbn,subject,cover_i',
  );
  return `${ENDPOINT}?${p.toString()}`;
}

export async function searchOpenLibrary(
  q: BookQuery,
  timeoutMs = 8000,
): Promise<ProviderResult> {
  const url = buildUrl(q);
  if (url === null) return { ok: true, books: [] };
  const data = await fetchJson(url, timeoutMs);
  if (data === null || typeof data !== 'object') {
    return { ok: false, books: [], error: 'Open Library 暂时没响应' };
  }
  const docs = asArr((data as Record<string, unknown>).docs);
  const books: OnlineBook[] = [];
  for (const doc of docs) {
    const b = olBookFromDoc(doc);
    if (b !== null) books.push(b);
  }
  return { ok: true, books };
}
