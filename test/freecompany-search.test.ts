import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import worker from '../src/index';
import { createEnv, stubFetch, workerRequest } from './helpers/env';

const page = readFileSync(new URL('./fixtures/search-fc.html', import.meta.url), 'utf8');
const search = (query: string) => workerRequest(`/search/freecompany?${query}`);

afterEach(() => vi.restoreAllMocks());

describe('GET /search/freecompany', () => {
  test('preserves large IDs, crest order and optional fields without caching', async () => {
    const { env, kv } = createEnv();
    const calls = stubFetch(() => new Response(page));
    for (let i = 0; i < 2; i++) {
      const response = await worker.fetch(search('name=Moon&page=2'), env);
      expect(response.status).toBe(200);
      expect(response.headers.has('X-Cache-Status')).toBe(false);
      expect(await response.json()).toEqual({
        Results: [
          { ID: '9230000000000000123', Name: 'Moon & Star', World: 'Tiamat', DC: 'Gaia',
            GrandCompany: 'Order of the Twin Adder', ActiveMemberCount: 23, Crest: ['/base.png', '/top.png'] },
          { ID: '9230000000000000124', Name: 'Moonrise', World: '', DC: '', GrandCompany: '',
            ActiveMemberCount: null, Crest: [] },
        ],
        Pagination: { Page: 2, PageTotal: 20, Total: 1042 }, FetchedAt: expect.any(String),
      });
    }
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe('https://na.finalfantasyxiv.com/lodestone/freecompany/?q=Moon&worldname=&page=2');
    expect(kv.size).toBe(0);
  });

  test('forwards escaped names and DC filters and reads Japanese pagination', async () => {
    const calls = stubFetch(() => new Response(page.replace('1,042 Total', '1042 件')
      .replace('Page 2 of 20', '2ページ / 20ページ').replace('Order of the Twin Adder', '双蛇党')));
    const response = await worker.fetch(search('name=Moon%20%26%20Star&world=_dc_Gaia&page=2&dc=jp'), createEnv().env);
    expect(calls[0].url).toBe('https://jp.finalfantasyxiv.com/lodestone/freecompany/?q=Moon+%26+Star&worldname=_dc_Gaia&page=2');
    expect(await response.json()).toMatchObject({
      Results: [expect.objectContaining({ GrandCompany: '双蛇党' }), expect.anything()],
      Pagination: { Page: 2, PageTotal: 20, Total: 1042 },
    });
  });

  test.each(['', 'name=Moon&worldname=X', 'name=a&page=21', 'name=a&world=123', 'name=a&dc=eu'])(
    'rejects %s before fetching', async query => {
      const calls = stubFetch(() => new Response(page));
      expect((await worker.fetch(search(query), createEnv().env)).status).toBe(400);
      expect(calls).toHaveLength(0);
    });

  test('an explicit zero is a successful empty search', async () => {
    stubFetch(() => new Response('<div class="ldst__window"><div class="parts__total">0 件</div></div>'));
    const response = await worker.fetch(search('name=Empty'), createEnv().env);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ Results: [], Pagination: { Page: 1, PageTotal: 0, Total: 0 } });
  });

  test.each([200, 403, 404])('unreadable or refused results (%i) are upstream failures', async status => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stubFetch(() => new Response(page.replaceAll('/freecompany/', '/character/'), { status }));
    const response = await worker.fetch(search('name=Moon'), createEnv().env);
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: 'upstream' });
  });
});
