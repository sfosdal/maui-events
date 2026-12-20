import { writeFileSync, readFileSync } from 'node:fs';
import { buildIcs } from './ics.mjs';
import * as citySources from './sources.mjs';
import { mergeWithArchive, unionArchives, eventKey, dropClashes, keepQuietVenues, capUpcoming } from './merge.mjs';
import { fixLinks, formerLinks, repointMoved, guardLinks } from './links.mjs';
import { fileURLToPath } from 'node:url';
import { calmTitle, isNotice, dropAddOns } from './titles.mjs';
import { applySchedules } from './schedules.mjs';
import { slugify, BADGE_FEEDS, TEAMS, CITY } from './badges.mjs';
import { feedSources, emptyListGate, feedFailedVenues, feedQuietVenues, feedQuietSites } from './feeds.mjs';
import { tmFetch, tmFailed, keepFailedVenues, pickVenueRows, reportRenamed } from './tm-fetch.mjs';
import { callScope } from './failures.mjs';
import { stampFestivals } from './festivals.mjs';
import { ticketWebId } from './ticketweb.mjs';

const JSON_OUT = new URL('../site/events.json', import.meta.url);
const ICS_OUT = new URL('../site/events.ics', import.meta.url);
export const WINDOW_DAYS = 365;
const ARCHIVE_OUT = new URL('../events-archive.json', import.meta.url);
const LINKS_OUT = new URL('../links-checked.json', import.meta.url);
const SITE_HOST = (() => { try { return new URL(CITY.site).host; } catch { return ''; } })();
const SOLDOUT_URL = 'https://raw.githubusercontent.com/sfosdal/here-core/soldout/soldout.json';
const MAX_EVENTS = 4000;

export const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

if (!process.env.TICKETMASTER_API_KEY) {
  try {
    const m = readFileSync(new URL('../.env', import.meta.url), 'utf8').match(/^TICKETMASTER_API_KEY=(.+)$/m);
    if (m) process.env.TICKETMASTER_API_KEY = m[1].trim();
  } catch { }
}

const isResale = (e) => /^Z7r9j/.test(e.id || '');
export function tmEvent(e, venue, fallbackUrl) {
  const boxOffice = (e.outlets || []).find((o) => o.type === 'venueBoxOffice')?.url;
  const ev = {
    venue,
    title: e.name,
    date: e.dates?.start?.localDate || '',
    time: e.dates?.start?.localTime || '',
    url: isResale(e) ? (boxOffice || fallbackUrl) : (e.url || fallbackUrl),
  };
  if (e.ageRestrictions?.legalAgeEnforced) ev.age21 = true;
  const seg = e.classifications?.[0]?.segment?.name || '';
  const type = /sports/i.test(seg) ? 'sports' : /music/i.test(seg) ? 'concert' : /arts|theat/i.test(seg) ? 'arts' : /film/i.test(seg) ? 'movie' : null;
  if (type) ev.type = type;
  if (e.dates?.start?.dateTBD || e.dates?.start?.dateTBA) ev.dateTbd = true;
  const code = e.dates?.status?.code;
  if (code === 'cancelled' || code === 'postponed') ev.status = code;
  return ev;
}
export function keepPrimary(rows) {
  const primaryDates = new Set(rows.filter((e) => !isResale(e)).map((e) => e.dates?.start?.localDate));
  return rows.filter((e) => !isResale(e) || !primaryDates.has(e.dates?.start?.localDate));
}
export async function tmPages(params, label) {
  const key = process.env.TICKETMASTER_API_KEY;
  if (!key) { console.warn('No TICKETMASTER_API_KEY set — skipping Ticketmaster.'); return []; }
  const all = [];
  for (let page = 0; page < 5; page++) {
    const q = new URLSearchParams({ apikey: key, sort: 'date,asc', size: '200', page: String(page), ...params });
    const res = await tmFetch(`https://app.ticketmaster.com/discovery/v2/events.json?${q}`);
    if (!res.ok) throw tmFailed(label, res);
    const data = await res.json();
    all.push(...(data?._embedded?.events || []));
    if (page + 1 >= (data?.page?.totalPages || 1)) break;
  }
  console.log(`Ticketmaster ${label}: ${all.length} events`);
  return all;
}
export async function ticketmasterVenue({ venueIds, venueMatch, label, fallbackUrl, exclude }) {
  const pages = [];
  for (const venueId of venueIds) pages.push(...await tmPages({ venueId }, label));
  const { rows, renamed } = pickVenueRows(pages, { venueIds, venueMatch, exclude });
  reportRenamed(label, venueMatch, renamed);
  return keepPrimary(rows).map((e) => tmEvent(e, label, fallbackUrl));
}
const tmVenue = ([label, v]) => () => ticketmasterVenue({ venueIds: v.tm.ids || [v.tm.id], venueMatch: v.tm.match, label, fallbackUrl: v.tm.fallbackUrl, exclude: v.tm.exclude });
const firstSessionOnly = (venues) => (fn) => async () => {
  const seen = new Set();
  return (await fn()).filter((e) => {
    if (!venues.has(e.venue)) return true;
    const k = `${e.venue}|${e.title}|${e.date}`;
    return !seen.has(k) && seen.add(k);
  });
};
const splitVenues = (keep) => Object.fromEntries(Object.entries(CITY.venues).filter(([, v]) => keep(v)));

const CANONICAL_VENUES = new Set(Object.keys(CITY.venues));
const ALIASES = Object.entries(CITY.venues).filter(([, v]) => v.alias).map(([label, v]) => [label, v.alias]);
export const aliasHit = (s) => { const hit = ALIASES.find(([, re]) => re.test(s || '')); return hit ? hit[0] : null; };
const aliasVenue = (name) => aliasHit(name) || name;
const venueInTitle = (title) => { const m = /\b(?:at|@)\s+(.+)$/i.exec(title || ''); return m ? aliasHit(m[1]) : null; };
export const normalizeVenue = (e) => {
  const byName = aliasVenue(e.venue);
  const venue = CANONICAL_VENUES.has(byName) ? byName : (venueInTitle(e.title) || byName);
  if (CITY.groundsVenue && !CANONICAL_VENUES.has(venue)) return { ...e, venue: CITY.groundsVenue };
  return venue === e.venue ? e : { ...e, venue };
};

export const unent = (t) => String(t || '').replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#?039;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const dropDateClashes = (rows, all) => { const taken = new Set(all.map((e) => `${e.venue}|${e.date}`)); return rows.filter((e) => !taken.has(`${e.venue}|${e.date}`)); };
const SOLD_OUT_SUFFIX = /\s*[-–—]\s*sold out!?\s*$/i;
const hexDecode = (t) => t.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));

export async function readAll(fns, limit = 8) {
  const out = new Array(fns.length).fill(null), times = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, fns.length) }, async () => {
    while (next < fns.length) {
      const i = next++, t = Date.now();
      out[i] = await callScope(async (sc) => {
        try { return await fns[i](); }
        catch (err) { console.error('Source failed:', err.message); return null; }
        finally {
          let host = ''; try { host = new URL(sc.last).host; } catch {}
          times.push({ s: (Date.now() - t) / 1000, name: fns[i].name || host || `source ${i + 1}` });
        }
      });
    }
  }));
  out.times = times.sort((a, b) => b.s - a.s);
  return out;
}

export async function build(cfg = {}) {
  const isChurch = cfg.church === false ? () => false : citySources.isChurch;
  if (!isChurch) throw new Error('scripts/sources.mjs has no isChurch: pass church: false or add it');
  const FEED_URL = process.env.FEED_URL || cfg.feedUrl;
  const ARCHIVE_URL = process.env.ARCHIVE_URL || cfg.archiveUrl;
  const strays = new Map();
  const knownVenue = (e) => { if (CANONICAL_VENUES.has(e.venue)) return true; strays.set(e.venue, (strays.get(e.venue) || 0) + 1); return false; };
  const keep = cfg.keepRow || (cfg.listedVenuesOnly ? knownVenue : () => true);
  const secondaryRows = cfg.secondaryRows || (cfg.listedVenuesOnly ? dropDateClashes : dropClashes);
  const fixTitle = cfg.fixTitle || (cfg.decodeEntities ? unent : (t) => t);
  const norm = cfg.normalizeVenue ? (e) => cfg.normalizeVenue(e, normalizeVenue) : normalizeVenue;

  const s = {
    tmFirst: Object.entries(CITY.venues).filter(([, v]) => v.tm && !v.tm.secondary).map(tmVenue).map(cfg.sessionVenues ? firstSessionOnly(new Set(cfg.sessionVenues)) : (f) => f),
    tmSecond: Object.entries(CITY.venues).filter(([, v]) => v.tm && v.tm.secondary).map(tmVenue),
    feedsFirst: feedSources({ ...CITY, venues: splitVenues((v) => !v.feed?.secondary), ...(cfg.cityFeedsSecond ? { feeds: [] } : {}) }, BROWSER_UA),
    feedsSecond: feedSources({ ...CITY, venues: splitVenues((v) => v.feed?.secondary), ...(cfg.cityFeedsSecond ? {} : { feeds: [] }) }, BROWSER_UA),
    ticketmasterVenue, tmPages, tmEvent, normalizeVenue: norm, BROWSER_UA,
  };
  const sources = cfg.primary ? cfg.primary(s) : [...s.tmFirst, ...s.feedsFirst];
  const secondary = cfg.secondary ? cfg.secondary(s) : [...s.tmSecond, ...s.feedsSecond];

  let churchDropped = 0;
  const noChurch = (rows) => (cfg.church === false ? rows : rows.filter((e) => { if (isChurch(e)) { churchDropped++; return false; } return true; }));

  const t0 = Date.now();
  const got = await readAll([...sources, ...secondary], Number(process.env.SOURCE_CONCURRENCY) || 8);
  console.log(`Sources: ${sources.length + secondary.length} read in ${Math.round((Date.now() - t0) / 1000)} s; slowest ${got.times.slice(0, 5).map((x) => `${x.name} ${Math.round(x.s)} s`).join(', ')}; ${Math.round(got.times.reduce((a, x) => a + x.s, 0))} s summed`);
  let all = [];
  for (const raw of got.slice(0, sources.length)) if (raw) all = all.concat(noChurch(raw));
  if (cfg.afterPrimary) all = (await cfg.afterPrimary(all)) || all;
  all = all.map(norm).filter(keep);
  for (const raw of got.slice(sources.length)) {
    if (!raw) continue;
    const rows = noChurch(raw).map(norm).filter(keep).map((r) => ({ ...r, type: r.type || CITY.venues[r.venue]?.type || r.type }));
    const kept = secondaryRows(rows, all);
    if (rows.length) console.log(`  secondary ${rows[0].venue}: ${kept.length} of ${rows.length} rows new`);
    all = all.concat(kept);
  }
  if (churchDropped) console.log(`Church events dropped: ${churchDropped}`);
  if (cfg.listedVenuesOnly) { const timed = new Set(all.filter((e) => e.time).map((e) => `${e.venue}|${e.url}|${e.date}`)); all = all.filter((e) => e.time || !timed.has(`${e.venue}|${e.url}|${e.date}`)); }
  if (strays.size) console.log(`Rows under venues city.js lacks, dropped: ${[...strays].map(([v, n]) => `${v} (${n})`).join(', ')}`);
  if (cfg.afterSources) all = (await cfg.afterSources(all)) || all;

  const today = new Date().toISOString().slice(0, 10);
  const horizon = new Date(Date.now() + WINDOW_DAYS * 86400e3).toISOString().slice(0, 10);
  const cutoff = new Date(Date.now() - WINDOW_DAYS * 86400e3).toISOString().slice(0, 10);
  const seen = new Set();
  const fresh = dropAddOns(all
    .filter((e) => e.date && e.date >= cutoff && e.date <= horizon)
    .filter((e) => !isNotice(e.title))
    .map((e) => ({ ...e, title: calmTitle(hexDecode(fixTitle(e.title))) }))
    .map((e) => (SOLD_OUT_SUFFIX.test(e.title) ? { ...e, title: e.title.replace(SOLD_OUT_SUFFIX, ''), soldOut: true } : e))
    .filter((e) => { const k = eventKey(e); if (seen.has(k)) return false; seen.add(k); return true; }));

  const nSources = sources.length + secondary.length;
  if (!emptyListGate(fresh, today, cfg.gateSources ? cfg.gateSources(sources.length, secondary.length) : nSources)) process.exit(1);

  const cleanArchive = (d) => dropAddOns((Array.isArray(d) ? d : (d.events || []))
    .map((e) => (cfg.archiveRow ? cfg.archiveRow(e) : e))
    .filter((e) => cfg.church === false || !isChurch(e))
    .map(norm)
    .filter(keep)
    .filter((e) => !isNotice(e.title)).map((e) => ({ ...e, title: calmTitle(e.title) })));
  async function fetchArchive(url, what) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const r = await fetch(url, { cache: 'no-store' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return cleanArchive(await r.json());
      } catch (err) {
        console.error(`${what} fetch (try ${attempt} of 3) failed: ${err.message}`);
        if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 20000));
      }
    }
    return null;
  }
  const [liveArchive, branchArchive] = await Promise.all([
    fetchArchive(FEED_URL, 'Live feed').then((a) => (a !== null || process.env.FEED_URL || !cfg.feedUrlOld ? a : fetchArchive(cfg.feedUrlOld, 'Live feed (old address)'))),
    fetchArchive(ARCHIVE_URL, 'Archive branch'),
  ]);
  if (liveArchive === null && branchArchive === null && !process.env.ALLOW_NO_ARCHIVE) {
    console.error('No archive from either copy — not publishing (ALLOW_NO_ARCHIVE=1 to override for a first build)');
    process.exit(1);
  }
  if (liveArchive === null) console.error('Live feed unreadable — building on the archive branch copy');
  if (branchArchive === null) console.error('Archive branch unreadable — building on the live feed alone');
  const archived = unionArchives(liveArchive || [], branchArchive || []);
  const former = formerLinks({ cwd: fileURLToPath(new URL('..', import.meta.url)) });
  const movedPast = repointMoved(archived, former, CITY);
  if (movedPast) console.log(`Moved links: ${movedPast} archived rows carried a link their venue no longer has`);
  console.log(`Archive: ${(liveArchive || []).length} events in the live feed, ${(branchArchive || []).length} on the archive branch, ${archived.length} in the union`);

  const keptFailed = () => { const tm = keepFailedVenues(archived, fresh, today); return tm.concat(keepFailedVenues(archived, fresh.concat(tm), today, feedFailedVenues, console.error, 'Own calendar')); };
  let merged = capUpcoming(mergeWithArchive(fresh.concat(keptFailed()), archived, today, cutoff), today, MAX_EVENTS);
  const ctx = { today, cutoff, horizon, archived, fresh };
  if (cfg.afterMerge) merged = (await cfg.afterMerge(merged, ctx)) || merged;
  await stampFestivals(merged, { city: CITY.key });

  let seasons = {}, form = {};
  try { ({ teams: seasons, form } = await applySchedules(merged)); } catch (err) { console.error('Schedules step failed:', err.message); }
  ctx.seasons = seasons;
  for (const t of CITY.teams.filter((x) => x.inject)) {
    for (const g of (seasons[t.slug] || []).filter((x) => x.home && x.date >= today)) {
      const ground = cfg.injectVenue ? cfg.injectVenue(t, g) : (t.inject.venue || t.venue || g.venue);
      const venue = CITY.venues[ground];
      if (g.venue && venue && venue.alias && !venue.alias.test(g.venue)) continue;
      const listed = merged.find((e) => e.date === g.date && (e.venue === ground || e.venue === g.venue));
      if (listed) { if (!listed.time && g.time && !g.tbd) listed.time = g.time; continue; }
      merged.push({ venue: ground, title: `${t.inject.name || t.name || t.label} vs ${g.opp.name}`, date: g.date, time: g.time, url: t.inject.url, type: 'sports', ...(g.tbd ? { dateTbd: true } : {}), ...(g.watch ? { watch: g.watch } : {}) });
    }
  }
  if (cfg.afterInject) merged = (await cfg.afterInject(merged, ctx)) || merged;

  try {
    const readUrl = async (url) => {
      for (let tries = 1; ; tries++) {
        try {
          const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(30000) });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return await r.json();
        } catch (err) { if (tries >= 3) throw err; await new Promise((r) => setTimeout(r, tries * 5000)); }
      }
    };
    const so = { generated: '', events: {} };
    const layers = [() => readUrl(SOLDOUT_URL)];
    if (cfg.soldoutUrl) layers.push(() => readUrl(cfg.soldoutUrl));
    else if (cfg.soldoutUrl === '') layers.push(() => JSON.parse(readFileSync(new URL('./data/soldout.json', import.meta.url), 'utf8')));
    for (const layer of layers) {
      try { const d = await layer(); Object.assign(so.events, d.events || {}); if ((d.generated || '') > so.generated) so.generated = d.generated; } catch (err) { console.error('soldout.json:', err.message); }
    }
    let n = 0, s = 0;
    for (const e of merged) {
      const m = (e.url || '').match(/\/event\/([0-9A-F]{16})/i), tw = ticketWebId(e.url);
      const r = (m || tw) && (so.events || {})[m ? m[1].toUpperCase() : 'TW' + tw];
      if (!r || !/^(available|soldout)$/.test(r.status)) continue;
      const out = r.status === 'soldout';
      e.tickets = { box: out ? 0 : (r.primary == null ? null : r.primary), resale: r.resale || 0, checked: r.checked };
      const from = out ? r.fromResale : r.fromPrimary;
      if (from != null) e.tickets.from = from;
      if (out) { e.soldOut = true; s++; }
      n++;
    }
    let a = 0;
    for (const r of Object.values(so.events || {})) {
      if (!r.away || !r.club || !/^(available|soldout)$/.test(r.status) || /half price|\bpromo\b|\bpresale\b/i.test(r.name || '')) continue;
      const club = r.for ? (r.for.find((f) => f.site === SITE_HOST) || {}).club : r.club;
      const g = club && (seasons[club] || []).find((x) => !x.home && x.date === r.date);
      if (!g) continue;
      const out = r.status === 'soldout';
      g.tickets = { box: out ? 0 : (r.primary == null ? null : r.primary), resale: r.resale || 0, checked: r.checked };
      const from = out ? r.fromResale : r.fromPrimary; if (from != null) g.tickets.from = from; if (out) g.soldOut = true;
      a++;
    }
    if (n || a) console.log(`soldout: ${n} events with ticket counts (checked ${so.generated}), ${s} sold out, ${a} away games`);
  } catch (err) { console.error('soldout.json:', err.message); }
  merged.push(...keepQuietVenues(archived, merged, today, { venues: new Set([...Object.keys(CITY.venues || {}), CITY.groundsVenue].filter(Boolean)), feeds: feedQuietVenues, sites: feedQuietSites }));
  merged.sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  if (Object.keys(seasons).length) {
    const postseason = JSON.parse(readFileSync(new URL('./data/postseason.json', import.meta.url), 'utf8'));
    delete postseason._;
    writeFileSync(new URL('../site/teams.json', import.meta.url), JSON.stringify({ generated: new Date().toISOString(), teams: seasons, form, postseason }, null, 1) + '\n');
  } else {
    console.error('teams.json: no season fetched this run, the last one stands');
  }

  const linksRecordUrl = process.env.LINKS_RECORD_URL || (ARCHIVE_URL ? ARCHIVE_URL.replace(/events-archive\.json$/, 'links-checked.json') : '');
  let linksRecord = null, guardRecord = null;
  if (linksRecordUrl && process.env.LINKS_RECORD !== '0') {
    try { const r = await fetch(linksRecordUrl, { cache: 'no-store', signal: AbortSignal.timeout(15000), [Symbol.for('here.events/quiet')]: true }) ; if (r.ok) { const j = await r.json(); linksRecord = j.links || null; guardRecord = j.guard || null; } else if (r.status !== 404) console.log(`Links record: HTTP ${r.status} — every link checked`); }
    catch (err) { console.log(`Links record: ${err.message} — every link checked`); }
  }
  const moved = movedPast + repointMoved(merged, former, CITY);
  if (moved) console.log(`Moved links: ${moved} rows given their venue's link now (archive + this build)`);
  const guard = await guardLinks({ city: CITY, rows: [merged, archived], today, record: guardRecord || {} });
  if (guard.blocked.length && process.env.GITHUB_ACTIONS === 'true') {
    const cityFile = new URL('../site/city.js', import.meta.url);
    let src = readFileSync(cityFile, 'utf8');
    for (const b of guard.blocked) for (const q of ["'", '"']) src = src.split(q + b.url + q).join(q + q);
    writeFileSync(cityFile, src);
  }
  const links = await fixLinks(merged, { venues: CITY.venues, today, record: linksRecord || {} });
  writeFileSync(LINKS_OUT, JSON.stringify({ links: Object.fromEntries(Object.entries(links.record).sort()), guard: Object.fromEntries(Object.entries(guard.record).sort()) }, null, 1) + '\n');
  writeFileSync(JSON_OUT, JSON.stringify({ generated: new Date().toISOString(), events: merged }, null, 2) + '\n');
  const record = unionArchives(merged.filter((e) => e.date < today), archived.filter((e) => e.date < today));
  writeFileSync(ARCHIVE_OUT, JSON.stringify({ events: record }, null, 1) + '\n');
  console.log(`Archive record: ${record.length} past events`);
  writeFileSync(ICS_OUT, buildIcs(merged));

  const siteDir = new URL('../site/', import.meta.url);
  let nFeeds = 0;
  for (const venue of new Set(merged.map((e) => e.venue))) {
    writeFileSync(new URL(`events-venue-${slugify(venue)}.ics`, siteDir), buildIcs(merged.filter((e) => e.venue === venue), new Date(), { calname: `${CITY.ics.short} — ${venue}` }));
    nFeeds++;
  }
  for (const [slug, [label, pred]] of Object.entries(BADGE_FEEDS)) {
    writeFileSync(new URL(`events-${slug}.ics`, siteDir), buildIcs(merged.filter(pred), new Date(), { calname: `${CITY.ics.short} — ${label}` }));
    nFeeds++;
  }
  for (const t of TEAMS) {
    writeFileSync(new URL(`events-no-${t.slug}.ics`, siteDir), buildIcs(merged.filter((e) => !t.re.test(e.title || '')), new Date(), { calname: `${CITY.ics.short} — no ${t.label}` }));
    nFeeds++;
  }
  for (const [file, rows, calname] of cfg.moreFeeds ? cfg.moreFeeds(merged) : []) {
    writeFileSync(new URL(file, siteDir), buildIcs(rows, new Date(), { calname }));
    nFeeds++;
  }
  const seasonEvents = (slug, label, games) => games.map((g) => ({
    title: `${label} ${g.home ? 'vs' : 'at'} ${g.opp.name}${g.pre ? ' (preseason)' : g.playoff ? ' (playoff)' : ''}`,
    venue: g.venue || (g.home ? '' : g.opp.name), date: g.date, time: g.tbd ? null : g.time, ...(g.tbd ? { dateTbd: true } : {}),
    url: `${CITY.site}?team=${slug}`,
  }));
  const allSeasons = [];
  for (const t of TEAMS) {
    if (!seasons[t.slug]) continue;
    const evs = seasonEvents(t.slug, t.label, seasons[t.slug]);
    allSeasons.push(...evs);
    writeFileSync(new URL(`team-${t.slug}.ics`, siteDir), buildIcs(evs, new Date(), { calname: `${t.label} season` }));
    nFeeds++;
  }
  allSeasons.sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  writeFileSync(new URL('teams.ics', siteDir), buildIcs(allSeasons, new Date(), { calname: CITY.ics.teams }));
  nFeeds++;

  const nPast = merged.filter((e) => e.date < today).length;
  console.log(`Wrote ${merged.length} events (${nPast} past, ${merged.length - nPast} upcoming) + ${nFeeds} filtered feeds`);
  return merged;
}
