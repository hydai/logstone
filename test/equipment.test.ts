import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vitest';
import worker from '../src/index';
import { cacheKey } from '../src/lib/http';
import { createEnv, stubFetch, workerRequest } from './helpers/env';

const tooltip = readFileSync(new URL('./fixtures/equipment.html', import.meta.url), 'utf8');
const request = (suffix: string) => workerRequest(`/character/12345678/equipment${suffix}`);

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const profile = readFileSync(new URL('./fixtures/profile-na.html', import.meta.url), 'utf8');

describe('whole equipment set', () => {
  test('shares profile and slot entries both ways, pacing only missing tooltips', async () => {
    vi.useFakeTimers();
    const { env, kv } = createEnv();
    const calls = stubFetch(url => new Response(url.includes('tooltip') ? tooltip : profile));
    const single = await worker.fetch(request('/Body'), env);
    const first = await single.json();
    await vi.advanceTimersByTimeAsync(1000);
    await worker.fetch(workerRequest('/character/12345678'), env);
    const pending = worker.fetch(request(''), env);
    await vi.advanceTimersByTimeAsync(1499);
    expect(calls).toHaveLength(3);
    await vi.runAllTimersAsync();
    const response = await pending;
    expect(response.headers.get('X-Cache-Status')).toBe('MISS');
    const data = await response.json();
    expect(data.FetchedAt).toBe(first.FetchedAt);
    // Bard: two weapon slots, head and body; no other armor, ignore the soul crystal.
    expect(data.EstimatedAverageItemLevel).toBe(260);
    expect(data.Equipment.map(item => item.Slot)).toEqual(['MainHand', 'Head', 'Body', 'SoulCrystal']);
    expect(data.Equipment[2]).toEqual({ ...first.Equipment, FetchedAt: first.FetchedAt });
    expect(calls.map(c => c.url.split('/').pop())).toEqual(['3', '12345678', '0', '2', '13']);
    expect(kv.size).toBe(5);
    const hit = await worker.fetch(request(''), env);
    expect(hit.headers.get('X-Cache-Status')).toBe('HIT');
    expect(await hit.json()).toEqual(data);
    expect((await worker.fetch(request('/Head'), env)).headers.get('X-Cache-Status')).toBe('HIT');
    expect(calls).toHaveLength(5);
  });

  test('an empty profile gear list needs no tooltip requests', async () => {
    const calls = stubFetch(() => new Response(profile.replaceAll('character__item_icon__img', 'empty')));
    const response = await worker.fetch(request(''), createEnv().env);
    expect(await response.json()).toMatchObject({ CharacterID: 12345678, Equipment: [], EstimatedAverageItemLevel: null });
    expect(calls).toHaveLength(1);
  });

  test.each([404, 429])('stops on tooltip HTTP %i without caching a partial set', async status => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { env, kv } = createEnv();
    const calls = stubFetch(url => url.endsWith('/tooltip/2') ? new Response('', { status })
      : new Response(url.includes('tooltip') ? tooltip : profile));
    const pending = worker.fetch(request(''), env);
    await vi.advanceTimersByTimeAsync(5000);
    const response = await pending;
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: 'upstream' });
    expect(calls).toHaveLength(3);
    expect([...kv.keys()]).toEqual([cacheKey('character', 'na', '12345678'), cacheKey('equipment', 'na', '12345678', 'MainHand')]);
  });
});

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
