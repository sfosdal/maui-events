import { execFileSync } from 'node:child_process';
import vm from 'node:vm';

const SKIP_HOSTS = /(^|\.)(ticketmaster\.com|livenation\.com|axs\.com|eventim\.us|tixr\.com|dice\.fm|ticketweb\.com|etix\.com|evenue\.net|mlb\.com|milb\.com|seetickets\.us|eventbrite\.com|ticketera\.com|tusboletos\.mx|universe\.com|strangertickets\.com|merctickets\.com|rollerderbytickets\.com|spektrix\.com|ludus\.com)$/i;
const DEAD_PATH = /(^|\/)(404(-\d+)?(\.aspx|\.html?)?|page-not-found|not-found)(\/|$|\?)/i;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36';

export function cleanUrl(u) {
  let s = String(u || '').trim();
  if (!s) return '';
  const wrapped = s.match(/^https?:\/\/urldefense\.com\/v3\/__(.+?)__;/i);
  if (wrapped) s = wrapped[1];
  s = s.replace(/__;[!A-Za-z0-9_-]*.*$/, '');
  if (/^\/\//.test(s)) s = 'https:' + s;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) {
    if (/^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/|\?|$)/i.test(s)) s = 'https://' + s;
    else return '';
  }
  return /^https?:\/\//i.test(s) ? s : '';
}

async function probe(url, fetchImpl, timeoutMs) {
  try {
    const host = new URL(url).hostname;
    if (SKIP_HOSTS.test(host)) return 'ok';
  } catch { return 'dead'; }
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { redirect: 'follow', signal: ctl.signal, headers: { 'user-agent': UA, accept: 'text/html,*/*' }, [Symbol.for('here.events/quiet')]: true });
    try { await res.body?.cancel(); } catch {}
    if (res.status === 404 || res.status === 410) return 'dead';
    if (res.ok && res.url && res.url !== url && DEAD_PATH.test(new URL(res.url).pathname)) return 'dead';
    return res.ok ? 'ok' : 'unknown';
  } catch { return 'unknown'; }
  finally { clearTimeout(t); }
}

export async function fixLinks(events, { venues = {}, today = '', fetchImpl = globalThis.fetch, budgetMs = 120000, timeoutMs = 10000, concurrency = 10, log = console.log, record = null, maxAgeDays = 2 } = {}) {
  for (const e of events) if (e.url !== undefined) e.url = cleanUrl(e.url);
  const venueUrl = (v) => cleanUrl(venues[v] && venues[v].url);
  const live = events.filter((e) => !today || (e.date || '') >= today);
  const queue = [...new Set([...live].sort((a, b) => (a.date || '').localeCompare(b.date || '')).flatMap((e) => [e.url, venueUrl(e.venue)]).filter(Boolean))];
  const seen = new Map();
  const day = today || new Date().toISOString().slice(0, 10);
  const since = new Date(Date.parse(day) - maxAgeDays * 86400e3).toISOString().slice(0, 10);
  const next_ = {};
  let trusted = 0;
  if (record) for (const u of queue) if (record[u] && record[u] >= since) { seen.set(u, 'ok'); next_[u] = record[u]; trusted++; }
  const stop = Date.now() + budgetMs;
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    while (next < queue.length && Date.now() < stop) {
      const u = queue[next++];
      if (seen.has(u)) continue;
      const r = await probe(u, fetchImpl, timeoutMs);
      seen.set(u, r);
      if (r === 'ok' && !SKIP_HOSTS.test(new URL(u).hostname)) next_[u] = day;
    }
  }));
  const dead = [...seen].filter(([, s]) => s === 'dead').map(([u]) => u);
  let swapped = 0, dropped = 0;
  for (const e of events) {
    if (!e.url || seen.get(e.url) !== 'dead') continue;
    const v = venueUrl(e.venue);
    if (v && v !== e.url && seen.get(v) !== 'dead') { e.url = v; swapped++; } else { e.url = ''; dropped++; }
  }
  log(`Links: ${seen.size} of ${queue.length} checked${record ? ` (${trusted} answered OK in the last ${maxAgeDays} days, not asked again)` : ''}, ${dead.length} dead${dead.length ? ' (' + dead.slice(0, 8).join(', ') + (dead.length > 8 ? ', …' : '') + ')' : ''}; ${swapped} rows sent to their venue's page, ${dropped} left without a link`);
  return { checked: seen.size, trusted, dead, swapped, dropped, record: next_ };
}

export function venueLinks(city) {
  const out = new Map();
  const add = (v, u) => { const c = cleanUrl(u); if (v && c) (out.get(v) || out.set(v, new Set()).get(v)).add(c); };
  for (const [v, x] of Object.entries((city && (city.venues || city.rooms)) || {})) { add(v, x && x.url); add(v, x && x.tm && x.tm.fallbackUrl); }
  for (const t of (city && city.teams) || []) { add(t.venue, t.inject && t.inject.url); add(t.venue, t.schedule); }
  return out;
}

export function formerLinks({ cwd = '.', file = 'site/city.js', git = (args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256e6 }), log = console.log } = {}) {
  const out = new Map();
  let shas = [];
  try {
    if (git(['rev-parse', '--is-shallow-repository']).trim() === 'true') git(['fetch', '--quiet', '--unshallow']);
    shas = git(['log', '--format=%H', '--', file]).split('\n').filter(Boolean);
  } catch (err) { log(`Moved links: no git history (${String(err.message || err).split('\n')[0]})`); return out; }
  let read = 0;
  for (const sha of shas) {
    try {
      const ctx = {}; ctx.globalThis = ctx; ctx.window = ctx; ctx.self = ctx;
      vm.runInNewContext(git(['show', `${sha}:${file}`]), ctx, { timeout: 2000 });
      for (const [v, links] of venueLinks(ctx.LQACity)) for (const u of links) (out.get(v) || out.set(v, new Set()).get(v)).add(u);
      read++;
    } catch { }
  }
  log(`Moved links: ${read} of ${shas.length} versions of ${file} read`);
  return out;
}

const linkKey = (u) => { const c = cleanUrl(u); try { const x = new URL(c); return x.protocol + '//' + x.host + x.pathname.replace(/\/+$/, '') + x.search; } catch { return c; } };

export function repointMoved(rows, former, city) {
  if (!former || !former.size) return 0;
  const keys = (m) => new Map([...m].map(([v, set]) => [v, new Set([...set].map(linkKey))]));
  const now = keys(venueLinks(city));
  former = keys(former);
  const target = (v) => { const x = (city.venues || {})[v] || {}; const club = (city.teams || []).find((t) => t.venue === v); return cleanUrl(x.url) || cleanUrl(club && club.inject && club.inject.url) || cleanUrl(club && club.schedule) || ''; };
  let n = 0;
  for (const e of rows) {
    const u = linkKey(e.url);
    if (!u || !(former.get(e.venue) || new Set()).has(u) || (now.get(e.venue) || new Set()).has(u)) continue;
    e.url = target(e.venue); n++;
  }
  return n;
}

export const HIJACK = {
  porn: String.raw`\b(porn\w*|hentai|xvideos|xhamster|sex (videos?|cams?|chat)|cam ?girls|adult videos?)\b|порн|порево`,
  gambling: String.raw`\b(slot ?gacor|gacor|togel|judi (online|bola|slot)|situs (slot|judi|toto)|maxwin|rtp (live|slot)|sbobet|bandar (togel|judi)|slot ?(online|88|777)|casino online|1xbet|mostbet)\b`,
  parked: String.raw`(this domain (is|may be) for sale|buy this domain|domain is for sale|hugedomains|afternic|sedoparking|parkingcrew|bodis\.com|is parked free)`,
};
const BLOCK = new RegExp(`${HIJACK.porn}|${HIJACK.gambling}`, 'i');
const SLD = new Set(['co', 'com', 'org', 'net', 'gov', 'gob', 'edu', 'ac']);
export function siteOf(url) {
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch { return ''; }
  const p = host.split('.');
  return p.slice(-(p.length >= 3 && SLD.has(p[p.length - 2]) && p[p.length - 1].length === 2 ? 3 : 2)).join('.');
}
const textOf = (html) => html.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

export function hijackVerdict(url, { status, final, html }) {
  if (!status || status >= 400) return null;
  const title = ((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').replace(/\s+/g, ' ').trim();
  const refresh = html.slice(0, 20000).match(/<meta[^>]+http-equiv=["']?refresh["']?[^>]+content=["']?\s*\d+\s*;\s*url=([^"'>\s]+)/i);
  let lands = final || url;
  if (refresh) { try { lands = new URL(refresh[1], lands).href; } catch {} }
  if (BLOCK.test(title)) return { blocked: `its title reads “${title.slice(0, 80)}”` };
  if (siteOf(lands) !== siteOf(url) && BLOCK.test(title + ' ' + textOf(html.slice(0, 300000)))) return { blocked: `it now lands on ${siteOf(lands)}, a ${BLOCK.exec(title + ' ' + textOf(html.slice(0, 300000)))[0]} page` };
  return { blocked: '' };
}

export async function guardLinks({ city, rows = [], fetchImpl = globalThis.fetch, record = {}, today = new Date().toISOString().slice(0, 10), trustDays = 3, budgetMs = 90000, timeoutMs = 15000, concurrency = 10, log = console.log, report = globalThis[Symbol.for('here.events/recordFailure')] } = {}) {
  const uses = new Map();
  const use = (u, what) => { const c = cleanUrl(u); if (c) (uses.get(c) || uses.set(c, []).get(c)).push(what); };
  for (const [v, x] of Object.entries(city.venues || {})) { use(x && x.url, `${v} (venue page)`); use(x && x.tm && x.tm.fallbackUrl, `${v} (Ticketmaster fallback)`); }
  for (const t of city.teams || []) { use(t.schedule, `${t.label || t.slug} (schedule)`); use(t.inject && t.inject.url, `${t.label || t.slug} (game link)`); }
  const configSites = new Set([...uses.keys()].map(siteOf));
  const hosts = new Map();
  for (const list of rows) for (const e of list) {
    const u = cleanUrl(e.url); if (!u) continue;
    let h; try { h = new URL(u); } catch { continue; }
    if (SKIP_HOSTS.test(h.hostname) || configSites.has(siteOf(u)) || hosts.has(siteOf(u))) continue;
    hosts.set(siteOf(u), `${h.protocol}//${h.host}/`);
  }
  const queue = [...uses.keys(), ...hosts.values()].filter((u) => { try { return !SKIP_HOSTS.test(new URL(u).hostname); } catch { return false; } });
  const since = new Date(Date.parse(today) - trustDays * 86400e3).toISOString().slice(0, 10);
  const next_ = {}, verdicts = new Map();
  let trusted = 0, unread = 0, i = 0;
  for (const u of queue) if (record[u] && record[u] >= since) { next_[u] = record[u]; verdicts.set(u, ''); trusted++; }
  const stop = Date.now() + budgetMs;
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    while (i < queue.length && Date.now() < stop) {
      const u = queue[i++];
      if (verdicts.has(u)) continue;
      let v = null;
      try {
        const r = await fetchImpl(u, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs), headers: { 'user-agent': UA, accept: 'text/html,*/*' }, [Symbol.for('here.events/quiet')]: true });
        const type = r.headers && r.headers.get ? r.headers.get('content-type') || '' : 'text/html';
        const html = /html|text/i.test(type) && r.text ? await r.text() : '';
        v = hijackVerdict(u, { status: r.status, final: r.url, html });
      } catch { v = null; }
      if (v === null) { unread++; continue; }
      verdicts.set(u, v.blocked);
      if (!v.blocked) next_[u] = today;
    }
  }));
  const blocked = [...verdicts].filter(([, why]) => why).map(([url, why]) => ({ url, why, uses: uses.get(url) || ['links in the listings'] }));
  const bad = new Set(blocked.map((b) => siteOf(b.url)));
  if (bad.size) {
    const off = (u) => u && bad.has(siteOf(cleanUrl(u)));
    for (const x of Object.values(city.venues || {})) { if (!x) continue; if (off(x.url)) x.url = ''; if (x.tm && off(x.tm.fallbackUrl)) x.tm.fallbackUrl = ''; }
    for (const t of city.teams || []) { if (off(t.schedule)) t.schedule = ''; if (t.inject && off(t.inject.url)) t.inject.url = ''; }
    let swapped = 0, dropped = 0;
    for (const list of rows) for (const e of list) {
      if (!off(e.url)) continue;
      const v = cleanUrl(city.venues && city.venues[e.venue] && city.venues[e.venue].url);
      if (v) { e.url = v; swapped++; } else { e.url = ''; dropped++; }
    }
    for (const b of blocked) { log(`BLOCKED link: ${b.url} — ${b.why}; used by ${b.uses.join(', ')}`); if (report) report(`Blocked link ${b.url} (${b.uses.join(', ')})`, `hijacked: ${b.why}`); }
    log(`Blocked links: ${blocked.length} (${[...bad].join(', ')}); ${swapped} rows sent to their venue's page, ${dropped} left without a link`);
  }
  log(`Link guard: ${queue.length} pages (${trusted} clean in the last ${trustDays} days, not asked again), ${unread} not read, ${blocked.length} blocked`);
  return { blocked, record: next_ };
}
