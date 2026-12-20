import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { readTicketWeb, ticketWebId } from './ticketweb.mjs';
import { CITY } from './badges.mjs';
import { tmFetch } from './tm-fetch.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FEEDS = (process.env.SOLDOUT_FEEDS || '').split(',').map((s) => s.trim()).filter(Boolean).map((s) => s.replace(/\/?$/, '/'));
const FEED_DAYS = Number(process.env.SOLDOUT_DAYS) || 45;
const FAR_DAYS = Number(process.env.SOLDOUT_FAR_DAYS) || 90;
const AWAY_SITES = new Set((process.env.SOLDOUT_AWAY_SITES || '').split(/[\s,]+/).filter(Boolean));
const BUDGET_MS = (Number(process.env.SOLDOUT_BUDGET_MIN) || 0) * 60000;
const OUT = process.env.SOLDOUT_OUT ? path.resolve(process.env.SOLDOUT_OUT) : path.join(ROOT, 'scripts', 'data', 'soldout.json');
const tmVenues = (kind) => Object.entries(CITY.venues).filter(([, v]) => v.tm && v.soldOut === kind).map(([label, v]) => ({ id: v.tm.id, match: v.tm.match, label }));
const VENUES = tmVenues('tm');
const TICKETWEB = tmVenues('ticketweb');
const UA = CITY.userAgent;
const SKIP = /parking|parkwhiz|arena tours?|all access pass|stadium tour|ballpark tour|theatre tours?|notification list|flex membership/i;
const AWAY_DAYS = 45;
const CLUBS = Object.fromEntries(CITY.teams.filter((t) => t.club).map((t) => [t.slug, t.club]));
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PROFILE = path.join(os.homedir(), 'Library', 'Application Support', 'lqa-events-soldout');
const PORT = 9333;
const CDP_URL = (process.env.CDP_URL || '').replace(/\/$/, '');
const PAGE_WAIT_MS = 20000;
const limit = Number((process.argv.find((a) => a.startsWith('--limit=')) || '').split('=')[1]) || (process.argv.includes('--limit') ? Number(process.argv[process.argv.indexOf('--limit') + 1]) : 0);

if (!process.env.TICKETMASTER_API_KEY) {
  try { const m = fs.readFileSync(path.join(ROOT, '.env'), 'utf8').match(/^TICKETMASTER_API_KEY=(.+)$/m); if (m) process.env.TICKETMASTER_API_KEY = m[1].trim(); } catch { }
}
const KEY = process.env.TICKETMASTER_API_KEY;
if (!KEY && !FEEDS.length) { console.error('No TICKETMASTER_API_KEY'); process.exit(1); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let listFailed = false;
async function listEvents(venues = VENUES, idOf = (url) => { const m = (url || '').match(/\/event\/([0-9A-F]{16})/i); return m && m[1].toUpperCase(); }) {
  const out = [];
  const now = Date.now();
  for (const v of venues) {
    for (let page = 0; page < 5; page++) {
      const res = await tmFetch(`https://app.ticketmaster.com/discovery/v2/events.json?apikey=${KEY}&venueId=${v.id}&sort=date,asc&size=200&page=${page}`);
      if (!res.ok) { console.warn(v.label, 'discovery failed', res.status || res.statusText); listFailed = true; break; }
      const data = await res.json();
      const evs = (data._embedded && data._embedded.events) || [];
      for (const e of evs) {
        const id = idOf(e.url);
        if (!id || SKIP.test(e.name)) continue;
        if (v.match && !(((e._embedded || {}).venues || [{}])[0].name || '').toLowerCase().includes(v.match)) continue;
        const status = e.dates && e.dates.status && e.dates.status.code;
        const start = e.sales && e.sales.public && e.sales.public.startDateTime;
        const onsale = status === 'onsale' && start && Date.parse(start) <= now;
        out.push({ id, url: e.url, name: e.name, date: e.dates.start.localDate, venue: v.label, status, onsale });
      }
      if (!data.page || page + 1 >= data.page.totalPages) break;
    }
  }
  return out;
}

async function listAwayGames({ clubs = CLUBS, teams = null, ours = new Set(VENUES.map((v) => v.id)), site = null } = {}) {
  const out = [];
  if (!teams) { try { teams = JSON.parse(fs.readFileSync(path.join(ROOT, 'site', 'teams.json'), 'utf8')).teams || {}; } catch { return out; } }
  const today = new Date(), until = new Date(today.getTime() + AWAY_DAYS * 864e5);
  const ymd = (d) => d.toISOString().slice(0, 10);
  const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  for (const [slug, name] of Object.entries(clubs)) {
    const games = (teams[slug] || []).filter((g) => !g.home && g.date >= ymd(today) && g.date <= ymd(until));
    if (!games.length) continue;
    let evs = [];
    try {
      const res = await tmFetch(`https://app.ticketmaster.com/discovery/v2/events.json?apikey=${KEY}&keyword=${encodeURIComponent(name)}&startDateTime=${ymd(today)}T00:00:00Z&endDateTime=${ymd(until)}T23:59:59Z&sort=date,asc&size=100`);
      if (!res.ok) { console.warn(slug, 'discovery failed', res.status || res.statusText); listFailed = true; continue; }
      evs = ((await res.json())._embedded || {}).events || [];
    } catch (e) { console.warn(slug, 'discovery failed', String(e).slice(0, 60)); listFailed = true; continue; }
    await sleep(250);
    for (const g of games) {
      const opp = [g.opp && g.opp.name, g.opp && g.opp.short].filter(Boolean).map(norm);
      const e = evs.find((x) => {
        const v = ((x._embedded || {}).venues || [])[0] || {};
        if (ours.has(v.id) || SKIP.test(x.name) || /half price|\bpromo\b|\bpresale\b/i.test(x.name) || !x.dates || !x.dates.start || x.dates.start.localDate !== g.date) return false;
        const n = norm(x.name);
        return n.includes(norm(name).replace(/^seattle |^washington /, '')) && opp.some((o) => n.includes(o));
      });
      const m = e && (e.url || '').match(/\/event\/([0-9A-F]{16})/i);
      if (!m) continue;
      const status = e.dates.status && e.dates.status.code, start = e.sales && e.sales.public && e.sales.public.startDateTime;
      const venue = (((e._embedded || {}).venues || [])[0] || {}).name || g.venue;
      out.push({ id: m[1].toUpperCase(), url: e.url, name: e.name, date: g.date, venue, status, onsale: status === 'onsale' && start && Date.parse(start) <= Date.now(), club: slug, away: true, ...(site ? { for: [{ site, club: slug }] } : {}) });
    }
  }
  return out;
}

function launchChrome() {
  fs.mkdirSync(PROFILE, { recursive: true });
  const child = spawn(CHROME, [
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, '--no-first-run', '--no-default-browser-check',
    '--window-size=1200,900', '--window-position=1400,80', 'about:blank',
  ], { env: { HOME: os.homedir(), PATH: '/usr/bin:/bin', TMPDIR: os.tmpdir() }, stdio: 'ignore', detached: false });
  return child;
}
async function connect() {
  let targets = null;
  const base = CDP_URL || `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 60 && !targets; i++) { try { targets = await (await fetch(`${base}/json`)).json(); } catch { await sleep(500); } }
  if (!targets) throw new Error('Chrome did not answer at ' + base);
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pending = new Map(); const listeners = [];
  let closed = false;
  const fail = (why) => { closed = true; for (const res of pending.values()) res({ error: { message: why } }); pending.clear(); };
  ws.onclose = () => fail('socket closed'); ws.onerror = () => fail('socket error');
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result || { error: d.error }); pending.delete(d.id); return; }
    listeners.forEach((fn) => fn(d));
  };
  const send = (method, params = {}) => closed ? Promise.resolve({ error: { message: 'socket closed' } }) : new Promise((res) => { const n = ++id; pending.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });
  await send('Network.enable'); await send('Page.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: '*.ticketmaster.com/api/ismds/event/*/facets*', requestStage: 'Response' }, { urlPattern: '*.ticketmaster.ca/api/ismds/event/*/facets*', requestStage: 'Response' }] });
  return { send, on: (fn) => listeners.push(fn), off: (fn) => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }, close: () => ws.close(), closed: () => closed };
}

async function checkEvent(cdp, ev) {
  let body = null, facetsUrl = null;
  const want = new RegExp('/event/' + ev.id + '/facets\\?.*by=inventorytypes%20offertypes', 'i');
  const seen = async (d) => {
    if (d.method !== 'Fetch.requestPaused') return;
    const p = d.params;
    if (p.responseStatusCode && p.request.method === 'GET' && want.test(p.request.url) && !body) {
      facetsUrl = p.request.url;
      const r = await cdp.send('Fetch.getResponseBody', { requestId: p.requestId });
      if (r && r.body) body = r.base64Encoded ? Buffer.from(r.body, 'base64').toString('utf8') : r.body;
    }
    cdp.send('Fetch.continueRequest', { requestId: p.requestId });
  };
  cdp.on(seen);
  const t0 = Date.now();
  try {
    await cdp.send('Page.navigate', { url: ev.url });
    while (Date.now() - t0 < PAGE_WAIT_MS && !body) await sleep(250);
  } finally { cdp.off(seen); }
  if (!body && facetsUrl) {
    const r = await cdp.send('Runtime.evaluate', { expression: `fetch(${JSON.stringify(facetsUrl)}, { headers: { accept: 'application/json' } }).then((r) => r.text().then((t) => r.status + ' ' + t)).catch((e) => 'ERR ' + e)`, awaitPromise: true, returnByValue: true });
    const text = (r.result && r.result.value) || '';
    if (text.slice(0, 3) === '200') body = text.slice(4); else return { status: 'unknown', note: 'facets ' + text.slice(0, 80) };
  }
  if (!body) {
    const r = await cdp.send('Runtime.evaluate', { expression: '(document.body && document.body.innerText || "").replace(/\\s+/g, " ").slice(0, 60000)', returnByValue: true });
    const text = (r.result && r.result.value) || '';
    const prices = (re) => [...text.matchAll(re)].map((m) => Number(m[1].replace(/,/g, '')));
    const std = prices(/(?:Standard Admission|Official Platinum|General Admission)[^$]{0,80}?\$([\d,]+(?:\.\d+)?)/g);
    const rs = prices(/Verified Resale[^$]{0,80}?\$([\d,]+(?:\.\d+)?)/g);
    if (std.length) return { status: 'available', primary: null, resale: 0, fromPrimary: Math.min(...std), note: `${std.length} box-office listed on the page, no count` };
    if (rs.length) return { status: 'soldout', primary: 0, resale: 0, fromResale: Math.min(...rs), note: `${rs.length} resale listed on the page` };
    if (/tickets are sold out now|sold out/i.test(text)) return { status: 'soldout', primary: 0, resale: 0, note: 'page says sold out' };
    if (/on sale (soon|starts)|presale/i.test(text) && !/find tickets|standard admission|verified resale/i.test(text)) return { status: 'presale', note: 'page says not on sale yet' };
    return { status: 'unknown', note: 'no inventory call' };
  }
  let j; try { j = JSON.parse(body); } catch { return { status: 'unknown', note: 'facets unparsable' }; }
  const facets = j.facets || [];
  const sum = (type) => facets.filter((f) => (f.inventoryTypes || []).includes(type)).reduce((n, f) => n + (f.count || 0), 0);
  const primary = sum('primary'), resale = sum('resale');
  const price = (type) => facets.filter((f) => (f.inventoryTypes || []).includes(type)).flatMap((f) => f.listPriceRange || []).reduce((m, p) => (m == null || p.min < m ? p.min : m), null);
  if (primary === 0 && resale === 0) {
    let text = '';
    for (let i = 0; i < 3 && !/Verified Resale Ticket|Standard Admission|sold out/i.test(text); i++) {
      await sleep(2500);
      const r = await cdp.send('Runtime.evaluate', { expression: '(document.body && document.body.innerText || "").replace(/\\s+/g, " ").slice(0, 60000)', returnByValue: true });
      text = (r.result && r.result.value) || '';
    }
    const prices = (re) => [...text.matchAll(re)].map((m) => Number(m[1].replace(/,/g, '')));
    const std = prices(/(?:Standard Admission|Official Platinum|General Admission)[^$]{0,80}?\$([\d,]+(?:\.\d+)?)/g);
    const rs = prices(/Verified Resale[^$]{0,80}?\$([\d,]+(?:\.\d+)?)/g);
    if (std.length) return { status: 'available', primary: null, resale: 0, fromPrimary: Math.min(...std), note: `${std.length} box-office listed on the page, no count` };
    if (rs.length) return { status: 'soldout', primary: 0, resale: 0, fromResale: Math.min(...rs), note: `${rs.length} resale listed on the page` };
    if (/tickets are sold out now|sold out/i.test(text)) return { status: 'soldout', primary: 0, resale: 0, note: 'page says sold out' };
  }
  return { status: primary > 0 ? 'available' : resale > 0 ? 'soldout' : 'none', primary, resale, fromPrimary: price('primary'), fromResale: price('resale') };
}

async function checkTicketWeb(ev) {
  const res = await fetch(ev.url, { headers: { 'user-agent': UA, accept: 'text/html' }, redirect: 'follow' });
  if (!res.ok) return { status: 'unknown', note: `HTTP ${res.status}` };
  return readTicketWeb(await res.text());
}

async function listFeedEvents() {
  const out = new Map();
  const today = new Date().toISOString().slice(0, 10), last = new Date(Date.now() + FEED_DAYS * 864e5).toISOString().slice(0, 10), far = new Date(Date.now() + FAR_DAYS * 864e5).toISOString().slice(0, 10);
  const awayFound = [];
  for (const site of FEEDS) {
    const host = new URL(site).host;
    const city = await siteCity(site);
    const farVenues = new Set(city ? Object.entries(city.venues || {}).filter(([, v]) => v.tm && /^(tm|ticketweb)$/.test(v.soldOut || '')).map(([label]) => label) : []);
    try {
      const r = await fetch(site + 'events.json', { cache: 'no-store', signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const feed = await r.json();
      let n = 0;
      for (const e of feed.events || []) {
        if (!e.url || !e.date || e.date < today || e.date > (farVenues.has(e.venue) ? far : last) || SKIP.test(e.title || '')) continue;
        const m = e.url.match(/(?:ticketmaster|livenation)\.[a-z.]+\/.*\/event\/([0-9A-F]{16})/i), twId = ticketWebId(e.url);
        const id = m ? m[1].toUpperCase() : twId ? 'TW' + twId : null;
        if (!id || out.has(id)) continue;
        out.set(id, { id, url: e.url, name: e.title || '', date: e.date, venue: e.venue || '', status: 'onsale', onsale: true }); n++;
      }
      console.log(`${site} ${n} events`);
    } catch (err) { console.warn(site, 'feed not read:', err.message); listFailed = true; }
    if (!AWAY_SITES.has(host)) continue;
    if (!KEY || !city) { console.warn(site, 'away games not listed:', !KEY ? 'no TICKETMASTER_API_KEY' : 'city.js not read'); listFailed = true; continue; }
    try {
      const r = await fetch(site + 'teams.json', { cache: 'no-store', signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const teams = (await r.json()).teams || {};
      const clubs = Object.fromEntries((city.teams || []).filter((t) => t.club).map((t) => [t.slug, t.club]));
      const ours = new Set(Object.values(city.venues || {}).filter((v) => v.tm).map((v) => v.tm.id));
      const found = await listAwayGames({ clubs, teams, ours, site: host });
      console.log(`${site} ${found.length} away games`);
      awayFound.push(...found);
    } catch (err) { console.warn(site, 'away games not listed:', err.message); listFailed = true; }
  }
  if (process.env.SOLDOUT_SKIP_URL) {
    try {
      const theirs = (await (await fetch(process.env.SOLDOUT_SKIP_URL, { cache: 'no-store', signal: AbortSignal.timeout(30000) })).json()).events || {};
      let n = 0; for (const id of Object.keys(theirs)) if (out.delete(id)) n++;
      console.log(`${n} events left to ${process.env.SOLDOUT_SKIP_URL}`);
    } catch (err) { console.warn('skip list not read:', err.message); }
  }
  for (const a of awayFound) {
    const e = out.get(a.id);
    if (!e) { out.set(a.id, a); continue; }
    e.for = (e.for || []).concat(a.for);
    if (!e.away) Object.assign(e, { away: true, club: a.club });
  }
  return [...out.values()];
}

async function siteCity(site) {
  try {
    const r = await fetch(site + 'city.js', { cache: 'no-store', signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const ctx = vm.createContext({});
    vm.runInContext(await r.text(), ctx, { timeout: 5000 });
    return ctx.LQACity || null;
  } catch (err) { console.warn(site, 'city.js not read:', err.message); return null; }
}

const feedEvents = FEEDS.length ? await listFeedEvents() : null;
const home = feedEvents ? feedEvents.filter((e) => !/^TW/.test(e.id)) : await listEvents(), tw = feedEvents ? feedEvents.filter((e) => /^TW/.test(e.id)) : await listEvents(TICKETWEB, (url) => { const id = ticketWebId(url); return id && 'TW' + id; }), away = feedEvents ? [] : await listAwayGames();
const events = home.concat(tw, away.filter((a) => !home.some((h) => h.id === a.id)));
if (process.argv.includes('--list')) {
  for (const e of events) console.log(`${e.id.padEnd(18)} ${e.date}  ${e.away ? 'AWAY ' + e.club.padEnd(9) : 'home '.padEnd(14)} ${e.onsale ? 'onsale ' : (e.status || '?').padEnd(7)} ${e.name.slice(0, 50).padEnd(50)} ${e.venue}`);
  process.exit(0);
}
const onlyAway = process.argv.includes('--away'), onlyTw = process.argv.includes('--ticketweb');
const isTw = (e) => /^TW\d+$/.test(e.id);
const todo = onlyTw ? [] : events.filter((e) => e.onsale && !isTw(e) && (!onlyAway || e.away)).slice(0, limit || undefined);
const todoTw = onlyAway ? [] : events.filter((e) => e.onsale && isTw(e));
console.log(`${home.length} events at ${VENUES.length} venues + ${tw.length} at ${TICKETWEB.length} TicketWeb room${TICKETWEB.length === 1 ? '' : 's'} + ${events.filter((e) => e.away).length} away games, ${events.filter((e) => e.onsale).length} on sale, checking ${todo.length} in the browser and ${todoTw.length} by fetch`);
const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')).events || {} : {};
const asked = (e) => (prev[e.id] && (prev[e.id].tried || prev[e.id].checked)) || '';
if (feedEvents) todo.sort((a, b) => asked(a).localeCompare(asked(b)) || a.date.localeCompare(b.date));
const results = {};
function awayTag(ev) { return ev.away ? { club: ev.club, away: true, ...(ev.for ? { for: ev.for } : {}) } : {}; }
function record(ev, res, t0) {
  const last = prev[ev.id];
  if (/^(none|unknown)$/.test(res.status) && last && /^(available|soldout)$/.test(last.status)) {
    res = { ...last, note: `kept from ${last.checked.slice(0, 10)}: this run ${res.status}${res.note ? ' (' + res.note + ')' : ''}` };
    results[ev.id] = { ...res, name: ev.name, date: ev.date, venue: ev.venue, ...awayTag(ev), ...(feedEvents ? { tried: new Date().toISOString() } : {}) };
  } else {
    results[ev.id] = { ...res, name: ev.name, date: ev.date, venue: ev.venue, ...awayTag(ev), checked: new Date().toISOString() };
  }
  console.log(`${ev.date}  ${ev.name.slice(0, 44).padEnd(44)}  ${res.status.padEnd(9)} primary ${String(res.primary ?? '-').padStart(5)}  resale ${String(res.resale ?? '-').padStart(5)}  ${res.note || ''}  (${Date.now() - t0}ms)`);
}
if (feedEvents) todoTw.sort((a, b) => asked(a).localeCompare(asked(b)) || a.date.localeCompare(b.date));
let twRefused = 0;
for (const ev of todoTw) {
  if (twRefused >= 5) { console.log('TicketWeb is refusing — the rest of its pages keep their last answers and go first next run'); break; }
  const t0 = Date.now();
  let res;
  try { res = await checkTicketWeb(ev); } catch (e) { res = { status: 'unknown', note: String(e).slice(0, 80) }; }
  twRefused = /^HTTP 4(03|29)/.test(res.note || '') ? twRefused + 1 : 0;
  if (twRefused && feedEvents) continue;
  record(ev, res, t0);
  await sleep(feedEvents ? 1500 : 400);
}
const EVENT_TIMEOUT_MS = 90000;
const giveUp = (ms) => new Promise((r) => setTimeout(r, ms).unref());
const chrome = todo.length && !CDP_URL ? launchChrome() : null;
let budgetHit = false;
let aborted = false;
try {
  const cdp = todo.length ? await connect() : null;
  let stalls = 0;
  const runStart = Date.now();
  for (const ev of todo) {
    if (BUDGET_MS && Date.now() - runStart > BUDGET_MS) { budgetHit = true; console.log(`budget of ${BUDGET_MS / 60000} min used after ${Object.keys(results).length} events — the rest keep their last answers and go first next run`); break; }
    const t0 = Date.now();
    let res;
    try { res = await Promise.race([checkEvent(cdp, ev), giveUp(EVENT_TIMEOUT_MS).then(() => ({ status: 'unknown', note: `no answer in ${EVENT_TIMEOUT_MS / 1000} s`, stalled: true }))]); } catch (e) { res = { status: 'unknown', note: String(e).slice(0, 80) }; }
    stalls = res.stalled ? stalls + 1 : 0; delete res.stalled;
    record(ev, res, t0);
    if (cdp.closed() || stalls >= 3) { aborted = true; console.log(`browser ${cdp.closed() ? 'connection lost' : 'not answering'} after ${ev.date} ${ev.name.slice(0, 40)} — giving up the rest of this run; the last run's answers stand for it`); break; }
  }
  if (cdp) cdp.close();
} finally {
  if (chrome) chrome.kill();
}
for (const ev of events) if (!ev.onsale) results[ev.id] = { status: 'presale', name: ev.name, date: ev.date, venue: ev.venue, ...awayTag(ev), checked: new Date().toISOString() };
if (listFailed) console.log('a Discovery list read failed — the events it could not list keep the last run\'s answers');
if (limit || onlyAway || onlyTw || aborted || listFailed || budgetHit || feedEvents) {
  const today = new Date().toISOString().slice(0, 10);
  for (const k of Object.keys(prev)) if (!results[k] && !(feedEvents && prev[k].date && prev[k].date < today)) results[k] = prev[k];
}
fs.writeFileSync(OUT, JSON.stringify({ generated: new Date().toISOString(), _: 'scripts/soldout-check.mjs (a local run — Ticketmaster inventory as a real Chrome sees it, TicketWeb pages (TW… keys, the Crocodile) by plain fetch; committed by scripts/soldout-run.sh). status: available = box-office tickets on sale; soldout = only resale left; none = the inventory call and the page both showed nothing (not treated as sold out); presale = public sale not started; unknown = the page gave no answer; a none/unknown run keeps the last real answer, its own checked time, note says so.', events: results }, null, 1) + '\n');
const tally = {}; for (const r of Object.values(results)) tally[r.status] = (tally[r.status] || 0) + 1;
console.log('wrote', path.relative(ROOT, OUT), JSON.stringify(tally));
