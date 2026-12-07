/**
 * 发布链接的访问码（sharecode）必须透传到后端路径上。
 *
 * 背景：部署平台的分享域名按「整条 URL」记凭证，只有带着当初发布那条 URL 上的
 * sharecode 才放行 `/api/*`，裸路径会被拦成 403「链接不完整」。前端 fetch 用的是
 * 相对路径，不会自动继承地址栏的查询参数——不显式透传，联网找书在线上全线 403，
 * 而本地开发（自己起 server）一切正常，是最难查的那类「本地通、线上死」。
 */
import { describe, expect, it, vi, afterEach } from 'vitest';
import { apiUrl, currentShareCode } from '@/lib/api-url.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

function setLocation(search: string, hash = ''): void {
  vi.stubGlobal('window', { location: { search, hash } });
}

describe('apiUrl：把发布链接的访问码带进后端路径', () => {
  it('地址栏没有访问码时，地址跟以前一模一样（静态站不受影响）', () => {
    setLocation('');
    expect(apiUrl('/api/providers')).toBe('/api/providers');
    expect(apiUrl('/api/book/search', { q: '三体', gear: 'free' })).toBe(
      '/api/book/search?q=%E4%B8%89%E4%BD%93&gear=free',
    );
  });

  it('地址栏有访问码时，查询请求会带上它', () => {
    setLocation('?sharecode=O25HSFYZML');
    expect(currentShareCode()).toBe('O25HSFYZML');
    const url = apiUrl('/api/book/search', { q: '三体', gear: 'free' });
    expect(url).toContain('sharecode=O25HSFYZML');
    expect(url).toContain('q=%E4%B8%89%E4%BD%93');
    expect(url).toContain('gear=free');
  });

  it('访问码写在 hash 里也能找到（有人会手动把它挪到 #/ 后面）', () => {
    setLocation('', '#/?sharecode=ABC123');
    expect(currentShareCode()).toBe('ABC123');
    expect(apiUrl('/api/providers')).toBe('/api/providers?sharecode=ABC123');
  });

  it('调用方自己指定了访问码时，不覆盖它的值', () => {
    setLocation('?sharecode=FROM_BAR');
    expect(apiUrl('/api/providers', { sharecode: 'EXPLICIT' })).toBe(
      '/api/providers?sharecode=EXPLICIT',
    );
  });

  it('没有 window（服务端渲染、Node 脚本）时安静返回空，不炸', () => {
    vi.stubGlobal('window', undefined);
    expect(currentShareCode()).toBe('');
    expect(apiUrl('/api/providers')).toBe('/api/providers');
  });
});
