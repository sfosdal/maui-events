import { TEAMS, CITY } from './badges.mjs';
import { cleanMarks } from './marks.mjs';
import { addClips } from './highlights.mjs';
import { lnbpSeason, lnbpForm } from './lnbp.mjs';
import { readFileSync } from 'node:fs';

const UA = CITY.userAgent;
const TZ = CITY.tz || 'America/Los_Angeles';
const seattleDate = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ });
const easternTime = (iso) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'America/New_York', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });
const easternDate = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const seattleTime = (iso) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: TZ, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' });
export const htRegular = (x) => /regular season/i.test(x.name) || /^\d{4}-\d{2}$/.test(String(x.name).trim());
const MLB_LOGO_FIX = { 115: 'https://a.espncdn.com/i/teamlogos/mlb/500/col.png' };
const slugName = (name) => String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');

async function getJson(url, bare) {
  const r = await fetch(url, { headers: bare ? { accept: 'application/json' } : { 'user-agent': UA, accept: 'application/json' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

export function pickBroadcasts(list, ours = true) {
  const out = { tv: [], radio: [] };
  const usable = (list || []).filter((b) => b && b.name && (b.national || b.home === ours));
  for (const b of [...usable.filter((b) => b.national), ...usable.filter((b) => !b.national)]) {
    const arr = out[b.kind];
    if (arr && !arr.includes(b.name)) arr.push(b.name);
  }
  if (!out.tv.length) delete out.tv;
  if (!out.radio.length) delete out.radio;
  return Object.keys(out).length ? out : undefined;
}
const withWatch = (game, list) => { const w = pickBroadcasts(list, game.home); return w ? { ...game, watch: w } : game; };
const withResult = (game, res) => (res ? { ...game, res } : game);

const slugCity = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export function normalizeMlb(d, teamId, sportId = 1) {
  return (d.dates || []).flatMap((day) => (day.games || [])
    .filter((g) => g.teams?.home?.team?.id === teamId || g.teams?.away?.team?.id === teamId)
    .filter((g) => !/^[EA]$/.test(g.gameType || 'R'))
    .map((g) => {
      const home = g.teams.home.team.id === teamId;
      const o = (home ? g.teams.away : g.teams.home).team || {};
      const tbd = !!g.status?.startTimeTBD;
      const us = home ? g.teams.home : g.teams.away, them = home ? g.teams.away : g.teams.home;
      const final = g.status?.abstractGameState === 'Final' && us.score != null && them.score != null;
      return withResult(withWatch({
        date: g.officialDate || day.date, time: tbd || !g.gameDate ? null : seattleTime(g.gameDate), tbd, home,
        ...(g.gamePk ? { id: String(g.gamePk) } : {}),
        ...(g.gameType === 'S' ? { pre: true } : g.gameType && g.gameType !== 'R' ? { playoff: true } : {}),
        opp: { name: o.name, short: o.teamName || o.clubName || o.name, abbrev: o.abbreviation,
          logo: o.id ? (MLB_LOGO_FIX[o.id] || `https://www.mlbstatic.com/team-logos/${o.id}.svg`) : undefined,
          site: o.teamName ? (sportId === 1 ? `https://www.mlb.com/${slugName(o.teamName)}` : `https://www.milb.com/${slugCity(o.locationName || o.shortName || o.teamName)}`) : undefined },
        venue: g.venue?.name,
      }, (g.broadcasts || []).filter((b) => (!b.language || b.language === 'en') && b.type !== 'INET').map((b) => ({
        kind: b.type === 'TV' ? 'tv' : 'radio', name: b.name, home: b.homeAway === 'home', national: !!b.isNational,
      }))), final ? { us: us.score, them: them.score, won: !!us.isWinner } : null);
    }));
}
async function mlb(teamId, sportId = 1) {
  const start = new Date(Date.now() - 240 * 86400e3).toISOString().slice(0, 10);
  const end = new Date(Date.now() + 240 * 86400e3).toISOString().slice(0, 10);
  const d = await getJson(`https://statsapi.mlb.com/api/v1/schedule?sportId=${sportId}&teamId=${teamId}&startDate=${start}&endDate=${end}&hydrate=broadcasts(all),team`);
  return normalizeMlb(d, teamId, sportId);
}
async function milbForm(leagueId, teamId, leagueName, slug, label) {
  const season = new Date().getFullYear();
  const d = await getJson(`https://statsapi.mlb.com/api/v1/standings?leagueId=${leagueId}&season=${season}&standingsTypes=regularSeason&hydrate=team`);
  const rows = (d.records || []).flatMap((r) => r.teamRecords || []);
  const r = rows.find((x) => Number(x.team?.id) === Number(teamId));
  if (!r) throw new Error('team not in standings');
  const n = Number(r.leagueRank || r.divisionRank);
  const news = await clubNews(slug, label, Promise.resolve([]));
  const home = (r.records?.splitRecords || []).find((x) => x.type === 'home');
  return { record: `${r.wins}-${r.losses}`, standing: n ? `${ordinal(n)} in the ${leagueName || 'league'}` : undefined,
    ...(home ? { home: `${home.wins}-${home.losses}` } : {}), ...(news.length ? { news } : {}), ...(r.team?.name ? { club: { name: r.team.name } } : {}) };
}

export function normalizeNhl(d, abbrev) {
  return (d.games || [])
    .filter((g) => g.homeTeam?.abbrev === abbrev || g.awayTeam?.abbrev === abbrev)
    .map((g) => {
      const home = g.homeTeam?.abbrev === abbrev;
      const o = (home ? g.awayTeam : g.homeTeam) || {};
      const nick = o.commonName?.default, place = o.placeName?.default;
      const tbd = (g.gameScheduleState || 'OK') !== 'OK';
      const us = home ? g.homeTeam : g.awayTeam, them = home ? g.awayTeam : g.homeTeam;
      const final = /^(OFF|FINAL)$/.test(g.gameState || '') && us?.score != null && them?.score != null;
      const ot = g.gameOutcome?.lastPeriodType;
      return withResult(withWatch({
        date: g.gameDate, time: tbd || !g.startTimeUTC ? null : seattleTime(g.startTimeUTC), tbd, home, ...(g.id ? { id: String(g.id) } : {}),
        ...(g.gameType === 3 ? { playoff: true } : g.gameType === 1 ? { pre: true } : {}),
        opp: { name: [place, nick].filter(Boolean).join(' ') || o.abbrev, short: nick || o.abbrev, abbrev: o.abbrev,
          logo: o.logo, site: nick ? `https://www.nhl.com/${slugName(nick)}` : undefined },
        venue: g.venue?.default,
      }, (g.tvBroadcasts || []).map((b) => ({ kind: 'tv', name: b.network, home: b.market === 'H', national: b.market === 'N' }))),
      final ? { us: us.score, them: them.score, won: us.score > them.score, ...(ot && ot !== 'REG' ? { ot } : {}) } : null);
    });
}
async function nhl(abbrev) {
  const d = await getJson(`https://api-web.nhle.com/v1/club-schedule-season/${abbrev}/now`);
  return normalizeNhl(d, abbrev);
}

export function normalizeEspn(d, teamId, keepWeek, forcePre) {
  const out = [];
  for (const e of d.events || []) {
    const c = e.competitions?.[0];
    const us = c?.competitors?.find((t) => String(t.team?.id) === String(teamId));
    if (!c || !us) continue;
    const home = us.homeAway === 'home';
    const o = (c.competitors.find((t) => t !== us) || {}).team || {};
    const detail = c.status?.type?.detail || '';
    const placeholder = c.timeValid === false || easternTime(e.date) === '23:59';
    const tbd = placeholder || /\bTB[AD]\b/i.test(detail);
    const them = c.competitors.find((t) => t !== us);
    const score = (t) => { const v = t?.score?.displayValue ?? t?.score?.value ?? t?.score; return v == null || v === '' ? null : Number(v); };
    const final = !!c.status?.type?.completed && score(us) != null && score(them) != null;
    out.push(withResult(withWatch({
      date: placeholder ? easternDate(e.date) : seattleDate(e.date), time: tbd ? null : seattleTime(e.date), tbd, home,
      ...(e.season?.type === 3 ? { playoff: true } : forcePre || e.season?.type === 1 ? { pre: true } : {}),
      ...(keepWeek && e.week?.number != null && e.season?.year ? { week: e.week.number, season: e.season.year } : {}),
      opp: { name: o.displayName, short: o.shortDisplayName || o.displayName, abbrev: o.abbreviation,
        logo: o.logos?.[0]?.href, site: (o.links || []).find((l) => (l.rel || []).includes('clubhouse'))?.href },
      venue: c.venue?.fullName,
      ...(home && c.venue?.address?.city ? { city: [c.venue.address.city, c.venue.address.state].filter(Boolean).join(', ').replace(/, Washington$/, ', WA') } : {}),
    }, (c.broadcasts || []).map((b) => ({
      kind: /radio/i.test(b.type?.shortName || '') ? 'radio' : 'tv', name: b.media?.shortName || b.media?.name,
      home: /home/i.test(b.market?.type || ''), national: /national/i.test(b.market?.type || ''),
    }))), final ? { us: score(us), them: score(them), won: !!us.winner } : null));
  }
  return out;
}
async function espn(sport, league, teamId) {
  const base = `https://site.api.espn.com/apis/site/v2/sports/${sport}/${league}/teams/${teamId}/schedule`;
  const first = await getJson(base, true);
  const games = normalizeEspn(first, teamId, sport === 'football', first.season?.type === 1);
  if (sport === 'football') {
    try {
      const seen = new Set(games.map((g) => g.date));
      for (const g of normalizeEspn(await getJson(base + '?seasontype=1', true), teamId, true, true)) if (!seen.has(g.date)) games.push(g);
      games.sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
    } catch (e) { console.error(`schedules: ${league} preseason skipped — ${e.message}`); }
  }
  if (/^(nba|mens-college-basketball|womens-college-basketball)$/.test(league)) {
    try {
      const seen = new Set(games.map((g) => g.date));
      for (const g of normalizeEspn(await getJson(base + '?seasontype=2', true), teamId)) if (!seen.has(g.date)) games.push(g);
      games.sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
    } catch (e) { console.error(`schedules: ${league} regular season skipped — ${e.message}`); }
  }
  if (sport === 'soccer') {
    const seen = new Set(games.map((g) => g.date + '|' + g.opp.name));
    for (const g of normalizeEspn(await getJson(base + '?fixture=true', true), teamId)) {
      if (!seen.has(g.date + '|' + g.opp.name)) { seen.add(g.date + '|' + g.opp.name); games.push(g); }
    }
    games.sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  }
  return games;
}

const HT = (league, key) => `https://lscluster.hockeytech.com/feed/index.php?feed=modulekit&key=${key}&fmt=json&client_code=${league}&lang=en`;
const PWHL = HT('pwhl', '446521baf8c38984');
const pwhlSlug = (name) => String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const PWHL_OPTS = { logo: (oid) => `https://assets.leaguestat.com/pwhl/logos/${oid}.png`, site: (oname) => `https://www.thepwhl.com/en/teams/${pwhlSlug(oname)}` };
export function normalizePwhl(games, teamId, playoff, pre, opts = PWHL_OPTS) {
  return (games || []).filter((g) => g.home_team === String(teamId) || g.visiting_team === String(teamId)).map((g) => {
    const home = g.home_team === String(teamId);
    const oid = home ? g.visiting_team : g.home_team;
    const oname = home ? g.visiting_team_name : g.home_team_name;
    const onick = home ? g.visiting_team_nickname : g.home_team_nickname;
    const tbd = g.time_tbd === '1' || g.date_tbd === '1';
    const usG = Number(home ? g.home_goal_count : g.visiting_goal_count), themG = Number(home ? g.visiting_goal_count : g.home_goal_count);
    const final = g.final === '1' && Number.isFinite(usG) && Number.isFinite(themG);
    const ot = /\bSO\b/.test(g.game_status || '') ? 'SO' : /\bOT\b/.test(g.game_status || '') ? 'OT' : null;
    const site = opts.site ? opts.site(oname, oid) : undefined;
    return withResult({
      date: g.date_played, time: tbd || !g.GameDateISO8601 ? null : seattleTime(g.GameDateISO8601), tbd, home,
      ...(playoff ? { playoff: true } : pre ? { pre: true } : {}),
      opp: { name: oname, short: onick || oname, abbrev: home ? g.visiting_team_code : g.home_team_code,
        logo: opts.logo(oid), ...(site ? { site } : {}) },
      venue: String(g.venue_name || '').split(/\s*[|]\s*|\s+-\s+/)[0].trim(),
      ...(home && g.venue_location ? { city: String(g.venue_location).trim() } : {}),
    }, final ? { us: usG, them: themG, won: usG > themG, ...(ot ? { ot } : {}) } : null);
  });
}
export function pwhlOdds(games, rows, teamId, leagueName = 'PWHL', oppId = (g) => (String(g.opp?.logo || '').match(/logos\/(\d+)\.\w+/) || [])[1]) {
  const share = {};
  for (const r of rows || []) { const gp = Number(r.games_played); if (gp) share[String(r.team_id)] = Number(r.points) / (2 * gp); }
  const us = share[String(teamId)];
  return (games || []).map((g) => {
    const oid = oppId(g), them = share[oid] ?? 0.5;
    if (g.res || us == null) return g;
    const edge = 0.03, a = Math.min(0.97, Math.max(0.03, us + (g.home ? edge : -edge))), b = Math.min(0.97, Math.max(0.03, them + (g.home ? -edge : edge)));
    const p = Math.round((a - a * b) / (a + b - 2 * a * b) * 100);
    return { ...g, odds: { us: p, them: 100 - p, draw: 0, est: true, source: `an estimate from the two clubs' records — no line for the ${leagueName}` } };
  });
}
async function hockeytechSeasons(base) {
  return (await getJson(`${base}&view=seasons`)).SiteKit.Seasons.map((x) => ({ id: Number(x.season_id), name: x.season_name })).sort((a, b) => b.id - a.id);
}
async function hockeytechStandings(base, seasons, teamId) {
  for (const s of seasons.filter(htRegular)) {
    const rows = (await getJson(`${base}&view=statviewtype&type=standings&stat=conference&season_id=${s.id}`)).SiteKit?.Statviewtype || [];
    const mine = rows.find((x) => String(x.team_id) === String(teamId));
    if (mine && Number(mine.games_played) >= 6) return rows;
  }
  return [];
}
async function hockeytech(league, key, teamId, opts, leagueName) {
  const base = HT(league, key);
  const seasons = await hockeytechSeasons(base);
  const reg = seasons.find(htRegular);
  if (!reg) throw new Error('no regular season listed');
  const runs = [reg, ...seasons.filter((x) => (/playoffs/i.test(x.name) && x.id > reg.id) || (/pre-?season/i.test(x.name) && (x.id > reg.id || x.name.slice(0, 4) === reg.name.slice(0, 4))))];
  const out = [];
  for (const r of runs) {
    const d = await getJson(`${base}&view=schedule&season_id=${r.id}&team_id=${teamId}`);
    out.push(...normalizePwhl(d.SiteKit?.Schedule, teamId, /playoffs/i.test(r.name), /pre-?season/i.test(r.name), opts));
  }
  const crest = new Map();
  for (const g of out) {
    const u = g.opp?.logo;
    if (!u || !/\.png$/.test(u)) continue;
    if (!crest.has(u)) crest.set(u, fetch(u, { method: 'HEAD' }).then((r) => r.ok ? u : fetch(u.replace(/\.png$/, '.jpg'), { method: 'HEAD' }).then((j) => j.ok ? u.replace(/\.png$/, '.jpg') : u)).catch(() => u));
    g.opp.logo = await crest.get(u);
  }
  let rows = [];
  try { rows = await hockeytechStandings(base, seasons, teamId); } catch (e) { console.error(`schedules: ${league} standings skipped — ${e.message}`); }
  return pwhlOdds(out, rows, teamId, leagueName).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
}
const pwhl = (teamId) => hockeytech('pwhl', '446521baf8c38984', teamId, PWHL_OPTS, 'PWHL');
const WHL_OPTS = (league) => ({ logo: (oid) => `https://assets.leaguestat.com/${league}/logos/${oid}.png` });

const GS = 'https://gateway.gamesheet.io/stats';
async function gsJson(path, key) {
  const r = await fetch(`${GS}/${path}`, { headers: { 'X-Gamesheet-Partner-ApiKey': key, accept: 'application/json' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const d = await r.json();
  if (d.status !== 'success') throw new Error(d.errors?.[0]?.message || d.status || 'not a success');
  return d.data;
}
export function normalizeGamesheet(rows, teamId, playoff, pre) {
  return (rows || []).filter((g) => String(g.home?.id) === String(teamId) || String(g.visitor?.id) === String(teamId)).map((g) => {
    const home = String(g.home.id) === String(teamId);
    const us = home ? g.home : g.visitor, them = home ? g.visitor : g.home;
    const tbd = !g.timeStampZulu || /tbd|tba/i.test(g.time || '');
    const final = g.status === 'final' && Number.isFinite(Number(us.goals)) && Number.isFinite(Number(them.goals));
    const periods = Object.keys(us.goalsByPeriod || {});
    const ot = periods.includes('so') ? 'SO' : periods.some((k) => /^ot/.test(k)) ? 'OT' : null;
    return withResult({
      date: tbd ? seattleDate(new Date(g.date + ' 12:00 UTC').toISOString()) : seattleDate(g.timeStampZulu), time: tbd ? null : seattleTime(g.timeStampZulu), tbd, home,
      ...(playoff ? { playoff: true } : pre ? { pre: true } : {}),
      opp: { name: them.title, short: String(them.title || '').split(' ').slice(-1)[0], abbrev: them.abbr, logo: them.logo, id: String(them.id) },
      venue: String(g.location || '').trim(),
    }, final ? { us: Number(us.goals), them: Number(them.goals), won: Number(us.goals) > Number(them.goals), ...(ot ? { ot } : {}) } : null);
  });
}
async function gamesheetSeasons(league, key) {
  return (await gsJson(`seasons?filter[leagues]=${league}`, key)).map((x) => ({ id: Number(x.id), name: x.title, active: !!x.is_active, start: x.start })).sort((a, b) => b.id - a.id);
}
const gsRegular = (x) => !/exhibition|pre-?season|cup|playoff|prospect|showcase|all-?star/i.test(x.name);
async function gamesheetStandings(league, key, seasonId, division) {
  const d = await gsJson(`standings?filter[seasons]=${seasonId}${division ? `&filter[divisions]=${division}` : ''}`, key);
  return d.flatMap((x) => x.standings || []);
}
async function gamesheet(league, key, teamId, division, leagueName) {
  const seasons = await gamesheetSeasons(league, key);
  const reg = seasons.find((x) => x.active && gsRegular(x)) || seasons.find(gsRegular);
  if (!reg) throw new Error('no regular season listed');
  const runs = [reg, ...seasons.filter((x) => x.id > reg.id && (/cup|playoff/i.test(x.name) || /exhibition|pre-?season/i.test(x.name)))];
  const out = [];
  for (const r of runs) out.push(...normalizeGamesheet(await gsJson(`unifiedschedule?filter[seasons]=${r.id}&filter[teams]=${teamId}`, key), teamId, /cup|playoff/i.test(r.name), /exhibition|pre-?season/i.test(r.name)));
  let rows = [];
  try { rows = (await gamesheetStandings(league, key, reg.id, division)).map((s) => ({ team_id: s.team?.id, games_played: s.stats?.GP, points: s.stats?.PTS })); }
  catch (e) { console.error(`schedules: gamesheet ${league} standings skipped — ${e.message}`); }
  const games = pwhlOdds(out, rows, teamId, leagueName, (g) => g.opp?.id).map((g) => { const { id, ...opp } = g.opp; return { ...g, opp }; });
  return games.sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
}
export function gamesheetForm(s) {
  const st = s.stats || {}, n = Number(s.rank);
  const where = s.division?.title ? `the ${String(s.division.title).replace(/^the /i, '')}` : 'the league';
  return { record: st.GTYPEREC || [st.W, st.L, st.OTL, st.SOL].join('-'), standing: n ? `${ordinal(n)} in ${where}` : undefined, ...(st.HREC ? { home: st.HREC } : {}),
    club: { ...(s.team?.title ? { name: s.team.title } : {}), ...(s.team?.abbreviation ? { abbr: s.team.abbreviation } : {}) } };
}
async function gamesheetFormFetch(league, key, teamId, division, slug, label) {
  const seasons = await gamesheetSeasons(league, key);
  const reg = seasons.find((x) => x.active && gsRegular(x)) || seasons.find(gsRegular);
  if (!reg) throw new Error('no regular season listed');
  const s = (await gamesheetStandings(league, key, reg.id, division)).find((x) => String(x.team?.id) === String(teamId));
  if (!s) throw new Error('team not in standings');
  const news = await clubNews(slug, label, Promise.resolve([]));
  return { ...gamesheetForm(s), ...(news.length ? { news } : {}) };
}

async function espnHomeCity(sport, league, teamId) {
  const d = await getJson(`https://site.api.espn.com/apis/site/v2/sports/${sport}/${league}/teams/${teamId}/schedule`, true);
  const n = {};
  for (const e of d.events || []) {
    const c = e.competitions?.[0], us = c?.competitors?.find((x) => String(x.team?.id) === String(teamId)), a = c?.venue?.address;
    if (!us || us.homeAway !== 'home' || !a?.city) continue;
    const k = [a.city, a.state].filter(Boolean).join(', ').replace(/, Washington$/, ', WA');
    n[k] = (n[k] || 0) + 1;
  }
  return Object.keys(n).sort((a, b) => n[b] - n[a])[0] || null;
}
async function espnForm(sport, league, teamId, name, slug) {
  const [t, news, prev, city, splits, leaders, moves] = await Promise.all([
    getJson(`https://site.api.espn.com/apis/site/v2/sports/${sport}/${league}/teams/${teamId}`, true).then((d) => d.team || {}),
    clubNews(slug, name, espnNews(sport, league, teamId, name).catch((e) => { console.error(`news: ${league}/${teamId} skipped — ${e.message}`); return []; })),
    espnPrev(sport, league, teamId).catch((e) => { console.error(`prev: ${league}/${teamId} skipped — ${e.message}`); return null; }),
    espnHomeCity(sport, league, teamId).catch((e) => { console.error(`city: ${league}/${teamId} skipped — ${e.message}`); return null; }),
    espnSplits(sport, league, teamId).catch((e) => { console.error(`splits: ${league}/${teamId} skipped — ${e.message}`); return {}; }),
    espnLeaders(sport, league, teamId).catch((e) => { console.error(`leaders: ${league}/${teamId} skipped — ${e.message}`); return []; }),
    espnMoves(sport, league, teamId).catch((e) => { console.error(`moves: ${league}/${teamId} skipped — ${e.message}`); return []; }),
  ]);
  const items = t.record?.items || [];
  const total = items.find((i) => i.type === 'total') || items[0];
  const home = items.find((i) => i.type === 'home');
  const club = { ...(t.displayName ? { name: t.displayName } : {}), ...(t.abbreviation ? { abbr: t.abbreviation } : {}), ...(city ? { city } : {}) };
  return { record: total?.summary, standing: t.standingSummary, ...(home?.summary ? { home: home.summary } : {}), ...splits, ...(leaders.length ? { leaders } : {}), ...(moves.length ? { moves } : {}), ...(news.length ? { news } : {}), ...(prev ? { prev } : {}), ...(Object.keys(club).length ? { club } : {}) };
}
export function seasonStartYear(sport, date = new Date()) {
  const y = date.getFullYear();
  return /^(hockey|football)$/.test(sport) && date.getMonth() < 6 ? y - 1 : y;
}
export function espnSeason(sport, date = new Date()) {
  return seasonStartYear(sport, date) + (sport === 'hockey' ? 1 : 0);
}
export function pickSplits(items) {
  const out = {};
  for (const i of items || []) {
    if (!i?.summary) continue;
    if (/^vsdiv$/i.test(i.type || '') || /^vs\.? div/i.test(i.name || '')) out.vsDiv = i.summary;
    else if (/^vsconf$/i.test(i.type || '') || /^vs\.? conf/i.test(i.name || '')) out.vsConf = i.summary;
  }
  return out;
}
async function espnSplits(sport, league, teamId) {
  const d = await getJson(`https://sports.core.api.espn.com/v2/sports/${sport}/leagues/${league}/seasons/${espnSeason(sport)}/types/2/teams/${teamId}/record`, true);
  return pickSplits(d.items);
}
export const LEADER_CATS = {
  baseball: [['homeRuns', 'Home runs'], ['RBIs', 'RBI'], ['avg', 'Average'], ['wins', 'Wins'], ['ERA', 'ERA'], ['strikeouts', 'Strikeouts']],
  hockey: [['goals', 'Goals'], ['assists', 'Assists'], ['points', 'Points'], ['savePct', 'Save pct'], ['wins', 'Wins']],
  football: [['passingYards', 'Passing yds'], ['rushingYards', 'Rushing yds'], ['receivingYards', 'Receiving yds'], ['sacks', 'Sacks'], ['interceptions', 'Picks'], ['totalTackles', 'Tackles']],
  basketball: [['pointsPerGame', 'Points'], ['reboundsPerGame', 'Rebounds'], ['assistsPerGame', 'Assists'], ['stealsPerGame', 'Steals'], ['blocksPerGame', 'Blocks']],
  soccer: [['goals', 'Goals'], ['assists', 'Assists'], ['saves', 'Saves']],
};
export function pickLeaders(sport, categories) {
  const out = [];
  for (const [key, stat] of LEADER_CATS[sport] || []) {
    const c = (categories || []).find((x) => x.name === key), l = c?.leaders?.[0], ref = l?.athlete?.$ref;
    if (!ref || l.displayValue == null || /^[-0.,]*$/.test(String(l.displayValue))) continue;
    out.push({ stat, value: String(l.displayValue), ref });
  }
  return out;
}
async function espnLeaders(sport, league, teamId) {
  const d = await getJson(`https://sports.core.api.espn.com/v2/sports/${sport}/leagues/${league}/seasons/${espnSeason(sport)}/types/2/teams/${teamId}/leaders`, true);
  const picked = pickLeaders(sport, d.categories), refs = [...new Set(picked.map((x) => x.ref))], who = {};
  const players = await Promise.all(refs.map((r) => getJson(r.replace(/^http:/, 'https:'), true).catch(() => null)));
  refs.forEach((r, i) => { who[r] = players[i]; });
  return picked.map(({ stat, value, ref }) => {
    const a = who[ref];
    return a?.displayName ? { stat, value, name: a.displayName, ...(a.position?.abbreviation ? { pos: a.position.abbreviation } : {}) } : null;
  }).filter(Boolean);
}
export const DIVISION = Object.fromEntries(CITY.teams.filter((t) => t.division).map((t) => [t.slug, t.division]));
export function divisionRecord(games, opps) {
  let w = 0, l = 0, d = 0;
  for (const g of games || []) {
    if (!g.res || g.pre || g.playoff || !opps.includes(g.opp?.abbrev)) continue;
    if (g.res.won) w++; else if (g.res.us === g.res.them) d++; else l++;
  }
  return w + l + d ? [w, l].concat(d ? [d] : []).join('-') : null;
}
async function espnPrev(sport, league, teamId) {
  const start = espnSeason(sport) - 1;
  const season = sport === 'hockey' ? `${start - 1}–${String(start).slice(2)}` : String(start);
  const d = await getJson(`https://sports.core.api.espn.com/v2/sports/${sport}/leagues/${league}/seasons/${start}/types/2/teams/${teamId}/record`, true);
  const total = (d.items || []).find((i) => i.type === 'total') || (d.items || [])[0];
  if (total?.summary) {
    const seed = (total.stats || []).find((x) => x.name === 'playoffSeed')?.value;
    return { season, record: total.summary, ...(seed ? { seed: Number(seed) } : {}) };
  }
  if (sport !== 'soccer') throw new Error('no record');
  const st = await getJson(`https://site.api.espn.com/apis/v2/sports/${sport}/${league}/standings?season=${start}`, true);
  const groups = st.children?.length ? st.children.flatMap((c) => c.standings?.entries || []) : (st.standings?.entries || []);
  const e = groups.find((x) => String(x.team?.id) === String(teamId));
  if (!e) throw new Error('not in standings');
  const stat = (n) => (e.stats || []).find((x) => x.name === n)?.value;
  const rank = stat('rank');
  return { season, record: [stat('wins'), stat('losses'), stat('ties')].map((v) => (v == null ? 0 : v)).join('-'), ...(rank ? { rank: Number(rank) } : {}) };
}
const ROUTINE = /\b(injured list|\bIL\b|recalled|optioned|outrighted|waivers|designated .* for assignment|activated|reinstated|hardship|two-way|minor[- ]league|player development|practice squad|reserve\/|exempt list|assigned|loaned|transferred|sent .* to|selected the contract|purchased the contract)\b/i;
const BIG = /\b(fired|dismissed|hired|named|appointed|promoted|trad(ed|es)|acquired|extension|extended|retire[ds]?|free agent|signed .* to a (one|two|three|four|five|six|seven|\d)-year|released (manager|head coach))\b/i;
const STAFF = /\b(manager|head coach|coach|general manager|president|coordinator|director)\b/i;
export function bigMove(text) {
  const t = String(text || '');
  if (!BIG.test(t)) return false;
  if (/\b(fired|dismissed|hired|named|appointed|promoted)\b/i.test(t) && !STAFF.test(t)) return false;
  return !ROUTINE.test(t) || /\b(fired|hired|trad(ed|es)|extension|retire)/i.test(t);
}
export function shortMove(text) {
  let t = String(text || '').trim().split(/(?<=[a-z\)])\.\s+(?=[A-Z])/)[0].replace(/\.+$/, '');
  const coaches = (t.match(/\bcoach\b/gi) || []).length;
  if (coaches >= 2 && /^(Fired|Hired|Named|Promoted)\b/i.test(t)) t = t.replace(/^(\w+)\b.*/s, `$1 ${coaches} coaches`);
  t = t.replace(/\b(RHP|LHP|SS|1B|2B|3B|OF|RF|LF|CF|DH|C|INF|UTL|G|F|QB|RB|WR|TE|OL|DL|LB|CB|S|K|P|D|LW|RW|RW\/C|C\/RW)\s+(?=[A-Z])/g, '');
  return t.length > 60 ? t.slice(0, 57).replace(/[\s,;:]+\S*$/, '') + '…' : t;
}
export function pickMoves(transactions, teamId, n = 3) {
  return (transactions || []).filter((t) => t && t.description && String(t.team?.id) === String(teamId) && bigMove(t.description))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
    .slice(0, n).map((t) => {
      const club = (t.team?.links || []).find((l) => (l.rel || []).includes('clubhouse') && (l.rel || []).includes('desktop'))?.href || '';
      const url = club.replace('/team/_/', '/team/transactions/_/');
      return { date: easternDate(t.date), text: shortMove(t.description), ...(url ? { url } : {}) };
    });
}
async function espnMoves(sport, league, teamId) {
  const d = await getJson(`https://site.api.espn.com/apis/site/v2/sports/${sport}/${league}/transactions?limit=300`, true);
  return pickMoves(d.transactions, teamId, 3);
}
export function pickNews(articles, name, n = 8) {
  const re = new RegExp(String(name || '').split(/\s+/).pop() || '.', 'i');
  return (articles || [])
    .filter((a) => a && a.headline && a.links?.web?.href && !/^(Media|Video)$/i.test(a.type || ''))
    .sort((a, b) => (re.test(b.headline + ' ' + (b.description || '')) - re.test(a.headline + ' ' + (a.description || ''))) || String(b.published || '').localeCompare(String(a.published || '')))
    .slice(0, n)
    .map((a) => ({ date: a.published ? seattleDate(a.published) : '', headline: a.headline, text: a.description || '', url: a.links.web.href, source: 'ESPN', at: a.published || '' }));
}
async function espnNews(sport, league, teamId, name) {
  const d = await getJson(`https://site.api.espn.com/apis/site/v2/sports/${sport}/${league}/news?team=${teamId}&limit=12`, true);
  return pickNews(d.articles, name);
}
const unent = (x) => String(x || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ')
  .replace(/&#(x[0-9a-f]+|\d+);/gi, (m, c) => String.fromCodePoint(c[0] === 'x' || c[0] === 'X' ? parseInt(c.slice(1), 16) : Number(c)))
  .replace(/&(amp|lt|gt|quot|apos|nbsp|hellip|rsquo|lsquo|rdquo|ldquo|ndash|mdash);/g, (m, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—' })[e])
  .replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
export function parseFeed(xml, source, n = 8) {
  const out = [];
  for (const m of String(xml).matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/g)) {
    const it = m[2], tag = (t) => (it.match(new RegExp(`<${t}(?:\\s[^>]*)?>([\\s\\S]*?)</${t}>`)) || [])[1];
    const headline = unent(tag('title'));
    const url = unent(tag('link')) || (it.match(/<link[^>]*\shref="([^"]+)"/) || [])[1];
    if (!headline || !url) continue;
    const when = new Date(unent(tag('pubDate') || tag('published') || tag('updated') || tag('dc:date')));
    const text = unent(tag('description') || tag('summary') || tag('content:encoded') || tag('content'));
    out.push({ date: isNaN(when) ? '' : seattleDate(when.toISOString()), headline, text: text.length > 240 ? text.slice(0, 237).replace(/\s+\S*$/, '') + '…' : text, url: url.replace(/[?&]utm_[^&#]*/g, '').replace(/\?$/, ''), source, at: isNaN(when) ? '' : when.toISOString() });
  }
  return out.slice(0, n);
}
async function feedNews(url, source) {
  const r = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return parseFeed(await r.text(), source);
}
const ST = (path) => [`https://www.seattletimes.com/sports/${path}/feed/`, 'Seattle Times'];
const FEEDS = Object.fromEntries(CITY.teams.filter((t) => t.news).map((t) => [t.slug, t.news]));
const FILLER = /^(photos?|video|watch|podcast|listen|gallery)\b|\btracker\b|power rankings|\bchart\b|\bpodcast\b|\bmailbag\b|\bopen thread\b|\bgame thread\b|\bcooler guild\b/i;
export function mergeNews(lists, name, n = 8) {
  const club = new RegExp(String(name || '').split(/\s+/).pop() || '.', 'i');
  const seen = new Set(), all = [];
  for (const a of lists.flat()) {
    const k = a.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
    if (seen.has(k) || FILLER.test(a.headline) || !club.test(a.headline + ' ' + (a.text || ''))) continue;
    seen.add(k); all.push(a);
  }
  return all.sort((a, b) => (b.at || b.date).localeCompare(a.at || a.date) || b.date.localeCompare(a.date)).slice(0, n).map(({ at, ...a }) => a);
}
async function clubNews(slug, name, espn) {
  const lists = await Promise.all([espn, ...(FEEDS[slug] || []).map(([url, source]) => feedNews(url, source).catch((e) => { console.error(`news: ${source} (${slug}) skipped — ${e.message}`); return []; }))]);
  return mergeNews(lists, name);
}
const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');
export function hockeytechForm(r, league) {
  const whl = league !== 'pwhl';
  const n = Number(r.rank || r.overall_rank);
  const where = whl ? (r.conference_name || 'the league').replace(/^(?!the )/i, 'the ') : 'the PWHL';
  const club = { ...(r.name ? { name: String(r.name).replace(/^[a-z]+ - /i, '') } : {}), ...(r.team_code ? { abbr: r.team_code } : {}) };
  const record = whl ? [r.wins, r.losses, r.ot_losses, r.shootout_losses].join('-') : [r.regulation_wins, r.non_reg_wins, r.non_reg_losses, r.losses].join('-');
  return { record, standing: n ? `${ordinal(n)} in ${where}` : undefined, ...(whl && r.home_record ? { home: String(r.home_record).replace(/\s+/g, '') } : {}), club };
}
async function hockeytechFormFetch(league, key, teamId, slug, label) {
  const base = HT(league, key);
  const seasons = await hockeytechSeasons(base);
  const reg = seasons.find(htRegular);
  if (!reg) throw new Error('no regular season listed');
  const rows = (await getJson(`${base}&view=statviewtype&type=standings&stat=conference&season_id=${reg.id}`)).SiteKit?.Statviewtype || [];
  const r = rows.find((x) => String(x.team_id) === String(teamId));
  if (!r) throw new Error('team not in standings');
  const news = await clubNews(slug, label, Promise.resolve([]));
  return { ...hockeytechForm(r, league), ...(news.length ? { news } : {}) };
}
const pwhlForm = (teamId, slug, label) => hockeytechFormFetch('pwhl', '446521baf8c38984', teamId, slug, label);

export function normalizeDigitalshift(events, homeVenue, now = Date.now()) {
  return (events || []).filter((g) => g.$type === 'game' && g.started_at_tz).map((g) => {
    const when = new Date(g.started_at_tz);
    const home = g.day_class === 'game-home';
    const oname = String(g.opp_team_name || '').trim();
    const m = String(g.status || '').match(/^([WLT])\s+(\d+)\s*-\s*(\d+)/);
    const res = m ? { us: Number(m[1] === 'L' ? m[3] : m[2]), them: Number(m[1] === 'L' ? m[2] : m[3]), won: m[1] === 'W' } : null;
    const short = oname.split(/\s+/).slice(1).join(' ') || oname;
    return withResult({
      date: seattleDate(when), time: seattleTime(when), tbd: false, home,
      ...(g.playoff || /playoff|championship|semi-?final/i.test(g.name || '') ? { playoff: true } : {}),
      opp: { name: oname, short, abbrev: short.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase(),
        ...(g.opp_team_logo_url?.medium || g.opp_team_logo_url?.full ? { logo: g.opp_team_logo_url.medium || g.opp_team_logo_url.full } : {}) },
      ...(home && homeVenue ? { venue: homeVenue } : {}),
    }, res);
  }).filter((g) => Math.abs(new Date(g.date) - now) < 300 * 86400e3).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
}
async function digitalshiftEvents(service, teamId) {
  const login = await fetch('https://web.api.digitalshift.ca/login', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': UA }, body: JSON.stringify({ client_service_id: service }) });
  if (!login.ok) throw new Error(`login HTTP ${login.status}`);
  const hash = (await login.json()).ticket?.hash;
  if (!hash) throw new Error('no ticket');
  const r = await fetch(`https://web.api.digitalshift.ca/events?team_id=${teamId}`, { headers: { authorization: `ticket="${hash}"`, accept: 'application/json', 'user-agent': UA } });
  if (!r.ok) throw new Error(`events HTTP ${r.status}`);
  return (await r.json()).events || [];
}
async function digitalshift(service, teamId, homeVenue) {
  const games = normalizeDigitalshift(await digitalshiftEvents(service, teamId), homeVenue);
  if (!games.length) throw new Error('no games listed');
  return games;
}
async function digitalshiftForm(service, teamId, slug, label) {
  const games = normalizeDigitalshift(await digitalshiftEvents(service, teamId)).filter((g) => g.res && !g.playoff);
  const w = games.filter((g) => g.res.won).length, l = games.length - w;
  const news = await clubNews(slug, label, Promise.resolve([]));
  return { ...(games.length ? { record: `${w}-${l}` } : {}), ...(news.length ? { news } : {}) };
}
const WIKI = Object.fromEntries(CITY.teams.filter((t) => t.wiki).map((t) => [t.slug, t.wiki.title]));
const WIKI_START_YEAR = Object.fromEntries(CITY.teams.filter((t) => t.wiki && t.wiki.startYear).map((t) => [t.slug, true]));
const WIKI_CLUB = Object.fromEntries(CITY.teams.filter((t) => t.wiki && t.wiki.club).map((t) => [t.slug, t.wiki.title]));
const WIKI_TEAM_PAGE = Object.fromEntries(CITY.teams.filter((t) => t.wiki && t.wiki.teamPage).map((t) => [t.slug, true]));
export function wikiTitle(slug, games) {
  if (WIKI_CLUB[slug]) return WIKI_CLUB[slug];
  if (WIKI_TEAM_PAGE[slug]) return games?.length ? `${games[0].date.slice(0, 4)} ${WIKI[slug]} team` : null;
  if (!WIKI[slug] || !games?.length) return null;
  const y1 = games[0].date.slice(0, 4), y2 = games[games.length - 1].date.slice(0, 4);
  return `${y1 === y2 || WIKI_START_YEAR[slug] ? y1 : `${y1}–${y2.slice(2)}`} ${WIKI[slug]} season`;
}
async function wikiSummary(title) {
  const r = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`,
    { headers: { 'user-agent': UA, accept: 'application/json' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const d = await r.json();
  if (d.type !== 'standard' || !d.extract) throw new Error(d.type || 'no extract');
  return { title, text: d.extract, url: d.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}` };
}

const NEWS_MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
export function parseSeawolvesNews(html, n = 8) {
  const out = [];
  const clean = (x) => x.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#x27;|&#39;|’/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
  for (const m of String(html).replace(/<!--[\s\S]*?-->/g, '').matchAll(/<a\b[^>]*\shref="(\/news\/[^"#?]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const inner = m[2];
    const headline = (inner.match(/<h2[^>]*>([\s\S]*?)<\/h2>/) || [])[1];
    if (!headline || out.some((o) => o.url.endsWith(m[1]))) continue;
    const time = inner.match(/<time[^>]*dateTime="(\d{4}-\d{2}-\d{2})[^"]*"[^>]*>([^<]*)<\/time>/i);
    const shown = time && time[2].trim().match(/^([A-Za-z]{3})[a-z]* (\d{1,2}), (\d{4})$/);
    const date = shown && NEWS_MONTHS[shown[1].toLowerCase()] != null
      ? `${shown[3]}-${String(NEWS_MONTHS[shown[1].toLowerCase()] + 1).padStart(2, '0')}-${String(shown[2]).padStart(2, '0')}`
      : (time && time[1]) || '';
    const text = (inner.match(/<\/h2>\s*<p[^>]*>([\s\S]*?)<\/p>/) || [])[1] || '';
    out.push({ date, headline: clean(headline), text: clean(text), url: 'https://seawolves.rugby' + m[1], source: 'Seawolves' });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date)).slice(0, n);
}
export function seawolvesClubName(html) {
  const h = String(html);
  const site = (h.match(/<meta[^>]*property="og:site_name"[^>]*content="([^"]+)"/i) || h.match(/<meta[^>]*content="([^"]+)"[^>]*property="og:site_name"/i) || [])[1];
  if (site) return site.replace(/&amp;/g, '&').replace(/\s+Rugby(\s+Club)?\s*$/i, '').trim();
  const title = (h.match(/<title>([^<]*)<\/title>/i) || [])[1] || '';
  const old = title.match(/^\s*([^|]+?)\s+Rugby Club\b/i);
  return old ? old[1].trim() : '';
}
async function seawolvesForm() {
  const r = await fetch('https://seawolves.rugby/news', { headers: { 'user-agent': UA, accept: 'text/html' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const html = await r.text(), news = parseSeawolvesNews(html), name = seawolvesClubName(html);
  return { ...(news.length ? { news } : {}), ...(name ? { club: { name } } : {}) };
}

const FORM_KINDS = {
  espn: (t) => espnForm(t.espn.sport, t.espn.league, Number(t.espn.id), t.label, t.slug),
  pwhl: (t) => pwhlForm(t.form.id, t.slug, t.label),
  hockeytech: (t) => hockeytechFormFetch(t.form.league, t.form.key, t.form.id, t.slug, t.label),
  gamesheet: (t) => gamesheetFormFetch(t.form.league, t.form.key, t.form.id, t.form.division, t.slug, t.label),
  milb: (t) => milbForm(t.form.league, t.form.id, t.form.leagueName, t.slug, t.label),
  digitalshift: (t) => digitalshiftForm(t.form.service, t.form.id, t.slug, t.label),
  seawolves: () => seawolvesForm(),
  lnbp: (t) => lnbpForm(t.form.id),
};
export const FORM = CITY.teams.filter((t) => t.form && FORM_KINDS[t.form.kind]).map((t) => ({ slug: t.slug, fetch: () => FORM_KINDS[t.form.kind](t) }));

const SEAWOLVES_URL = 'https://seawolves.rugby/schedule';
const SEAWOLVES_HOME = 'Starfire Stadium';
const SEAWOLVES_CITY = 'Tukwila, WA';
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const MLR_CLUBS = [
  { match: /legion/i, name: 'California Legion', short: 'Legion', abbrev: 'CAL', site: 'https://legion.rugby/', logo: 'marks/mlr/legion.png' },
  { match: /hounds/i, name: 'Chicago Hounds', short: 'Hounds', abbrev: 'CHI', site: 'https://chicagohounds.com/', logo: 'marks/mlr/hounds.png' },
  { match: /free jacks|freejacks/i, name: 'New England Free Jacks', short: 'Free Jacks', abbrev: 'NE', site: 'https://freejacks.com/', logo: 'marks/mlr/freejacks.png' },
  { match: /old glory/i, name: 'Old Glory DC', short: 'Old Glory', abbrev: 'DC', site: 'https://oldglorydc.com/', logo: 'marks/mlr/oldglory.png' },
  { match: /anthem/i, name: 'Anthem Rugby Carolina', short: 'Anthem', abbrev: 'ANT', site: 'https://anthemrc.com/', logo: 'marks/mlr/anthem.png' },
];
export function mlrOpp(name, logo) {
  const c = MLR_CLUBS.find((x) => x.match.test(name || ''));
  if (c) return { name: c.name, short: c.short, abbrev: c.abbrev, logo: c.logo || logo, site: c.site };
  const opp = String(name || '').replace(/\s+Rugby$/i, '');
  return { name: opp, short: opp.replace(/^(New England|Old Glory|Anthem Rugby|Anthem|Chicago|California|CA|Hartford)\s+/, '') || opp, abbrev: opp.replace(/[^A-Za-z ]/g, '').split(/\s+/).map((w) => w[0]).join('').slice(0, 3).toUpperCase(), ...(logo ? { logo } : {}) };
}
const swText = (x) => x.replace(/&amp;/g, '&').replace(/&#x27;|&#39;|’/g, "'").replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const swSrc = (src) => {
  const u = swText(src), m = u.match(/^\/_next\/image\?url=([^&]+)/);
  return m ? decodeURIComponent(m[1]) : u.startsWith('/') ? 'https://seawolves.rugby' + u : u;
};
export function parseSeawolves(html, flags = {}) {
  const h = String(html).replace(/<!--[\s\S]*?-->/g, '').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<svg[\s\S]*?<\/svg>/g, '');
  const heads = [...h.matchAll(/<h3[^>]*>\s*([A-Z][a-z]+) (\d{4})\s*<\/h3>/g)].map((m) => [m.index, Number(m[2])]);
  const yearAt = (p) => { let y = new Date().getFullYear(); for (const [i, yr] of heads) { if (i < p) y = yr; else break; } return y; };
  const byDate = new Map();
  for (const m of h.matchAll(/<li class="grid overflow-hidden[\s\S]*?<\/li>/g)) {
    const toks = [...m[0].matchAll(/<img[^>]*\ssrc="([^"]+)"[^>]*>|>([^<]+)</g)]
      .map((t) => (t[1] ? { img: swSrc(t[1]) } : { text: swText(t[2]) })).filter((t) => t.img || t.text);
    const texts = toks.filter((t) => t.text).map((t) => t.text);
    const side = texts.find((x) => x === 'Home' || x === 'Away');
    const day = texts.map((x) => x.match(/^([A-Z][a-z]{2}) (\d{1,2})$/)).find((x) => x && MONTHS[x[1].toLowerCase()] != null);
    const ti = texts.findIndex((x) => /^\d{1,2}:\d{2} [AP]M\b/.test(x));
    const teams = [];
    toks.forEach((t, k) => { if (t.img && toks[k + 1]?.text && teams.length < 2) teams.push({ logo: t.img, name: toks[k + 1].text }); });
    if (!side || !day || teams.length < 2 || !teams.some((t) => /seawolves/i.test(t.name))) continue;
    const date = `${yearAt(m.index)}-${String(MONTHS[day[1].toLowerCase()] + 1).padStart(2, '0')}-${String(day[2]).padStart(2, '0')}`;
    let time = null;
    if (ti >= 0) { const c = texts[ti].match(/^(\d{1,2}):(\d{2}) ([AP])M/); let hr = Number(c[1]) % 12; if (c[3] === 'P') hr += 12; time = `${String(hr).padStart(2, '0')}:${c[2]}:00`; }
    const ground = ti >= 0 ? texts[ti + 1] || '' : '';
    const home = side === 'Home', opp = teams.find((t) => !/seawolves/i.test(t.name));
    const round = Number((texts.find((x) => /^Round \d+$/.test(x)) || '').replace('Round ', '')) || null;
    const score = texts.map((x) => x.match(/^(\d+) [–-] (\d+)$/)).find(Boolean);
    const g = byDate.get(date) || {};
    const isMatch = round != null || score;
    byDate.set(date, {
      time: g.time || time, home, round: g.round ?? round, oppName: isMatch || !g.oppName ? opp.name : g.oppName, logo: g.logo || opp.logo,
      ground: isMatch || !g.ground ? ground : g.ground, score: score ? [Number(score[1]), Number(score[2])] : g.score,
    });
  }
  const pre = flags.pre || new Set(), playoff = flags.playoff || new Set();
  return [...byDate].map(([date, x]) => {
    const venue = x.home && /starfire/i.test(x.ground) ? SEAWOLVES_HOME : x.ground || (x.home ? SEAWOLVES_HOME : x.oppName);
    const res = x.score && { us: x.home ? x.score[0] : x.score[1], them: x.home ? x.score[1] : x.score[0] };
    return {
      date, time: x.time, tbd: !x.time, home: x.home, ...(pre.has(date) || x.round === 0 ? { pre: true } : playoff.has(date) ? { playoff: true } : {}),
      opp: mlrOpp(x.oppName, x.logo), venue, ...(venue === SEAWOLVES_HOME ? { city: SEAWOLVES_CITY } : {}),
      ...(res ? { res: { ...res, won: res.us > res.them } } : {}),
    };
  }).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
}
async function seawolves() {
  const get = async (q) => {
    const r = await fetch(SEAWOLVES_URL + q, { headers: { 'user-agent': UA, accept: 'text/html' } });
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${q || '/schedule'}`);
    return r.text();
  };
  const [lists, ...filters] = await Promise.all([
    Promise.all([get(''), get('?when=past')]),
    ...['pre-season', 'playoffs'].map((t) => Promise.allSettled([get(`?type=${t}`), get(`?when=past&type=${t}`)])),
  ]);
  const dates = (settled) => new Set(settled.filter((r) => r.status === 'fulfilled').flatMap((r) => parseSeawolves(r.value).map((g) => g.date)));
  const games = parseSeawolves(lists.join('\n'), { pre: dates(filters[0]), playoff: dates(filters[1]) });
  if (!games.length) throw new Error('no matches parsed');
  return games;
}

const SEASON_KINDS = {
  mlb: (t) => mlb(t.season.id, t.season.sportId || 1),
  nhl: (t) => nhl(t.season.abbrev),
  espn: (t) => espn(t.espn.sport, t.espn.league, Number(t.espn.id)),
  pwhl: (t) => pwhl(t.season.id),
  hockeytech: (t) => hockeytech(t.season.league, t.season.key, t.season.id, WHL_OPTS(t.season.league), t.season.leagueName || t.season.league.toUpperCase()),
  gamesheet: (t) => gamesheet(t.season.league, t.season.key, t.season.id, t.season.division, t.season.leagueName || 'the league'),
  digitalshift: (t) => digitalshift(t.season.service, t.season.id, t.venue),
  seawolves: () => seawolves(),
  lnbp: (t) => lnbpSeason(t.season.id),
};
export const SOURCES = CITY.teams.filter((t) => t.season && SEASON_KINDS[t.season.kind]).map((t) => ({ slug: t.slug, fetch: () => SEASON_KINDS[t.season.kind](t) }));

export function applyScheduleFlags(events, bySlug) {
  let flagged = 0;
  for (const e of events) {
    const team = TEAMS.find((t) => t.re.test(e.title || ''));
    const sched = team && bySlug[team.slug];
    if (!sched) continue;
    const game = sched.find((g) => g.date === e.date);
    if (!game) continue;
    if (game.tbd && !e.dateTbd) { e.dateTbd = true; flagged++; }
    if (game.watch) e.watch = game.watch;
  }
  return flagged;
}

export async function applySchedules(events) {
  const bySlug = {}, seasons = {}, form = {};
  const [results, forms] = await Promise.all([
    Promise.allSettled(SOURCES.map((s) => s.fetch())),
    Promise.allSettled(FORM.map((s) => s.fetch())),
  ]);
  forms.forEach((r, i) => {
    if (r.status === 'fulfilled' && (r.value.record || r.value.standing || (r.value.news && r.value.news.length))) form[FORM[i].slug] = r.value;
    else console.error(`form: ${FORM[i].slug} skipped — ${r.status === 'rejected' ? (r.reason?.message || r.reason) : 'empty'}`);
  });
  results.forEach((r, i) => {
    const slug = SOURCES[i].slug;
    if (r.status === 'fulfilled') {
      seasons[slug] = r.value;
      bySlug[slug] = r.value.filter((g) => g.home);
      const cities = {}; bySlug[slug].forEach((g) => { if (g.city) cities[g.city] = (cities[g.city] || 0) + 1; });
      const city = Object.keys(cities).sort((a, b) => cities[b] - cities[a])[0];
      if (city) form[slug] = { ...(form[slug] || {}), club: { ...((form[slug] || {}).club || {}), city } };
      const div = DIVISION[slug] && !(form[slug] || {}).vsDiv ? divisionRecord(r.value, DIVISION[slug]) : null;
      if (div) form[slug] = { ...(form[slug] || {}), vsDiv: div };
      const tbd = bySlug[slug].filter((g) => g.tbd).length;
      console.error(`schedules: ${slug} ${r.value.length} games, ${bySlug[slug].length} home, ${tbd} TBD`);
    } else {
      console.error(`schedules: ${slug} skipped — ${r.reason?.message || r.reason}`);
    }
  });
  await cleanMarks(seasons);
  let prev = {};
  try { prev = JSON.parse(readFileSync(new URL('../site/teams.json', import.meta.url), 'utf8')).teams || {}; } catch (e) { }
  try { await addClips(seasons, prev); } catch (e) { console.error(`clips: skipped — ${e.message}`); }
  const slugs = Object.keys(seasons).filter((k) => wikiTitle(k, seasons[k]));
  const wikis = await Promise.allSettled(slugs.map((k) => wikiSummary(wikiTitle(k, seasons[k])).catch((e) => {
    if (WIKI[k] && !WIKI_CLUB[k]) return wikiSummary(WIKI[k]);
    throw e;
  })));
  wikis.forEach((r, i) => {
    if (r.status === 'fulfilled') form[slugs[i]] = { ...(form[slugs[i]] || {}), wiki: r.value };
    else console.error(`wiki: ${slugs[i]} skipped — ${r.reason?.message || r.reason}`);
  });
  const n = applyScheduleFlags(events, bySlug);
  const w = events.filter((e) => e.watch).length;
  console.error(`schedules: flagged ${n} feed event${n === 1 ? '' : 's'} as date TBD, ${w} with broadcasts`);
  return { teams: seasons, form };
}
