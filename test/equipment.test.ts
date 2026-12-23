import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import worker from '../src/index';
import { cacheKey } from '../src/lib/http';
import { createEnv, stubFetch, workerRequest } from './helpers/env';

const tooltip = readFileSync(new URL('./fixtures/equipment.html', import.meta.url), 'utf8');
const request = (suffix: string) => workerRequest(`/character/12345678/equipment${suffix}`);

afterEach(() => { vi.restoreAllMocks(); });

describe('single equipment slot', () => {
  test('separates the actual item, glamour and both levels; caches by language and slot', async () => {
    const { env, kv } = createEnv();
    const calls = stubFetch(() => new Response(tooltip));
    const response = await worker.fetch(request('/Body'), env);
    expect(response.headers.get('X-Cache-Status')).toBe('MISS');
    const data = await response.json();
    expect(data).toEqual({ CharacterID: 12345678, FetchedAt: expect.any(String), Equipment: {
      Slot: 'Body', Name: 'Sun & Moon Vest', Icon: '/actual.png', ItemLevel: 780, EquipLevel: 100,
      Glamour: { Name: 'Star Coat' },
    } });
    expect(kv.has(cacheKey('equipment', 'na', '12345678', 'Body'))).toBe(true);
    const hit = await worker.fetch(request('/Body'), env);
    expect(hit.headers.get('X-Cache-Status')).toBe('HIT');
    expect(await hit.json()).toEqual(data);
    await worker.fetch(request('/Body?dc=jp'), env);
    await worker.fetch(request('/Ring2'), env);
    expect(calls.map(c => c.url)).toEqual([
      'https://na.finalfantasyxiv.com/lodestone/character/12345678/equipment/tooltip/3',
      'https://jp.finalfantasyxiv.com/lodestone/character/12345678/equipment/tooltip/3',
      'https://na.finalfantasyxiv.com/lodestone/character/12345678/equipment/tooltip/12',
    ]);
  });

  test('Japanese tooltip without glamour', async () => {
    stubFetch(() => new Response(tooltip.replace('Sun &amp; Moon Vest', '星の服').replace('Star Coat', '')
      .replace('Item Level', 'ITEM LEVEL').replace('Lv. 100', 'Lv 100～')));
    const response = await worker.fetch(request('/Body?dc=jp'), createEnv().env);
    expect(await response.json()).toMatchObject({ Equipment: { Name: '星の服', ItemLevel: 780, EquipLevel: 100, Glamour: null } });
  });

  test.each(['/Belt', '/Facewear', '/3', '/Body?dc=eu'])('rejects %s before fetching', async suffix => {
    const calls = stubFetch(() => new Response(tooltip));
    expect((await worker.fetch(request(suffix), createEnv().env)).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  test.each([[404, 404], [403, 403], [429, 502], [200, 502]])('does not cache invalid responses (%i)', async (upstream, status) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { env, kv } = createEnv();
    stubFetch(() => new Response(tooltip.replace('Item Level 780', ''), { status: upstream }));
    const response = await worker.fetch(request('/OffHand'), env);
    expect(response.status).toBe(status);
    expect(response.headers.has('X-Cache-Status')).toBe(false);
    expect(kv.size).toBe(0);
  });
});
