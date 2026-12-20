import { CITY } from './badges.mjs';

export const LNBP_BASE = 'https://lnbpback.truewisdom.co';
const HEADERS = {
  'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  origin: 'https://lnbp.mx', referer: 'https://lnbp.mx/calendar.html', accept: '*/*',
  'x-requested-with': 'XMLHttpRequest', 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
};
async function post(path, data = {}) {
  const r = await fetch(LNBP_BASE + path, { method: 'POST', headers: HEADERS, body: new URLSearchParams(data).toString() });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

const ZONES = { 13: 'America/Tijuana' };
const zoneOfTeam = (id) => ZONES[id] || 'America/Mexico_City';
const DEFAULT_SEASON = 36;

const wallParts = (ms, zone) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
export function shiftClock(date, time, from, to) {
  const [y, m, d] = date.split('-').map(Number), [h, mi, s] = time.split(':').map(Number);
  let t = Date.UTC(y, m - 1, d, h, mi, s || 0);
  const p = wallParts(t, from);
  t -= Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t;
  const dt = new Date(t);
  return { date: dt.toLocaleDateString('en-CA', { timeZone: to }), time: dt.toLocaleTimeString('en-GB', { timeZone: to, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' }) };
}

export function normalizeLnbp(items, teamId, { tz = CITY.tz || 'America/Cancun', zoneOf = zoneOfTeam } = {}) {
  return (items || [])
    .filter((g) => g.id_team_1 === teamId || g.id_team_2 === teamId)
    .map((g) => {
      const home = g.id_team_1 === teamId;
      const o = (home ? g.team_2 : g.team_1) || {};
      const ev = g.event || {};
      const when = ev.time_start && !home ? shiftClock(ev.date_start, ev.time_start, zoneOf(o.id), tz) : { date: ev.date_start, time: ev.time_start || null };
      const us = Number(home ? g.score_1 : g.score_2), them = Number(home ? g.score_2 : g.score_1);
      const final = us + them > 0;
      return {
        date: when.date, time: when.time, tbd: !ev.time_start, home, id: String(g.id),
        opp: { name: o.name || '?', short: o.name || '?', ...(o.full_url_logo ? { logo: LNBP_BASE + o.full_url_logo } : {}), ...(o.website ? { site: o.website } : {}) },
        venue: ev.venue, ...(final ? { res: { us, them, won: us > them } } : {}),
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.time).localeCompare(String(b.time)));
}

export async function lnbpSeason(teamId) {
  const day = (off) => new Date(Date.now() + off * 86400e3).toISOString().slice(0, 10);
  const d = await post('/sports/games/dates', { date_start: day(-240), date_end: day(240) });
  return normalizeLnbp(d.items, teamId);
}

const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');
export function lnbpStanding(rows, teamId, games = []) {
  const r = (rows || []).find((x) => Number(x.id_team) === Number(teamId));
  if (!r) throw new Error('team not in standings');
  const played = games.filter((g) => g.home && g.res);
  const home = played.length ? `${played.filter((g) => g.res.won).length}-${played.filter((g) => !g.res.won).length}` : undefined;
  return { record: `${r.games_won}-${r.games_lost}`, standing: r.place ? `${ordinal(Number(r.place))} in the LNBP` : undefined,
    ...(home ? { home } : {}), ...(r.team?.name ? { club: { name: r.team.name } } : {}) };
}
export async function lnbpForm(teamId) {
  const games = await lnbpSeason(teamId);
  let season = DEFAULT_SEASON;
  const newest = games.filter((g) => g.res).pop() || games[0];
  if (newest) { try { season = (await post('/sports/games/single', { id: newest.id })).item?.round?.id_season || season; } catch { } }
  const d = await post('/sports/standings/season', { id_season: season });
  return lnbpStanding(d.items_standing, teamId, games);
}
