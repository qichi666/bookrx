// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import OnlineResults from '@/components/OnlineResults.vue';
import type { OnlineBook } from '@/lib/book-search/types.js';

/** 在线结果区的状态机展示：五态各自给什么文案、书卡上必须有「未入库」与来源。 */

function book(overrides: Partial<OnlineBook>): OnlineBook {
  return {
    source: 'openlibrary',
    book_id: 'OL1W',
    title: '被讨厌的勇气',
    authors: ['岸见一郎'],
    publisher: '机械工业出版社',
    published_year: 2013,
    isbn13: '9787111542800',
    intro: '一本讲阿德勒心理学的书。',
    cover_url: 'https://covers.openlibrary.org/b/id/1234567-M.jpg',
    source_url: 'https://openlibrary.org/works/OL1W',
    score: 30,
    ...overrides,
  };
}

function mountWith(props: Record<string, unknown>) {
  return mount(OnlineResults, {
    props: { books: [], loading: false, ...props } as never,
  });
}

describe('OnlineResults', () => {
  it('加载中：说明在等什么，不出空卡', () => {
    const w = mountWith({ state: undefined, loading: true });
    expect(w.text()).toContain('正在到网上找书');
  });

  it('vague：直接显示引导语', () => {
    const w = mountWith({ state: 'vague', message: '想看哪方面的书？' });
    expect(w.text()).toContain('想看哪方面的书');
  });

  it('error / off：显示一句话说明，不显示书卡', () => {
    const w = mountWith({ state: 'error', message: '网上检索这会儿不太顺。' });
    expect(w.text()).toContain('网上检索这会儿不太顺');
    expect(w.find('article').exists()).toBe(false);
  });

  it('empty：如实说没找到', () => {
    const w = mountWith({ state: 'empty' });
    expect(w.text()).toContain('网上也没找到');
  });

  it('books：书卡带「未入库」标与来源链接，不给任何契合度措辞', () => {
    const w = mountWith({ state: 'books', books: [book({})] });
    expect(w.text()).toContain('网上找到的书');
    expect(w.text()).toContain('未入库');
    expect(w.text()).toContain('来源：Open Library');
    expect(w.text()).not.toContain('高度契合'); // 逐本契合度措辞是硬边界
    expect(w.find('img.online-cover').attributes('alt')).toContain('被讨厌的勇气');
  });

  it('简介超长截断，不把整段简介铺开', () => {
    const long = book({ intro: '长'.repeat(200) });
    const w = mountWith({ state: 'books', books: [long] });
    expect(w.text()).not.toContain('长'.repeat(200));
  });
});
