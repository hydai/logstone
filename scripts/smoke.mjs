import { setTimeout as delay } from 'node:timers/promises';

if (!process.env.LOGSTONE_URL) throw Error('Set LOGSTONE_URL to the Worker base URL');
const base = new URL(process.env.LOGSTONE_URL);
const origin = 'https://ff14.tw';
const character = `/character/${process.env.CHARACTER_ID || '46441202'}`;
const company = `/freecompany/${process.env.FC_ID || '9232379236109629819'}`;
const named = rows => Array.isArray(rows) && rows.length > 0 && rows.every(row => row.Name?.trim());
const checks = [
  ['profile', character, d => d.Character?.Name && Array.isArray(d.Character.Gear)],
  ['jobs', `${character}/classjob`, d => d.ClassJobs?.CombatJobs?.Tank?.Paladin?.Level],
  ['achievements', `${character}/achievements`, d => named(d.Achievements)],
  ['minions', `${character}/minions`, d => named(d.Minions)],
  ['mounts', `${character}/mounts`, d => named(d.Mounts)],
  ['company', company, d => d.FreeCompany?.Name],
  ['members', `${company}/members`, d => named(d.Members)],
  ['search', '/search/character?name=Aoi', d => named(d.Results) && d.Pagination?.Total > 0],
  ['company-search', '/search/freecompany?name=Moon&world=_dc_Gaia&page=2', d =>
    named(d.Results) && d.Pagination?.Page === 2 && d.Results.every(row =>
      typeof row.ID === 'string' && /^\d+$/.test(row.ID) && row.DC === 'Gaia' && row.World
    )],
];

// A cold set can require 13 extra Lodestone requests. Keep this out of the daily run.
const setPath = `${character}/equipment`;
if (process.argv.includes('--equipment')) {
  const validItem = item => item?.Name && item.Icon && item.Slot && Number.isInteger(item.ItemLevel);
  checks.push(
    ['equipment-body', `${setPath}/Body`, d => validItem(d.Equipment) && d.Equipment.Slot === 'Body'],
    ['equipment-set', setPath, d => named(d.Equipment) && d.Equipment.some(item => item.Slot === 'Body') &&
      d.Equipment.every(item => validItem(item) && Number.isFinite(Date.parse(item.FetchedAt)))],
  );
}

const english = new Map();

for (const dc of ['na', 'jp']) {
  const pending = [...checks];
  const communities = [];
  if (process.argv.includes('--shells')) communities.push('cwls', 'linkshell');
  if (process.argv.includes('--pvpteam')) communities.push('pvpteam');
  for (const kind of communities) {
    const filter = kind === 'linkshell' ? 'world=_dc_Gaia' : 'region=jp';
    const matches = row => kind === 'linkshell' ? row.DC === 'Gaia' : row.Region === 'Japan';
    pending.push([`${kind}-search`, `/search/${kind}?name=Moon&${filter}`, data => {
      if (!named(data.Results) || !data.Results.every(matches)) return false;
      const { ID, Name } = data.Results[0];
      if (typeof ID !== 'string' || !/^[a-f0-9]+$/i.test(ID)) return false;
      // Discover an active community rather than pinning a live ID in the repo.
      pending.push([kind, `/${kind}/${ID}`, d => {
        const item = kind === 'pvpteam' ? d.PvPTeam : d.Linkshell;
        if (item?.ID !== ID || item.Name !== Name || !matches(item) || !named(d.Members)) return false;
        return kind === 'pvpteam' ? d.Members.some(member => Number.isInteger(member.Matches)) : d.Pagination?.Page === 1;
      }]);
      return true;
    }]);
  }
  for (const [label, path, valid] of pending) {
    const url = new URL(path, base);
    url.searchParams.set('dc', dc);
    try {
      const res = await fetch(url, { headers: { Origin: origin }, signal: AbortSignal.timeout(path === setPath ? 60000 : 15000) });
      if (!res.ok) throw Error(`HTTP ${res.status}`);
      if (res.headers.get('access-control-allow-origin') !== origin) throw Error('CORS');
      const cache = res.headers.get('x-cache-status');
      if (path.startsWith('/search/') ? cache !== null : !['MISS', 'HIT'].includes(cache)) throw Error('cache header');
      const data = await res.json();
      if (!Number.isFinite(Date.parse(data.FetchedAt)) || !valid(data)) throw Error('unexpected or empty data');
      const items = data.Minions ?? data.Mounts ?? data.Achievements;
      if (items) {
        const names = items.map(item => item.Name).join('\n');
        if (dc === 'na') english.set(label, names);
        else if (english.get(label) === names || !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(names)) {
          throw Error('expected Japanese names');
        }
      }
      console.log(dc, label, 'OK', cache ?? 'uncached');
    } catch (err) {
      console.error(dc, label, err instanceof SyntaxError ? 'invalid JSON' : err.message);
      process.exitCode = 1;
    }
    await delay(3000);
  }
}
