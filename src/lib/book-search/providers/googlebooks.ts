/**
 * Google Books 适配器（volumes API，无 Key 可用低频额度）。
 *
 * `printType=books` 在请求侧压掉杂志；`langRestrict` 只在用户指明语言时加。
 * 字段差异锁在这里：industryIdentifiers 是 {type, identifier} 数组要挑 ISBN_13、
 * publishedDate 是日期字符串要抽年份、封面缩略图有 http 写法要强制换 https。
 */

import type { BookQuery, OnlineBook, ProviderResult } from '../types.js';
import { asArr, asNum, asStr, fetchJson } from './http.js';

const ENDPOINT = 'https://www.googleapis.com/books/v1/volumes';

function pickIsbn13(list: unknown[]): string | undefined {
  for (const item of list) {
    if (typeof item !== 'object' || item === null) continue;
    const rec = item as Record<string, unknown>;
    if (rec.type === 'ISBN_13') {
      const id = asStr(rec.identifier);
      if (id !== undefined && /^97[89]\d{10}$/.test(id)) return id;
    }
  }
  return undefined;
}

function coverUrl(links: Record<string, unknown>): string | undefined {
  const raw = asStr(links.thumbnail);
  if (raw === undefined) return undefined;
  return raw.startsWith('http://') ? raw.replace('http://', 'https://') : raw;
}

/** 单条 volume → OnlineBook；标题缺失视为坏条目返回 null */
export function gbBookFromItem(item: unknown): OnlineBook | null {
  if (typeof item !== 'object' || item === null) return null;
  const it = item as Record<string, unknown>;
  const id = asStr(it.id);
  if (id === undefined || typeof it.volumeInfo !== 'object' || it.volumeInfo === null) return null;
  const v = it.volumeInfo as Record<string, unknown>;
  const title = asStr(v.title);
  if (title === undefined) return null;
  return {
    source: 'googlebooks',
    book_id: id,
    title,
    authors: asArr(v.authors).filter((a): a is string => typeof a === 'string'),
    publisher: asStr(v.publisher),
    published_year: asNum(v.publishedDate),
    isbn13: pickIsbn13(asArr(v.industryIdentifiers)),
    intro: asStr(v.description),
    cover_url: typeof v.imageLinks === 'object' && v.imageLinks !== null ? coverUrl(v.imageLinks as Record<string, unknown>) : undefined,
    source_url: asStr(v.infoLink) ?? `https://books.google.com/books?id=${id}`,
    subjects: asArr(v.categories).filter((s): s is string => typeof s === 'string').slice(0, 8),
    score: 0,
  };
}

function buildUrl(q: BookQuery): string | null {
  const terms: string[] = [];
  if (q.title !== undefined && q.title.length > 0) terms.push(`intitle:${q.title}`);
  if (q.author !== undefined && q.author.length > 0) terms.push(`inauthor:${q.author}`);
  if (q.isbn !== undefined && q.isbn.length > 0) terms.push(`isbn:${q.isbn}`);
  if (q.subject !== undefined && q.subject.length > 0) terms.push(`subject:${q.subject}`);
  if (q.keywords !== undefined && q.keywords.length > 0) terms.push(q.keywords);
  if (terms.length === 0) return null; // 没有任何检索条件就不发空请求
  const p = new URLSearchParams({ q: terms.join(' '), printType: 'books' });
  if (q.lang !== undefined && q.lang.length > 0) p.set('langRestrict', q.lang);
  p.set('maxResults', String(Math.min(q.limit ?? 20, 20)));
  return `${ENDPOINT}?${p.toString()}`;
}

export async function searchGoogleBooks(
  q: BookQuery,
  timeoutMs = 8000,
): Promise<ProviderResult> {
  const url = buildUrl(q);
  if (url === null) return { ok: true, books: [] };
  const data = await fetchJson(url, timeoutMs);
  if (data === null || typeof data !== 'object') {
    return { ok: false, books: [], error: 'Google Books 暂时没响应' };
  }
  const items = asArr((data as Record<string, unknown>).items);
  const books: OnlineBook[] = [];
  for (const item of items) {
    const b = gbBookFromItem(item);
    if (b !== null) books.push(b);
  }
  return { ok: true, books };
}
