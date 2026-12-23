import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import worker from '../src/index';
import { cacheKey } from '../src/lib/http';
import { createEnv, stubFetch, workerRequest } from './helpers/env';

const local = readFileSync(new URL('./fixtures/linkshell.html', import.meta.url), 'utf8');
const cross = local.replace('</h3>', '<span class="heading__cwls__dcname">Japan</span></h3>' +
  '<span class="heading__cwls__formed"><script>ldst_strftime(1704067200, "YMD")</script></span>');
const cwlsId = '0abc'.repeat(10);
const localId = '90071992547409933';
afterEach(() => { vi.restoreAllMocks(); });

describe.each([
  { kind: 'cwls', path: 'crossworld_linkshell', id: cwlsId, html: cross, filter: 'region=jp', upstream: 'dcname=_region_1',
    location: { Region: 'Japan', World: null, DC: null } },
  { kind: 'linkshell', path: 'linkshell', id: localId, html: local, filter: 'world=_dc_Gaia', upstream: 'worldname=_dc_Gaia',
    location: { Region: null, World: 'Tiamat', DC: 'Gaia' } },
])('$kind contract', ({ kind, path, id, html, filter, upstream, location }) => {
  const detail = `/${kind}/${id}?page=2`;
  const search = `/search/${kind}?name=Sky%20%26%20Sea`;
  const results = `<div class="ldst__window"><div class="entry">sidebar</div>
    <div class="parts__total">1,002 件</div><ul class="btn__pager"><li></li><li></li><li>2ページ / 20ページ</li></ul>
    <div class="entry"><a class="entry__link--line" href="/lodestone/${path}/${id}/">
      <p class="entry__name">Sky &amp; Sea</p><p class="entry__world">${location.Region ?? 'Tiamat [Gaia]'}</p>
      <div class="entry__linkshell__member"><div>メンバー数: <span>51</span></div></div></a></div></div>`;

  test('keeps the original string ID and filters without caching searches', async () => {
    const { env, kv } = createEnv();
    const calls = stubFetch(() => new Response(results));
    const response = await worker.fetch(workerRequest(`${search}&dc=jp&page=2&${filter}`), env);
    expect(calls[0].url).toBe(`https://jp.finalfantasyxiv.com/lodestone/${path}/?q=Sky+%26+Sea&${upstream}&page=2`);
    expect(response.headers.has('X-Cache-Status')).toBe(false);
    expect(await response.json()).toEqual({ Results: [{ ID: id, Name: 'Sky & Sea', ActiveMemberCount: 51, ...location }],
      Pagination: { Page: 2, PageTotal: 20, Total: 1002 }, FetchedAt: expect.any(String) });
    expect(kv.size).toBe(0);
  });

  test('fetches the heading and members together once per language and page', async () => {
    const { env, kv } = createEnv();
    const calls = stubFetch(() => new Response(html));
    const response = await worker.fetch(workerRequest(detail), env);
    expect(response.headers.get('X-Cache-Status')).toBe('MISS');
    expect(await response.json()).toMatchObject({
      Linkshell: { ID: id, Name: 'Sky & Sea', ...location, FormedAt: kind === 'cwls' ? '2024-01-01T00:00:00.000Z' : null },
      Members: [{ ID: 12345678, Name: 'Sky Example', Avatar: '/avatar.png', World: 'Tiamat', DC: 'Gaia',
        Rank: 'Serpent Captain', RankIcon: '/gc.png', LinkshellRank: 'Leader', LinkshellRankIcon: '/rank.png' }],
      Pagination: { Page: 2, PageTotal: 2, Total: 51 }, FetchedAt: expect.any(String),
    });
    expect((await worker.fetch(workerRequest(detail), env)).headers.get('X-Cache-Status')).toBe('HIT');
    await worker.fetch(workerRequest(detail + '&dc=jp'), env);
    expect(calls.map(c => c.url)).toEqual(['na', 'jp'].map(dc => `https://${dc}.finalfantasyxiv.com/lodestone/${path}/${id}/?page=2`));
    expect([...kv.keys()]).toEqual(['na', 'jp'].map(dc => cacheKey(kind, dc, id, 'page2')));
  });

  test('keeps ordinary members without a linkshell role', async () => {
    stubFetch(() => new Response(html.replace('entry__chara_info__linkshell', 'no-position').replace('51 Total', '51 人')));
    const response = await worker.fetch(workerRequest(detail), createEnv().env);
    expect(await response.json()).toMatchObject({ Members: [{ LinkshellRank: null, LinkshellRankIcon: null }], Pagination: { Total: 51 } });
  });

  test.each(['entry__link', 'heading__linkshell__name', 'Page 2 of 2'])('rejects broken or wrong pages: %s', async token => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { env, kv } = createEnv();
    stubFetch(() => new Response(html.replace(token, 'changed')));
    expect((await worker.fetch(workerRequest(detail), env)).status).toBe(502);
    expect(kv.size).toBe(0);
  });

  test('distinguishes missing shells from upstream search errors', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stubFetch(() => new Response('', { status: 404 }));
    const { env } = createEnv();
    expect((await worker.fetch(workerRequest(detail), env)).status).toBe(404);
    expect((await worker.fetch(workerRequest(search), env)).status).toBe(502);
  });
});

test.each([['', ''], ['na', '_region_2'], ['eu', '_region_3'], ['oc', '_region_4']])('CWLS region %s is independent of language', async (region, expected) => {
  const calls = stubFetch(() => new Response('<div class="ldst__window"><div class="parts__zero"></div></div>'));
  const response = await worker.fetch(workerRequest('/search/cwls?name=Sky&dc=jp' + (region ? `&region=${region}` : '')), createEnv().env);
  expect(new URL(calls[0].url).searchParams.get('dcname')).toBe(expected);
  expect(await response.json()).toMatchObject({ Results: [] });
});

test.each(['/cwls/123', '/linkshell/abc', `/cwls/${cwlsId}?page=0`, '/search/linkshell?name=x&region=na',
  '/search/cwls?name=x&world=Gaia', '/search/cwls?name=x&region=Gaia', '/search/cwls?name=x&page=21'])(
  'invalid request %s never reaches Lodestone', async path => {
    const calls = stubFetch(() => new Response(''));
    expect((await worker.fetch(workerRequest(path), createEnv().env)).status).toBe(400);
    expect(calls).toHaveLength(0);
  });
