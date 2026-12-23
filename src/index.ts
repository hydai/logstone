import { CharacterParser } from './parsers/character-parser';
import { estimateAverageItemLevel } from './lib/item-level';
import { EQUIPMENT_SLOTS, equipmentSlot, parseEquipment } from './parsers/equipment-parser';
import { ClassJobParser } from './parsers/classjob-parser';
import { AchievementsParser } from './parsers/achievements-parser';
import { FreeCompanyParser } from './parsers/freecompany-parser';
import { FreeCompanyMembersParser } from './parsers/freecompany-members-parser';
import { MinionParser } from './parsers/minion-parser';
import { MountParser } from './parsers/mount-parser';
import { PvPTeamParser, PvPTeamSearchParser } from './parsers/pvpteam-parser';
import { LinkshellParser, LinkshellSearchParser, shellPaths, validShellId, type ShellKind } from './parsers/linkshell-parser';
import { CharacterSearchParser, FreeCompanySearchParser } from './parsers/search-parser';
import {
  BadRequestError,
  MOBILE_USER_AGENT,
  UpstreamError,
  cacheKey,
  errorStatus,
  fetchUpstreamText,
  parseDc,
  parsePage,
  withFetchedAt,
} from './lib/http';

export interface Env {
  LOGSTONE: KVNamespace;
  CACHE_TTL: string;
}

interface CacheEntry<T> {
  data: T;
  timestamp: number;
}

// How many CACHE_TTLs an entry stays fresh. Collections and achievements change slowly, so they are kept twice as long.
const TTL_DEFAULT = 1;
const TTL_COLLECTION = 2;

// The shortest expiry KV accepts, in seconds.
const KV_MIN_EXPIRATION_TTL = 60;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // 檢查請求來源是否被允許
    if (!isRequestAllowed(request)) {
      return new Response('Forbidden', { status: 403 });
    }

    // 處理 CORS preflight 請求
    if (request.method === 'OPTIONS') {
      return handleCORS(request);
    }

    // 處理不同的路徑
    const team = url.pathname.match(/^\/pvpteam\/([^/]+)$/);
    if (team) return handlePvPTeamRequest(request, env, team[1]);
    const shell = url.pathname.match(/^\/(cwls|linkshell)\/([^/]+)$/);
    if (shell) return handleShellRequest(request, env, shell[1] === 'cwls' ? 'cwls' : 'linkshell', shell[2]);

    const characterMatch = url.pathname.match(/^\/character\/(\d+)$/);
    const equipmentMatch = url.pathname.match(/^\/character\/(\d+)\/equipment(?:\/([^/]+))?$/);
    const classJobMatch = url.pathname.match(/^\/character\/(\d+)\/classjob$/);
    const achievementsMatch = url.pathname.match(/^\/character\/(\d+)\/achievements$/);
    const freecompanyMatch = url.pathname.match(/^\/freecompany\/(\d+)$/);
    const freecompanyMembersMatch = url.pathname.match(/^\/freecompany\/(\d+)\/members$/);
    const minionsMatch = url.pathname.match(/^\/character\/(\d+)\/minions$/);
    const mountsMatch = url.pathname.match(/^\/character\/(\d+)\/mounts$/);

    if (characterMatch) {
      return handleCharacterRequest(characterMatch[1], request, env);
    } else if (equipmentMatch) {
      return handleEquipmentRequest(equipmentMatch[1], equipmentMatch[2], request, env);
    } else if (classJobMatch) {
      return handleClassJobRequest(classJobMatch[1], request, env);
    } else if (achievementsMatch) {
      return handleAchievementsRequest(achievementsMatch[1], request, env);
    } else if (freecompanyMatch) {
      return handleFreeCompanyRequest(freecompanyMatch[1], request, env);
    } else if (freecompanyMembersMatch) {
      return handleFreeCompanyMembersRequest(freecompanyMembersMatch[1], request, env);
    } else if (minionsMatch) {
      return handleMinionsRequest(minionsMatch[1], request, env);
    } else if (mountsMatch) {
      return handleMountsRequest(mountsMatch[1], request, env);
    } else if (url.pathname === '/search/pvpteam') {
      return handleSearchRequest(request, 'pvpteam');
    } else if (url.pathname === '/search/cwls') {
      return handleSearchRequest(request, 'cwls');
    } else if (url.pathname === '/search/linkshell') {
      return handleSearchRequest(request, 'linkshell');
    } else if (url.pathname === '/search/character') {
      return handleSearchRequest(request, 'character');
    } else if (url.pathname === '/search/freecompany') {
      return handleSearchRequest(request, 'freecompany');
    } else {
      return new Response('Not Found', { status: 404 });
    }
  }
};

async function handleCharacterRequest(characterId: string, request: Request, env: Env): Promise<Response> {
  try {
    const dc = parseDc(new URL(request.url));
    return await respondWithCache(request, env, cacheKey('character', dc, characterId), TTL_DEFAULT, () =>
      fetchCharacterData(characterId, dc)
    );
  } catch (error) {
    return errorResponse(error, request);
  }
}

async function handleEquipmentRequest(characterId: string, name: string | undefined, request: Request, env: Env): Promise<Response> {
  try {
    const dc = parseDc(new URL(request.url));
    // Pace misses within this request only. Hits never wait or trigger a tooltip fetch.
    let fetchedTooltip = false;
    const readSlot = ([slot, box]: ReturnType<typeof equipmentSlot>) =>
      loadCached(env, cacheKey('equipment', dc, characterId, slot), TTL_DEFAULT, async () => {
        if (fetchedTooltip) await new Promise(resolve => setTimeout(resolve, 1500));
        fetchedTooltip = true;
        const url = `https://${dc}.finalfantasyxiv.com/lodestone/character/${characterId}/equipment/tooltip/${box}`;
        const html = await fetchUpstreamText(url);
        return { CharacterID: Number(characterId), Equipment: parseEquipment(html, slot) };
      });

    if (name !== undefined) return cachedResponse(request, await readSlot(equipmentSlot(name)));

    const profile = await loadCached(env, cacheKey('character', dc, characterId), TTL_DEFAULT, () =>
      fetchCharacterData(characterId, dc)
    );
    const equipped = new Set(profile.data.Character.Gear.map((item: { Slot: string }) => item.Slot));
    const items = [];
    let { timestamp, hit } = profile;
    for (const entry of EQUIPMENT_SLOTS) {
      if (!equipped.has(entry[0])) continue;
      try {
        const item = await readSlot(entry);
        items.push(withFetchedAt(item.data.Equipment, item.timestamp));
        timestamp = Math.min(timestamp, item.timestamp);
        hit = hit && item.hit;
      } catch (error) {
        // A listed item disappearing is not evidence that the character does not exist.
        if (error instanceof UpstreamError && error.status === 404) {
          throw new UpstreamError(502, `Missing tooltip for equipped slot ${entry[0]}`);
        }
        throw error;
      }
    }
    // Never persist a second snapshot that could outlive its constituent entries.
    const data = {
      CharacterID: Number(characterId),
      Equipment: items,
      EstimatedAverageItemLevel: estimateAverageItemLevel(profile.data.Character.ActiveClassJob?.Key, items),
    };
    return cachedResponse(request, { data, timestamp, hit });
  } catch (error) {
    return errorResponse(error, request);
  }
}

async function handleClassJobRequest(characterId: string, request: Request, env: Env): Promise<Response> {
  try {
    const dc = parseDc(new URL(request.url));
    return await respondWithCache(request, env, cacheKey('classjob', dc, characterId), TTL_DEFAULT, () =>
      fetchClassJobData(characterId, dc)
    );
  } catch (error) {
    return errorResponse(error, request);
  }
}

async function fetchCharacterData(characterId: string, dc: 'na' | 'jp'): Promise<any> {
  const url = `https://${dc}.finalfantasyxiv.com/lodestone/character/${characterId}`;

  const html = await fetchUpstreamText(url);

  // 解析 HTML 並提取角色資料
  const characterData = parseCharacterHTML(html, characterId);

  return {
    Character: {
      ID: parseInt(characterId),
      ...characterData
    }
  };
}

function parseCharacterHTML(html: string, characterId: string): any {
  const parser = new CharacterParser();
  return parser.parse(html);
}

// 檢查請求是否來自允許的來源
function isRequestAllowed(request: Request): boolean {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  const referer = request.headers.get('Referer');


  // 允許的來源域名
  const allowedDomains = ['ff14.tw'];

  // 檢查 Origin header
  if (origin) {
    const originUrl = new URL(origin);


    return allowedDomains.some(domain =>
      originUrl.hostname === domain || originUrl.hostname.endsWith(`.${domain}`)
    );
  }

  // 檢查 Referer header
  if (referer) {
    try {
      const refererUrl = new URL(referer);


      return allowedDomains.some(domain =>
        refererUrl.hostname === domain || refererUrl.hostname.endsWith(`.${domain}`)
      );
    } catch {
      return false;
    }
  }

  // 如果沒有 Origin 或 Referer，拒絕請求
  return false;
}

// CORS 處理函數
function getAllowedOrigin(request: Request): string | null {
  const origin = request.headers.get('Origin');

  if (!origin) return null;

  // 允許的來源域名
  const allowedOrigins = [
    'https://ff14.tw',
    'https://www.ff14.tw',
  ];


  if (allowedOrigins.includes(origin)) {
    return origin;
  }

  return null;
}

function handleCORS(request: Request): Response {
  const allowedOrigin = getAllowedOrigin(request);

  if (!allowedOrigin) {
    return new Response('Forbidden', { status: 403 });
  }

  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': allowedOrigin,
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
    }
  });
}

function createResponse(
  body: string,
  request: Request,
  cacheStatus: string | null = null,
  status: number = 200
): Response {
  const allowedOrigin = getAllowedOrigin(request);

  const headers: HeadersInit = {
    'Content-Type': 'application/json',
  };

  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin;
    headers['Access-Control-Allow-Methods'] = 'GET, OPTIONS';
  }

  if (cacheStatus) {
    headers['X-Cache-Status'] = cacheStatus;
  }

  return new Response(body, { status, headers });
}

// Answers from KV while the entry is fresh, otherwise loads the data from Lodestone and keeps it.
// Either way the response says when the data was fetched: a hit reports the time of the first fetch.
async function respondWithCache(
  request: Request,
  env: Env,
  key: string,
  ttlFactor: number,
  load: () => Promise<object>
): Promise<Response> {
  return cachedResponse(request, await loadCached(env, key, ttlFactor, load));
}

function cachedResponse(request: Request, entry: CacheEntry<object> & { hit: boolean }): Response {
  return createResponse(JSON.stringify(withFetchedAt(entry.data, entry.timestamp)), request, entry.hit ? 'HIT' : 'MISS');
}

async function loadCached<T extends object>(
  env: Env, key: string, ttlFactor: number, load: () => Promise<T>
): Promise<CacheEntry<T> & { hit: boolean }> {
  const ttl = parseInt(env.CACHE_TTL || '86400') * ttlFactor; // seconds

  const cached = await env.LOGSTONE.get(key);
  if (cached) {
    const cacheEntry: CacheEntry<T> = JSON.parse(cached);

    if (Date.now() - cacheEntry.timestamp < ttl * 1000) {
      return { ...cacheEntry, hit: true };
    }
  }

  const data = await load();
  const cacheEntry: CacheEntry<T> = { data, timestamp: Date.now() };
  try {
    // KV drops the entry once it is no longer served, so no entry stays in KV for good.
    await env.LOGSTONE.put(key, JSON.stringify(cacheEntry), {
      expirationTtl: Math.max(KV_MIN_EXPIRATION_TTL, ttl),
    });
  } catch (error) {
    // The answer is good even when it cannot be kept, for example once the free plan's 1,000 writes
    // a day are used up: it is still sent, and the next request asks Lodestone again.
    console.error(`Could not save ${key} in KV:`, error);
  }

  return { ...cacheEntry, hit: false };
}

// Answers a failure with its status and `{ "error": <code> }`. 5xx are logged as errors. A 403 from
// Lodestone, answered as private, is logged as a warning: Lodestone refusing the Worker itself looks
// just the same. The rest are the caller's doing and are not logged.
function errorResponse(error: unknown, request: Request): Response {
  const { status, code } = errorStatus(error);
  if (status >= 500) {
    console.error('Error:', error);
  } else if (code === 'private') {
    const url = new URL(request.url);
    console.warn(`HTTP 403 from Lodestone for ${url.pathname}${url.search}, answered as private`);
  }
  return createResponse(JSON.stringify({ error: code }), request, null, status);
}

async function fetchClassJobData(characterId: string, dc: 'na' | 'jp'): Promise<any> {
  const url = `https://${dc}.finalfantasyxiv.com/lodestone/character/${characterId}/class_job`;

  const html = await fetchUpstreamText(url);

  // 解析 HTML 並提取職業資料
  const parser = new ClassJobParser();
  const classJobData = parser.parse(html);

  return {
    CharacterID: parseInt(characterId),
    ClassJobs: classJobData
  };
}

async function handleAchievementsRequest(characterId: string, request: Request, env: Env): Promise<Response> {
  try {
    const url = new URL(request.url);
    const dc = parseDc(url);
    const page = parsePage(url);
    return await respondWithCache(request, env, cacheKey('achievements', dc, characterId, `page${page}`), TTL_COLLECTION, () =>
      fetchAchievementsData(characterId, page, dc)
    );
  } catch (error) {
    return errorResponse(error, request);
  }
}

async function fetchAchievementsData(characterId: string, page: number = 1, dc: 'na' | 'jp'): Promise<any> {
  const url = `https://${dc}.finalfantasyxiv.com/lodestone/character/${characterId}/achievement?page=${page}`;

  const html = await fetchUpstreamText(url);

  // 解析 HTML 並提取成就資料
  const parser = new AchievementsParser();
  const achievementsData = parser.parse(html, page);

  return {
    CharacterID: parseInt(characterId),
    ...achievementsData
  };
}

async function handleFreeCompanyRequest(freecompanyId: string, request: Request, env: Env): Promise<Response> {
  try {
    const dc = parseDc(new URL(request.url));
    return await respondWithCache(request, env, cacheKey('freecompany', dc, freecompanyId), TTL_DEFAULT, () =>
      fetchFreeCompanyData(freecompanyId, dc)
    );
  } catch (error) {
    return errorResponse(error, request);
  }
}

async function fetchFreeCompanyData(freecompanyId: string, dc: 'na' | 'jp'): Promise<any> {
  const url = `https://${dc}.finalfantasyxiv.com/lodestone/freecompany/${freecompanyId}`;

  const html = await fetchUpstreamText(url);

  // 解析 HTML 並提取 Free Company 資料
  const parser = new FreeCompanyParser();
  const freecompanyData = parser.parse(html);

  return {
    FreeCompany: freecompanyData
  };
}

async function handleFreeCompanyMembersRequest(freecompanyId: string, request: Request, env: Env): Promise<Response> {
  try {
    const url = new URL(request.url);
    const dc = parseDc(url);
    const page = parsePage(url);
    return await respondWithCache(request, env, cacheKey('members', dc, freecompanyId, `page${page}`), TTL_DEFAULT, () =>
      fetchFreeCompanyMembersData(freecompanyId, page, dc)
    );
  } catch (error) {
    return errorResponse(error, request);
  }
}

async function fetchFreeCompanyMembersData(freecompanyId: string, page: number = 1, dc: 'na' | 'jp'): Promise<any> {
  const url = `https://${dc}.finalfantasyxiv.com/lodestone/freecompany/${freecompanyId}/member?page=${page}`;

  const html = await fetchUpstreamText(url);

  // 解析 HTML 並提取成員資料
  const parser = new FreeCompanyMembersParser();
  const membersData = parser.parse(html, page);

  return {
    FreeCompanyID: freecompanyId,
    ...membersData
  };
}

async function handleMinionsRequest(characterId: string, request: Request, env: Env): Promise<Response> {
  try {
    const dc = parseDc(new URL(request.url));
    return await respondWithCache(request, env, cacheKey('minions', dc, characterId), TTL_COLLECTION, () =>
      fetchMinionsData(characterId, dc)
    );
  } catch (error) {
    return errorResponse(error, request);
  }
}

async function fetchMinionsData(characterId: string, dc: 'na' | 'jp'): Promise<any> {
  const url = `https://${dc}.finalfantasyxiv.com/lodestone/character/${characterId}/minion`;

  // Only the mobile page writes the names of the minions.
  const html = await fetchUpstreamText(url, { headers: { 'User-Agent': MOBILE_USER_AGENT } });

  // 解析 HTML 並提取寵物資料
  const parser = new MinionParser();
  const minionsData = parser.parse(html);

  return {
    CharacterID: parseInt(characterId),
    ...minionsData
  };
}

async function handleMountsRequest(characterId: string, request: Request, env: Env): Promise<Response> {
  try {
    const dc = parseDc(new URL(request.url));
    return await respondWithCache(request, env, cacheKey('mounts', dc, characterId), TTL_COLLECTION, () =>
      fetchMountsData(characterId, dc)
    );
  } catch (error) {
    return errorResponse(error, request);
  }
}

async function fetchMountsData(characterId: string, dc: 'na' | 'jp'): Promise<any> {
  const url = `https://${dc}.finalfantasyxiv.com/lodestone/character/${characterId}/mount`;

  // Only the mobile page writes the names of the mounts.
  const html = await fetchUpstreamText(url, { headers: { 'User-Agent': MOBILE_USER_AGENT } });

  // 解析 HTML 並提取坐騎資料
  const parser = new MountParser();
  const mountsData = parser.parse(html);

  return {
    CharacterID: parseInt(characterId),
    ...mountsData
  };
}

async function handlePvPTeamRequest(request: Request, env: Env, id: string): Promise<Response> {
  try {
    if (!/^[a-f0-9]{40}$/i.test(id)) throw new BadRequestError('Invalid PvP team ID');
    const url = new URL(request.url);
    for (const key of url.searchParams.keys()) {
      if (key !== 'dc') throw new BadRequestError('PvP team details only accept dc');
    }
    const dc = parseDc(url);
    const teamId = id.toLowerCase();
    return await respondWithCache(request, env, cacheKey('pvpteam', dc, teamId), TTL_DEFAULT, async () => {
      const html = await fetchUpstreamText(`https://${dc}.finalfantasyxiv.com/lodestone/pvpteam/${teamId}/`);
      return new PvPTeamParser().parse(html, teamId);
    });
  } catch (error) {
    return errorResponse(error, request);
  }
}

async function handleShellRequest(request: Request, env: Env, kind: ShellKind, id: string): Promise<Response> {
  try {
    if (!validShellId(kind, id)) throw new BadRequestError('Invalid linkshell ID');
    const url = new URL(request.url);
    const dc = parseDc(url);
    const page = parsePage(url);
    return await respondWithCache(request, env, cacheKey(kind, dc, id, `page${page}`), TTL_DEFAULT, async () => {
      const html = await fetchUpstreamText(`https://${dc}.finalfantasyxiv.com/lodestone/${shellPaths[kind]}/${id}/?page=${page}`);
      return new LinkshellParser().parse(html, kind, id, page);
    });
  } catch (error) {
    return errorResponse(error, request);
  }
}

// Lodestone lists at most 1000 matches, 50 to a page.
const SEARCH_MAX_PAGE = 20;
const SEARCH_MAX_NAME_LENGTH = 40;
// The only parameters a search takes. Any other one is a 400: a filter under another name (Lodestone's
// own `worldname` instead of `world`, or a typo) would otherwise search every world without a word.
const SEARCH_PARAMETERS = new Set(['name', 'world', 'page', 'dc']);
const REGION_PARAMETERS = new Set(['name', 'region', 'page', 'dc']);
const REGIONS = new Map([['', ''], ['jp', '_region_1'], ['na', '_region_2'], ['eu', '_region_3'], ['oc', '_region_4']]);

// A search is kept nowhere. Not in KV: its free plan allows 1,000 writes a day, and searches are more
// frequent than looking up a character. Not in the Cache API either, which would do but is not needed.
// FetchedAt is the time of this fetch.
type SearchKind = 'character' | 'freecompany' | 'pvpteam' | ShellKind;

function usesRegion(kind: SearchKind): boolean {
  return kind === 'cwls' || kind === 'pvpteam';
}

async function handleSearchRequest(request: Request, kind: SearchKind): Promise<Response> {
  try {
    const url = new URL(request.url);
    const dc = parseDc(url);
    const { name, location, page } = parseSearchQuery(url, kind);
    const data = await fetchSearchData(kind, name, location, page, dc);
    return createResponse(JSON.stringify(withFetchedAt(data, Date.now())), request);
  } catch (error) {
    return errorResponse(error, request);
  }
}

function parseSearchQuery(url: URL, kind: SearchKind) {
  const allowed = usesRegion(kind) ? REGION_PARAMETERS : SEARCH_PARAMETERS;
  for (const key of url.searchParams.keys()) {
    if (!allowed.has(key)) {
      throw new BadRequestError('Unknown search parameter');
    }
  }

  // A name is counted in characters, not in UTF-16 units: an emoji or a rare kanji is one character.
  const name = (url.searchParams.get('name') ?? '').trim();
  const length = [...name].length;
  if (length < 1 || length > SEARCH_MAX_NAME_LENGTH) {
    throw new BadRequestError(`Invalid name. Use 1 to ${SEARCH_MAX_NAME_LENGTH} characters`);
  }

  // The values of Lodestone's own `worldname`: nothing for all worlds, `_dc_` and a data center, or a world.
  const world = url.searchParams.get('world') ?? '';
  if (world !== '' && !/^(?:_dc_)?[A-Za-z]+$/.test(world)) {
    throw new BadRequestError('Invalid world. Use a world, a data center written as _dc_<name>, or nothing');
  }

  const page = parsePage(url);
  if (page > SEARCH_MAX_PAGE) {
    throw new BadRequestError(`Invalid page. Use a whole number from 1 to ${SEARCH_MAX_PAGE}`);
  }

  const location = usesRegion(kind) ? REGIONS.get(url.searchParams.get('region') ?? '') : world;
  if (location === undefined) throw new BadRequestError('Invalid search region');
  return { name, location, page };
}

async function fetchSearchData(
  kind: SearchKind,
  name: string,
  location: string,
  page: number,
  dc: 'na' | 'jp'
) {
  // URLSearchParams escapes the name, whatever it holds, so Lodestone reads the name as it was typed.
  const path = kind === 'cwls' ? shellPaths.cwls : kind;
  const url = new URL(`https://${dc}.finalfantasyxiv.com/lodestone/${path}/`);
  url.searchParams.set('q', name);
  // Omitting dcname selects the language site's home region; an explicit empty value selects all.
  url.searchParams.set(usesRegion(kind) ? 'dcname' : 'worldname', location);
  url.searchParams.set('page', String(page));

  let html: string;
  try {
    html = await fetchUpstreamText(url.href);
  } catch (error) {
    // Lodestone answers a search with a 200 page even when nobody matches, and the page says so. A 404 or
    // a 403 for the search URL is therefore Lodestone failing, not the "no such character" or "private" of
    // the other endpoints: it is a 502 `upstream` like any other failure, logged like one with the status
    // Lodestone really sent.
    if (error instanceof UpstreamError && (error.status === 404 || error.status === 403)) {
      throw new UpstreamError(502, `Lodestone answered the search with HTTP ${error.status}, not with a page of results`);
    }
    throw error;
  }

  // 解析 HTML 並提取搜尋結果
  if (kind === 'pvpteam') return new PvPTeamSearchParser().parse(html);
  if (kind === 'cwls' || kind === 'linkshell') return new LinkshellSearchParser(kind).parse(html);
  const parser = kind === 'freecompany' ? new FreeCompanySearchParser() : new CharacterSearchParser();
  return parser.parse(html);
}
