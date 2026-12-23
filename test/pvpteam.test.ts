import { readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';
import worker from '../src/index';
import { cacheKey } from '../src/lib/http';
import { createEnv, stubFetch, workerRequest } from './helpers/env';

const id = '0abc'.repeat(10);
const path = `/pvpteam/${id}`;
const detail = readFileSync(new URL('./fixtures/pvpteam.html', import.meta.url), 'utf8');
const results = `<div class="ldst__window"><div class="parts__total">1,025 件</div>
  <ul class="btn__pager"><li></li><li></li><li>2ページ / 20ページ</li></ul>
  <div class="entry"><a class="entry__block" href="/lodestone/pvpteam/${id}/">
    <img src="/frame.png"><div class="entry__pvpteam__search__crest__image"><img src="/bottom.png"><img src="/top.png"></div>
    <p class="entry__name">Stars &amp; Sky</p><p class="entry__world">Japan</p>
  </a></div></div>`;
const team = { ID: id, Name: 'Stars & Sky', Region: 'Japan', Crest: ['/bottom.png', '/top.png'] };
afterEach(() => { vi.restoreAllMocks(); });

test('search keeps the hex ID and crest order, and separates region from language', async () => {
  const { env, kv } = createEnv();
  const calls = stubFetch(() => new Response(results));
  const res = await worker.fetch(workerRequest('/search/pvpteam?name=Stars%20%26%20Sky&region=jp&dc=jp&page=2'), env);
  expect(calls[0].url).toBe('https://jp.finalfantasyxiv.com/lodestone/pvpteam/?q=Stars+%26+Sky&dcname=_region_1&page=2');
  expect(await res.json()).toEqual({ Results: [team], Pagination: { Page: 2, PageTotal: 20, Total: 1025 }, FetchedAt: expect.any(String) });
  expect(res.headers.has('X-Cache-Status')).toBe(false);
  expect(kv.size).toBe(0);
});

test('an unfiltered empty search explicitly requests all regions', async () => {
  const calls = stubFetch(() => new Response('<div class="ldst__window"><div class="parts__zero"></div></div>'));
  const res = await worker.fetch(workerRequest('/search/pvpteam?name=Missing'), createEnv().env);
  expect(new URL(calls[0].url).searchParams.get('dcname')).toBe('');
  expect(await res.json()).toMatchObject({ Results: [], Pagination: { Page: 1, PageTotal: 0, Total: 0 } });
});

test('one team fetch includes only roster members, not sidebar entries or job levels', async () => {
  const { env, kv } = createEnv();
  const calls = stubFetch(() => new Response(detail));
  const response = await worker.fetch(workerRequest(path), env);
  expect(response.headers.get('X-Cache-Status')).toBe('MISS');
  const body = await response.json();
  expect(body).toMatchObject({
    PvPTeam: { ...team, FormedAt: '2024-01-01T00:00:00.000Z' }, FetchedAt: expect.any(String),
    Members: [
      { ID: 12345678, Name: 'Sky Example', Avatar: '/avatar.png', World: 'Tiamat', DC: 'Gaia',
        TeamRole: 'Leader', Rank: 'Serpent Captain', RankIcon: '/gc.png', Matches: 0 },
      { ID: 12345679, Name: 'Moon Example', TeamRole: null, Rank: null, RankIcon: null, Matches: 1234 },
    ],
  });
  const hit = await worker.fetch(workerRequest(`/pvpteam/${id.toUpperCase()}`), env);
  expect(hit.headers.get('X-Cache-Status')).toBe('HIT');
  expect(await hit.json()).toEqual(body);
  expect(calls.map(c => c.url)).toEqual([`https://na.finalfantasyxiv.com/lodestone/pvpteam/${id}/`]);
  expect([...kv.keys()]).toEqual([cacheKey('pvpteam', 'na', id)]);
});

test('Japanese role and rank stay localized; missing match data is not zero', async () => {
  const calls = stubFetch(() => new Response(detail.replace('Leader', 'リーダー').replace('Serpent Captain', '少牙士')
    .replace('entry__pvpteam__battle__icon', 'unknown').replace('ldst_strftime', 'unknown')));
  const res = await worker.fetch(workerRequest(`${path}?dc=jp`), createEnv().env);
  expect(calls[0].url).toContain('https://jp.finalfantasyxiv.com');
  const body = await res.json();
  expect(body.PvPTeam.FormedAt).toBeNull();
  expect(body.Members[0]).toMatchObject({ TeamRole: 'リーダー', Rank: '少牙士', Matches: null });
});

test.each(['/pvpteam/1234', `/pvpteam/${'x'.repeat(40)}`, `${path}?page=2`, `${path}?dc=xx`,
  '/search/pvpteam?name=Sky&world=Gaia', '/search/pvpteam?name=Sky&region=xx', '/search/pvpteam?name=Sky&page=21'])(
  'invalid %s does not fetch', async url => {
    const calls = stubFetch(() => new Response(detail));
    expect((await worker.fetch(workerRequest(url), createEnv().env)).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

test.each(['entry__pvpteam__name--team', 'pvpteam__member', 'entry__bg'])('does not cache unreadable %s', async token => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { env, kv } = createEnv();
  stubFetch(() => new Response(detail.replaceAll(token, 'changed')));
  expect((await worker.fetch(workerRequest(path), env)).status).toBe(502);
  expect(kv.size).toBe(0);
});

test('404 is not_found for teams but upstream failure for search', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { env } = createEnv();
  stubFetch(() => new Response('', { status: 404 }));
  expect((await worker.fetch(workerRequest(path), env)).status).toBe(404);
  expect((await worker.fetch(workerRequest('/search/pvpteam?name=Sky'), env)).status).toBe(502);
});
