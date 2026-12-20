export const eventKey = (e) => `${e.venue}|${e.title}|${e.date}|${(e.time || '').slice(0, 5)}`;
const key = eventKey;

export function mergeWithArchive(fresh, archived, todayStr, _cutoffStr, nowISO = new Date().toISOString()) {
  const freshKeys = new Set(fresh.map(key));
  const byKey = new Map(archived.map((e) => [key(e), e]));
  const past = archived.filter((e) =>
    e.date && e.date < todayStr && !freshKeys.has(key(e)));
  const knownOff = archived.filter((e) =>
    e.date && e.date >= todayStr && e.status && !freshKeys.has(key(e)));
  const stamped = fresh.map((e) => {
    if (!e.status) return e;
    const prev = byKey.get(key(e));
    const since = prev && prev.status === e.status && prev.statusSince ? prev.statusSince : nowISO;
    return { ...e, statusSince: since };
  });
  return [...past, ...knownOff, ...stamped]
    .sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
}

const siteOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const sameSite = (a, b) => !!a && !!b && (a === b || a.endsWith('.' + b) || b.endsWith('.' + a));
export function keepQuietVenues(archived, current, todayStr, { venues = new Set(), feeds = new Map(), sites = new Map() } = {}, log = console.error) {
  const upcoming = archived.filter((e) => e.date >= todayStr);
  const fromFeeds = dropClashes(upcoming.filter((e) => feeds.has(e.venue) && [].concat(feeds.get(e.venue)).some((u) => sameSite(siteOf(e.url), siteOf(u)))), current);
  const quietSites = [...sites].map(([u, label]) => [siteOf(u), label]);
  const siteLabel = (e) => (quietSites.find(([s]) => sameSite(siteOf(e.url), s)) || [])[1];
  const taken = new Set(fromFeeds);
  const fromSites = dropClashes(upcoming.filter((e) => !taken.has(e) && siteLabel(e)), current.concat(fromFeeds));
  const live = new Set(current.concat(fromFeeds, fromSites).filter((e) => e.date >= todayStr).map((e) => e.venue));
  const fromVenues = upcoming.filter((e) => venues.has(e.venue) && !live.has(e.venue));
  const tell = (rows, say) => { const n = new Map(); for (const e of rows) n.set(e.venue, (n.get(e.venue) || 0) + 1); for (const [v, c] of n) log(say(v, c)); };
  tell(fromFeeds, (v, n) => `Own calendar ${v}: answered with nothing — kept ${n} upcoming rows it listed last time`);
  const bySite = new Map(); for (const e of fromSites) { const l = siteLabel(e); bySite.set(l, (bySite.get(l) || 0) + 1); }
  for (const [l, n] of bySite) log(`City-wide calendar ${l}: failed or answered with nothing — kept ${n} upcoming rows from its site`);
  tell(fromVenues, (v, n) => `Venue ${v}: nothing upcoming this build — kept ${n} upcoming rows from the previous feed`);
  return fromFeeds.concat(fromSites, fromVenues);
}

export function capUpcoming(events, todayStr, max, log = console.error) {
  const first = events.findIndex((e) => e.date >= todayStr);
  if (first < 0 || events.length - first <= max) return events;
  log(`Cap: ${events.length - first} upcoming rows, ${max} kept — the farthest dates dropped`);
  return events.slice(0, first + max);
}

export function unionArchives(primary, secondary) {
  const byKey = new Map(secondary.map((e) => [key(e), e]));
  for (const e of primary) byKey.set(key(e), e);
  return [...byKey.values()]
    .sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
}

const plain = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/^the\s+/, '');
const loose = (t) => plain(t).replace(/[^a-z0-9]+/g, '');
const words = (t) => plain(t).match(/[a-z0-9]{3,}/g) || [];
const sameTitle = (a, b) => {
  const x = loose(a), y = loose(b);
  if (!x || !y) return false;
  if (x === y || (x.length >= 6 && y.length >= 6 && (x.includes(y) || y.includes(x)))) return true;
  const [short, long] = words(a).length <= words(b).length ? [words(a), new Set(words(b))] : [words(b), new Set(words(a))];
  return short.length >= 3 && short.every((w) => long.has(w));
};
const minutes = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
export function dropClashes(candidates, existing) {
  const byDay = new Map();
  for (const e of existing) { const k = `${e.venue}|${e.date}`; if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(e); }
  return candidates.filter((c) => {
    const rows = byDay.get(`${c.venue}|${c.date}`) || [];
    const clock = String(c.time || '').slice(0, 5);
    return !rows.some((e) => {
      if (clock && String(e.time || '').slice(0, 5) === clock) return true;
      if (!sameTitle(e.title, c.title)) return false;
      const a = minutes(e.time), b = minutes(c.time);
      return a === null || b === null || Math.abs(a - b) <= 90;
    });
  });
}
