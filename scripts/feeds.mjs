
const decode = (s) => String(s || '')
  .replace(/&#8211;/g, '–').replace(/&#8217;/g, '’').replace(/&#8216;/g, '‘').replace(/&#8220;/g, '“').replace(/&#8221;/g, '”')
  .replace(/&#038;|&amp;/g, '&').replace(/&#039;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&([A-Za-z]+);/g, (m, n) => LATIN[n] || m)
  .replace(/\s+/g, ' ').trim();
const LATIN = { aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü', Uuml: 'Ü', iquest: '¿', iexcl: '¡', ccedil: 'ç', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…' };

const TRIBE_TYPE = [
  [/sport|game|match/i, 'sports'],
  [/film|movie|cinema/i, 'movie'],
  [/comedy|theat|dance|ballet|opera|musical|drama|storytell|humanities|lecture|talk|science|gallery|art\b|arts\b/i, 'arts'],
  [/music|jazz|concert|rock|country|folk|blues|bluegrass|world|band|singer|open mic/i, 'concert'],
  [/fair|festival|market|community|family|fundrais|food|drink|party|holiday/i, 'community'],
];
export function tribeType(categories, allowed) {
  const names = (categories || []).map((c) => decode(c.name || c)).join(' | ');
  for (const [re, type] of TRIBE_TYPE) {
    if (!re.test(names)) continue;
    if (type === 'movie' && allowed && !allowed.has('movie')) return allowed.has('arts') ? 'arts' : null;
    if (!allowed || allowed.has(type)) return type;
  }
  return null;
}

export function mapTribeEvents(rows, venueLabel, opts = {}) {
  const { drop, maxRepeat = 8, types, defaultType, rooms, label = venueLabel || 'feed' } = opts;
  const allowed = types ? new Set(types) : null;
  const rowVenue = (e) => { const v = Array.isArray(e.venue) ? e.venue[0] : e.venue; return decode(v?.venue || v?.name || ''); };
  const list = (Array.isArray(rows) ? rows : rows?.events || []).filter((e) => e && e.title && e.start_date && e.status !== 'draft' && !e.hide_from_listings)
    .filter((e) => !rooms || rooms.test(rowVenue(e)));
  const dates = new Map();
  for (const e of list) { const t = decode(e.title); if (!dates.has(t)) dates.set(t, new Set()); dates.get(t).add(e.start_date.slice(0, 10)); }
  const out = [];
  let daily = 0;
  for (const e of list) {
    const title = decode(e.title);
    if (drop && drop.test(title)) continue;
    if (dates.get(title).size > maxRepeat) { daily++; continue; }
    const [date, clock] = e.start_date.split(' ');
    const ev = { venue: venueLabel || rowVenue(e), title, date, time: e.all_day || !clock ? '' : clock.slice(0, 5), url: e.website || e.url || '' };
    const type = tribeType(e.categories, allowed) || defaultType;
    if (type) ev.type = type;
    out.push(ev);
  }
  if (daily) console.log(`${label}: ${daily} daily rows (hours, exhibitions) left out`);
  return out;
}

async function fetchTribe(url, ua, label, opts) {
  const today = new Date().toISOString().slice(0, 10);
  const all = [];
  for (let page = 1; page <= 20; page++) {
    const u = new URL(url);
    u.searchParams.set('per_page', '50'); u.searchParams.set('page', String(page)); u.searchParams.set('start_date', today);
    let data;
    if (opts.feed?.chrome) {
      const text = (await chromeFetch([u.href], label)).get(u.href);
      if (text == null) break;
      data = JSON.parse(text);
    } else {
      const res = await fetch(u, { headers: { 'User-Agent': ua, Accept: 'application/json' } });
      if (!res.ok) { if (page === 1 || res.status !== 400) console.error(`${label} page ${page} HTTP ${res.status}`); break; }
      data = await res.json();
    }
    all.push(...(data.events || []));
    if (page >= (data.total_pages || 1)) break;
  }
  const evs = mapTribeEvents(all, opts.venue, { ...opts, label });
  console.log(`${label} (Events Calendar): ${evs.length} events from ${all.length} rows`);
  return evs;
}

export function parseIcs(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const out = [];
  let cur = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { cur = {}; continue; }
    if (line === 'END:VEVENT') { if (cur) out.push(cur); cur = null; continue; }
    if (!cur) continue;
    const i = line.indexOf(':');
    if (i < 0) continue;
    const [name, ...params] = line.slice(0, i).split(';');
    const value = line.slice(i + 1).replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
    cur[name] = { value, params: Object.fromEntries(params.map((q) => q.split('='))) };
  }
  return out;
}

export function icsToTribeRows(text) {
  return parseIcs(text).map((v) => {
    const dt = v.DTSTART;
    if (!v.SUMMARY || !dt) return null;
    const m = dt.value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/);
    if (!m) return null;
    const allDay = dt.params.VALUE === 'DATE' || !m[4];
    return {
      title: decode(v.SUMMARY.value), start_date: `${m[1]}-${m[2]}-${m[3]} ${allDay ? '00:00' : `${m[4]}:${m[5]}`}:00`,
      all_day: allDay, status: 'publish', url: (v.URL || {}).value || '',
      venue: { venue: decode(((v.LOCATION || {}).value || '').split(',')[0]) },
      categories: ((v.CATEGORIES || {}).value || '').split(',').map((n) => n.trim()).filter(Boolean).map((name) => ({ name })),
      uid: (v.UID || {}).value || '',
    };
  }).filter(Boolean);
}

const ICS_PAGE = 30;
const addDays = (ymd, n) => { const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const nextMonth = (ymd) => { const d = new Date(`${ymd.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 10); };
async function fetchIcs(url, ua, label, opts) {
  const today = new Date().toISOString().slice(0, 10);
  const until = nextMonth(addDays(today, 365));
  const rows = [];
  const seen = new Set();
  let bar = today;
  for (let call = 1; call <= 30 && bar < until; call++) {
    const u = new URL(url);
    u.searchParams.set('ical', '1'); u.searchParams.set('tribe-bar-date', bar);
    let text;
    if (opts.feed?.chrome) { text = (await chromeFetch([u.href], label)).get(u.href); if (text == null) break; }
    else {
      const res = await fetch(u, { headers: { 'User-Agent': ua, Accept: 'text/calendar,*/*' } });
      if (!res.ok) { console.error(`${label} from ${bar} HTTP ${res.status}`); break; }
      text = await res.text();
    }
    const batch = icsToTribeRows(text).filter((r) => r.start_date >= today);
    let last = bar;
    for (const r of batch) {
      const k = r.uid || `${r.title}|${r.start_date}`;
      if (seen.has(k)) continue;
      seen.add(k); rows.push(r);
      if (r.start_date.slice(0, 10) > last) last = r.start_date.slice(0, 10);
    }
    bar = batch.length >= ICS_PAGE && last > bar ? addDays(last, 1) : nextMonth(bar);
  }
  const evs = mapTribeEvents(rows, opts.venue, { ...opts, label });
  console.log(`${label} (iCal): ${evs.length} events from ${rows.length} rows`);
  return evs;
}

const strip = (str) => String(str || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const ES_MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export function spanishDates(text, today = new Date().toISOString().slice(0, 10)) {
  const out = [];
  for (const m of strip(text).matchAll(/(\d{1,2})\s+de\s+([a-z]+)(?:\s+del?\s+(\d{4}))?/g)) {
    const mo = ES_MONTHS.indexOf(m[2]); if (mo < 0) continue;
    let y = m[3] ? Number(m[3]) : Number(today.slice(0, 4));
    const iso = (yy) => `${yy}-${String(mo + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    if (!m[3] && iso(y) < new Date(Date.parse(today + 'T12:00:00Z') - 31 * 86400e3).toISOString().slice(0, 10)) y++;
    out.push(iso(y));
  }
  if (out.length === 2 && out[0] < out[1] && /\bal\b/.test(strip(text))) {
    const days = []; for (let t = Date.parse(out[0] + 'T12:00:00Z'); t <= Date.parse(out[1] + 'T12:00:00Z'); t += 86400e3) days.push(new Date(t).toISOString().slice(0, 10));
    return days.length <= 14 ? days : [out[0]];
  }
  return out.slice(0, 1);
}
const TUS_TYPE = [[/deporte|lucha|box\b|futbol|beisbol/i, 'sports'], [/concierto|musica|festival de rock/i, 'concert'], [/teatro|ballet|danza|comedia|stand ?up|monolog|opera|circo|magia/i, 'arts'], [/infantil|familiar|feria|expo\b|festival/i, 'community']];
export function parseTusboletosList(html, { cities, base = 'https://www.tusboletos.mx' } = {}) {
  const pick = (c, re) => { const m = re.exec(c); return m ? decode(m[1]) : ''; };
  const out = [];
  for (const c of String(html || '').split('<div class="thumbnail">').slice(1)) {
    const city = pick(c, /<b>([^<]*)<\/b>/);
    const town = cities ? cities.find((t) => t.match.test(city)) : { suffix: '' };
    if (!town) continue;
    const href = pick(c, /href="(\/evento\/[^"]+)"/);
    if (!href) continue;
    let title = pick(c, /<h4>([^<]*)<\/h4>/).replace(/\s*[-–]\s*[^-–]*$/, (m) => strip(m).includes(strip(city.split(',')[0]).slice(0, 5)) ? '' : m);
    title = title.replace(/^[“"]\s*(.*?)\s*[”"]$/, '$1').trim();
    out.push({ title, city, room: pick(c, /fa-map-marker"><\/i>&nbsp;\s*([^<]*)<\/p>/) + (town.suffix || ''), dateText: pick(c, /fa-calendar"><\/i>&nbsp;\s*([^<]*)<\/p>/), tag: pick(c, /fa-tag"><\/i>&nbsp;\s*([^<]*)<\/p>/), href: new URL(href, base).href });
  }
  return out;
}
export function tusboletosTimes(html) {
  const m = /fa-clock-o"><\/i><\/span>&nbsp;\s*([^<]*)</.exec(String(html || ''));
  if (!m) return [];
  const out = [];
  for (const t of m[1].matchAll(/(\d{1,2})(?::(\d{2}))?\s*([AP])\.?\s*M\b/gi)) {
    let h = Number(t[1]) % 12; if (/p/i.test(t[3])) h += 12;
    out.push(`${String(h).padStart(2, '0')}:${t[2] || '00'}`);
  }
  return out;
}
const listCache = new Map();
async function fetchText(url, ua) {
  const res = await fetch(url, { headers: { 'User-Agent': ua, Accept: 'text/html,*/*' }, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return decodeBody(await res.arrayBuffer(), res.headers.get('content-type') || '');
}
export function decodeBody(buf, contentType = '') {
  const head = new TextDecoder('latin1').decode(buf.slice(0, 4096));
  const m = /charset=["']?([\w-]+)/i.exec(contentType) || /<meta[^>]+charset=["']?([\w-]+)/i.exec(head);
  const cs = m ? m[1].toLowerCase() : 'utf-8';
  return new TextDecoder(/iso-8859|windows-125|latin/.test(cs) ? 'windows-1252' : 'utf-8').decode(buf);
}
async function fetchTusboletos(url, ua, label, opts) {
  const { feed = {}, venue, types } = opts;
  if (!listCache.has(url)) listCache.set(url, fetchText(url, ua));
  const cards = parseTusboletosList(await listCache.get(url), { cities: feed.cities });
  const allowed = types ? new Set(types) : null;
  const out = [];
  let pages = 0;
  for (const c of cards) {
    const dates = spanishDates(c.dateText);
    if (!dates.length) { console.error(`${label}: no date in "${c.dateText}" (${c.title})`); continue; }
    let times = [];
    try { await new Promise((r) => setTimeout(r, 250)); times = tusboletosTimes(await fetchText(c.href, ua)); pages++; }
    catch (err) { console.error(`${label}: ${c.href} ${err.message} — listed without a time`); }
    const type = (TUS_TYPE.find(([re]) => re.test(strip(c.tag))) || [])[1];
    for (const date of dates) for (const time of (times.length ? times : [''])) {
      const ev = { venue: venue || c.room, title: c.title, date, time, url: c.href };
      if (type && (!allowed || allowed.has(type))) ev.type = type;
      out.push(ev);
    }
  }
  console.log(`${label} (TusBoletos): ${out.length} listings from ${cards.length} cards, ${pages} event pages`);
  return out;
}

export function parseJsonLdEvents(html, { venue, at, types, weekly } = {}) {
  const allowed = types ? new Set(types) : null;
  const out = [];
  for (const m of String(html || '').matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
    let j; try { j = JSON.parse(m[1]); } catch { continue; }
    const items = Array.isArray(j) ? j : j && j['@graph'] ? j['@graph'] : [j];
    for (const o of items) {
      if (!o || !/Event|Festival/.test(String(o['@type']))) continue;
      const loc = typeof o.location === 'object' ? o.location?.name : o.location;
      if (at && !at.test(loc || '')) continue;
      const sd = String(o.startDate || '');
      if (!/^\d{4}-\d{2}-\d{2}/.test(sd)) continue;
      const offers = (Array.isArray(o.offers) ? o.offers : o.offers ? [o.offers] : []).flatMap((x) => (Array.isArray(x?.offers) ? x.offers : [x]));
      const ev = { venue: venue || decode(loc) || '', title: decode(o.name), date: sd.slice(0, 10), time: /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(sd) ? sd.slice(11, 16) : '', url: String(o.url || offers.find((x) => x?.url)?.url || '') };
      if (offers.length && offers.every((x) => /SoldOut/i.test(String(x.availability || '')))) ev.soldOut = true;
      const st = String(o.eventStatus || '');
      if (/Cancelled/i.test(st)) ev.status = 'cancelled'; else if (/Postponed|Rescheduled/i.test(st)) ev.status = 'postponed';
      if (o.offers && allowed) { }
      out.push(ev);
      const end = String(o.endDate || '').slice(0, 10);
      if (weekly && /^\d{4}-\d{2}-\d{2}$/.test(end)) {
        for (let d = new Date(ev.date + 'T00:00:00Z'); ;) {
          d = new Date(d.getTime() + 7 * 864e5);
          const day = d.toISOString().slice(0, 10);
          if (day > end) break;
          out.push({ ...ev, date: day });
        }
      }
    }
  }
  return out;
}
async function fetchJsonLd(url, ua, label, opts) {
  const html = await fetchText(url, ua);
  const drop = opts.drop || opts.feed?.drop;
  const type = opts.feed?.type || opts.defaultType;
  const evs = parseJsonLdEvents(html, { venue: opts.venue, at: opts.feed?.at, types: opts.types, weekly: opts.feed?.weekly }).filter((e) => !drop || !drop.test(e.title)).map((e) => (e.type || !type ? e : { ...e, type }));
  console.log(`${label} (schema.org events): ${evs.length} events`);
  return evs;
}

const TK_MONTHS = { ene: 0, jan: 0, feb: 1, mar: 2, abr: 3, apr: 3, may: 4, jun: 5, jul: 6, ago: 7, aug: 7, sep: 8, set: 8, oct: 9, nov: 10, dic: 11, dec: 11 };
const tkIso = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
export function ticketeraDates(text, today = new Date().toISOString().slice(0, 10)) {
  const toks = [];
  let mo = null;
  for (const m of strip(text).matchAll(/(?:([a-z]{3})[a-z]*\.?\s+)?\b(\d{1,2})\b(?:\s*,\s*(\d{4}))?/g)) {
    if (m[1] !== undefined) { if (!(m[1] in TK_MONTHS)) continue; mo = TK_MONTHS[m[1]]; }
    if (mo === null) continue;
    toks.push({ mo, day: Number(m[2]), year: m[3] ? Number(m[3]) : null });
  }
  if (!toks.length) return [];
  const [a, b = a] = [toks[0], toks[toks.length - 1]];
  if (b.year === null) {
    b.year = Number(today.slice(0, 4));
    if (tkIso(b.year, b.mo, b.day) < new Date(Date.parse(today + 'T12:00:00Z') - 31 * 86400e3).toISOString().slice(0, 10)) b.year++;
  }
  if (a.year === null) a.year = a.mo > b.mo ? b.year - 1 : b.year;
  const start = tkIso(a.year, a.mo, a.day), end = tkIso(b.year, b.mo, b.day);
  return end >= start ? [start, end] : [start, start];
}
export function parseTicketeraList(html, base = 'https://www.ticketera.com') {
  const pick = (c, re) => { const m = re.exec(c); return m ? decode(m[1]) : ''; };
  const out = [];
  for (const c of String(html || '').split(/<div class="eventItem/).slice(1)) {
    if (/v-html=|v-text=/.test(c.slice(0, 400))) continue;
    const href = pick(c, /class="title[^"]*">\s*<a href="([^"]+)"/);
    if (!href) continue;
    const dateText = pick(c, /class="date">([\s\S]*?)<\/div>/).replace(/<[^>]+>/g, '');
    out.push({ title: pick(c, /class="title[^"]*">\s*<a href="[^"]+"[^>]*>([\s\S]*?)<\/a>/), room: pick(c, /class="location\s*">([\s\S]*?)<\/div>/), dateText: decode(dateText), href: new URL(href, base).href });
  }
  return out;
}
const tk24 = (h, m, ap) => { let hh = Number(h) % 12; if (/p/i.test(ap)) hh += 12; return `${String(hh).padStart(2, '0')}:${m || '00'}`; };
export function parseTicketeraDetail(html, start) {
  const h = String(html || '');
  const y0 = Number((start || '').slice(0, 4)) || new Date().getFullYear(), m0 = Number((start || '').slice(5, 7)) - 1;
  const showings = [];
  for (const row of h.split(/id="showing_\d+"/).slice(1)) {
    const cell = row;
    const md = /m-date__month">\s*([a-záé]+)\.?\s*<\/span><span class="m-date__day">\s*(\d{1,2})/i.exec(cell);
    const t = /class="time cell">\s*(\d{1,2})(?::(\d{2}))?\s*([AP])M/i.exec(cell);
    if (!md) continue;
    const mo = TK_MONTHS[strip(md[1]).slice(0, 3)];
    if (mo === undefined) continue;
    const y = start && mo < m0 ? y0 + 1 : y0;
    const s = { date: tkIso(y, mo, Number(md[2])), time: t ? tk24(t[1], t[2], t[3]) : '' };
    if (/agotado|sold\s*out/i.test(cell)) s.soldOut = true;
    showings.push(s);
  }
  const st = /sidebar_event_starts[\s\S]*?<span>\s*(\d{1,2})(?::(\d{2}))?\s*<span data-time="([ap])/i.exec(h);
  return { showings, time: st ? tk24(st[1], st[2], st[3]) : '' };
}
export function pageRoom(cards) {
  const n = new Map();
  for (const c of cards) if (c.room) n.set(c.room, (n.get(c.room) || 0) + 1);
  const top = [...n.entries()].sort((a, b) => b[1] - a[1])[0];
  return top && top[1] * 2 > cards.length ? top[0] : '';
}
const TK_CATEGORY = { conciertos: 'concert', deportes: 'sports', teatros: 'arts', familia: 'community', gastronomico: 'community', conferencias: 'community' };
const plainFetch = async (u) => {
  if (!u.startsWith('{')) return fetchText(u, '');
  const { url, data, json, headers = {} } = JSON.parse(u);
  const res = await fetch(url, json !== undefined
    ? { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(json), signal: AbortSignal.timeout(60000) }
    : { method: 'POST', headers, body: new URLSearchParams(data), signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
};
export const cffiArgs = (script, urls) => ['run', '--quiet', '--python', '>=3.12', '--with', 'curl_cffi>=0.7', script, ...urls];
const chromeCache = new Map();
let chromeChain = Promise.resolve();
export function chromeFetch(urls, label) {
  const p = chromeChain.then(() => chromeFetchNow(urls, label));
  chromeChain = p.catch(() => {});
  return p;
}
async function chromeFetchNow(urls, label) {
  const out = new Map();
  for (const u of urls) if (chromeCache.has(u)) out.set(u, chromeCache.get(u));
  const want = [...new Set(urls.filter((u) => !chromeCache.has(u)))];
  if (!want.length) return out;
  const { spawnSync } = await import('node:child_process');
  const script = new URL('./cffi-fetch.py', import.meta.url);
  const r = spawnSync('uv', cffiArgs(script.pathname, want), { encoding: 'utf8', maxBuffer: 256 << 20 });
  if (r.error || r.status !== 0) {
    console.error(`${label}: cffi-fetch.py did not run (${r.error ? r.error.message : `exit ${r.status}: ${(r.stderr || '').trim().slice(-300)}`}) — plain fetch instead, which the site may refuse`);
    globalThis[Symbol.for('here.events/recordFailure')]?.('cffi-fetch.py (Chrome-fingerprint fetch)', 'did not run');
    for (const u of want) { try { out.set(u, await plainFetch(u)); chromeCache.set(u, out.get(u)); } catch (err) { console.error(`${label}: ${u} ${err.message}`); } }
    return out;
  }
  for (const [u, v] of Object.entries(JSON.parse(r.stdout))) { if (typeof v === 'string') { out.set(u, v); chromeCache.set(u, v); } else { console.error(`${label}: ${u.startsWith('{') ? JSON.parse(u).url : u} ${v.error}`); const at = new URL(u.startsWith('{') ? JSON.parse(u).url : u); globalThis[Symbol.for('here.events/recordFailure')]?.(`${at.origin}${at.pathname} (Chrome-fingerprint fetch)`, v.error); } }
  return out;
}
async function fetchTicketera(url, ua, label, opts) {
  const { feed = {}, venue, types } = opts;
  const base = url.replace(/\/$/, '');
  const abs = (p) => new URL(p, base + '/').href;
  const pages = (feed.pages || ['/events']).map(abs);
  const catPages = Object.keys(TK_CATEGORY).map((c) => abs(`/events/category/${c}`));
  const html = await chromeFetch([...pages, ...catPages], label);
  const typeOf = new Map();
  for (const c of Object.keys(TK_CATEGORY)) for (const card of parseTicketeraList(html.get(abs(`/events/category/${c}`)) || '', base)) typeOf.set(card.href, TK_CATEGORY[c]);
  const cards = new Map();
  for (const p of pages) {
    const list = parseTicketeraList(html.get(p) || '', base);
    const room = pageRoom(list);
    for (const card of list) if (!cards.has(card.href)) cards.set(card.href, card.room || !room ? card : { ...card, room });
  }
  const allowed = types ? new Set(types) : null;
  const keep = [...cards.values()].filter((c) => (!feed.rooms || feed.rooms.test(c.room)) && !(feed.drop && feed.drop.test(c.title)));
  const details = await chromeFetch(keep.map((c) => c.href), label);
  const out = [];
  for (const c of keep) {
    let [start, end] = ticketeraDates(c.dateText);
    if (!start) { const d = spanishDates(c.dateText); if (d.length) [start, end] = [d[0], d[d.length - 1]]; }
    if (!start) { console.error(`${label}: no date in "${c.dateText}" (${c.title})`); continue; }
    const d = parseTicketeraDetail(details.get(c.href) || '', start);
    let shows = d.showings.filter((s) => s.date >= start && s.date <= end);
    if (!shows.length) {
      const days = [];
      for (let t = Date.parse(start + 'T12:00:00Z'); t <= Date.parse(end + 'T12:00:00Z'); t += 86400e3) days.push(new Date(t).toISOString().slice(0, 10));
      shows = (days.length <= 14 ? days : [start]).map((date) => ({ date, time: d.time }));
    }
    const type = typeOf.get(c.href);
    for (const s of shows) {
      const ev = { venue: venue || c.room, title: c.title, date: s.date, time: s.time, url: c.href };
      if (s.soldOut) ev.soldOut = true;
      if (type && (!allowed || allowed.has(type))) ev.type = type;
      out.push(ev);
    }
  }
  console.log(`${label} (Ticketera): ${out.length} listings from ${keep.length} events on ${pages.length} pages, ${details.size} event pages read`);
  return out;
}

const ICS_WALL = new Map();
function wallClock(ms, tz) {
  if (!ICS_WALL.has(tz)) ICS_WALL.set(tz, new Intl.DateTimeFormat('sv-SE', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
  return ICS_WALL.get(tz).format(new Date(ms)).replace(/‎/g, '').replace(',', '');
}
function zonedInstant(y, mo, d, h, mi, tz) {
  let ms = Date.UTC(y, mo - 1, d, h, mi);
  for (let i = 0; i < 2; i++) {
    const w = wallClock(ms, tz);
    const guess = Date.UTC(+w.slice(0, 4), +w.slice(5, 7) - 1, +w.slice(8, 10), +w.slice(11, 13), +w.slice(14, 16));
    ms -= guess - Date.UTC(y, mo - 1, d, h, mi);
  }
  return ms;
}
export function icsStart(dt, tz) {
  const m = String(dt.value || '').match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(?:\d{2})?(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, z] = m;
  if (dt.params.VALUE === 'DATE' || !h) return [`${y}-${mo}-${d}`, ''];
  if (z) { const w = wallClock(Date.UTC(+y, +mo - 1, +d, +h, +mi), tz); return [w.slice(0, 10), w.slice(11, 16)]; }
  if (dt.params.TZID && dt.params.TZID !== tz) { const w = wallClock(zonedInstant(+y, +mo, +d, +h, +mi, dt.params.TZID), tz); return [w.slice(0, 10), w.slice(11, 16)]; }
  return [`${y}-${mo}-${d}`, `${h}:${mi}`];
}
export function mapIcsFile(text, { venue, tz = 'UTC', rooms, drop, rename = [], type, types, defaultType, label = 'feed', today = '' } = {}) {
  const allowed = types ? new Set(types) : null;
  const out = [];
  const seen = new Set();
  for (const v of parseIcs(text)) {
    if (!v.SUMMARY || !v.DTSTART) continue;
    const where = decode((v.LOCATION || {}).value || '');
    if (rooms && !rooms.test(where)) continue;
    let title = decode(v.SUMMARY.value);
    for (const [re, to] of rename) title = title.replace(re, to);
    title = title.trim();
    if (!title || (drop && drop.test(title))) continue;
    const start = icsStart(v.DTSTART, tz);
    if (!start || start[0] < today) continue;
    const desc = (v.DESCRIPTION || {}).value || '';
    const tickets = /Tickets:\s*(https?:\/\/\S+)/i.exec(desc);
    const ev = { venue: venue || where, title, date: start[0], time: start[1], url: decode(tickets ? tickets[1] : (v.URL || {}).value || '') };
    const t = (type && (!allowed || allowed.has(type)) ? type : null) || tribeType(((v.CATEGORIES || {}).value || '').split(',').filter(Boolean), allowed) || defaultType;
    if (t) ev.type = t;
    const k = `${ev.venue}|${ev.title}|${ev.date}|${ev.time}`;
    if (seen.has(k)) continue;
    seen.add(k); out.push(ev);
  }
  return out;
}
async function fetchIcsFile(url, ua, label, opts) {
  const { feed = {} } = opts;
  const res = await fetch(url, { headers: { 'User-Agent': ua, Accept: 'text/calendar,*/*' } });
  if (!res.ok) { console.error(`${label} HTTP ${res.status}`); return []; }
  const text = await res.text();
  const evs = mapIcsFile(text, { ...opts, rename: feed.rename, type: feed.type, label, today: new Date().toISOString().slice(0, 10) });
  console.log(`${label} (iCal file): ${evs.length} events from ${(text.match(/BEGIN:VEVENT/g) || []).length} rows`);
  return evs;
}

export function eventLinks(html, match, base) {
  const out = [];
  const seen = new Set();
  for (const m of String(html || '').matchAll(/href=["']([^"']+)["']/g)) {
    let href = decode(m[1]);
    try { href = new URL(href, base).href; } catch { continue; }
    href = href.replace(/[?#].*$/, '');
    if (!match.test(href) || seen.has(href)) continue;
    seen.add(href); out.push(href);
  }
  return out;
}
async function fetchLinked(url, ua, label, opts) {
  const { feed = {}, venue, types, defaultType, drop } = opts;
  const match = feed.match || /eventbrite\.com\/e\//;
  const links = eventLinks(await fetchText(url, ua), match, url).slice(0, feed.max || 40);
  const out = [];
  let pages = 0;
  for (const link of links) {
    try {
      if (pages) await new Promise((r) => setTimeout(r, 400));
      const evs = parseJsonLdEvents(await fetchText(link, ua), { venue, at: feed.at, types, weekly: feed.weekly });
      pages++;
      for (const ev of evs) {
        if (drop && drop.test(ev.title)) continue;
        if (!ev.url) ev.url = link;
        const t = feed.type || defaultType;
        if (t && (!types || types.includes(t))) ev.type = t;
        out.push(ev);
      }
    } catch (err) { console.error(`${label}: ${link} ${err.message}`); }
  }
  console.log(`${label} (linked pages): ${out.length} events from ${pages} of ${links.length} ticket pages`);
  return out;
}

export function mapSquarespaceEvents(data, { venue, base = '', drop, type, types, label = 'feed', venues } = {}) {
  const tz = data?.website?.timeZone || 'UTC';
  const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const out = [];
  for (const it of data?.upcoming || data?.items || []) {
    if (!Number.isFinite(it.startDate)) continue;
    const title = decode(it.title || '');
    if (!title || (drop && drop.test(title))) continue;
    if (venues && !venues.test(decode(it.location?.addressTitle || ''))) continue;
    const [date, time] = fmt.format(new Date(it.startDate)).split(' ');
    const ev = { venue: venue || decode(it.location?.addressTitle || '') || label, title, date, time: time || '', url: it.fullUrl ? new URL(it.fullUrl, base || 'https://localhost/').href : base };
    if (type && (!types || types.includes(type))) ev.type = type;
    out.push(ev);
  }
  return out;
}
async function fetchSquarespace(url, ua, label, opts) {
  const { feed = {}, venue, types, defaultType, drop } = opts;
  const u = new URL(url); u.searchParams.set('format', 'json');
  const res = await fetch(u, { headers: { 'User-Agent': ua, Accept: 'application/json' } });
  if (!res.ok) { console.error(`${label} HTTP ${res.status}`); return []; }
  const evs = mapSquarespaceEvents(await res.json(), { venue, base: u.origin, drop: drop || feed.drop, type: feed.type || defaultType, types, label, venues: opts.venues || feed.venues });
  console.log(`${label} (Squarespace): ${evs.length} events`);
  return evs;
}

export function mapAegEvents(data, { venue, drop, type, types, venues } = {}) {
  const out = [];
  for (const e of data?.events || []) {
    if (e.private || e.active === false) continue;
    const place = decode(e.venue?.title || '');
    if (venues && !venues.test(place)) continue;
    const title = decode(e.title?.eventTitleText || e.title?.eventTitle || '');
    if (!title || (drop && drop.test(title))) continue;
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(String(e.eventDateTime || ''));
    if (!m) continue;
    const ev = { venue: venue || place, title, date: m[1], time: m[2], url: String(e.ticketing?.url || e.ticketing?.eventUrl || e.ticketing?.ticketURL || '') };
    const st = String(e.ticketing?.status || '');
    if (/cancel/i.test(st)) ev.status = 'cancelled'; else if (/postpone|reschedul/i.test(st)) ev.status = 'postponed';
    if (/sold out/i.test(st)) ev.soldOut = true;
    if (type && (!types || types.includes(type))) ev.type = type;
    out.push(ev);
  }
  return out;
}
async function fetchAeg(url, ua, label, opts) {
  const { feed = {}, venue, types, defaultType, drop } = opts;
  const res = await fetch(url, { headers: { 'User-Agent': ua, Accept: 'application/json' }, signal: AbortSignal.timeout(60000) });
  if (!res.ok) { console.error(`${label} HTTP ${res.status}`); return []; }
  const evs = mapAegEvents(await res.json(), { venue, drop: drop || feed.drop, type: feed.type || defaultType, types, venues: opts.venues || feed.venues });
  console.log(`${label} (AEG): ${evs.length} events`);
  return evs;
}

export function mapPlotListings(data, { venue, drop, type, types, label = 'feed' } = {}) {
  const out = [];
  for (const it of Array.isArray(data) ? data : data?.listings || []) {
    const title = decode(it.title || '');
    const d = /^(\d{4})(\d{2})(\d{2})$/.exec(String(it.day || ''));
    if (!title || !d || (drop && drop.test(title))) continue;
    const time = cardClock(String(it.startTime || ''));
    const start = Date.UTC(+d[1], +d[2] - 1, +d[3]);
    const e = /^(\d{4})(\d{2})(\d{2})$/.exec(String(it.endDay || ''));
    const end = e ? Date.UTC(+e[1], +e[2] - 1, +e[3]) : start;
    const url = String(it.permalink || it.url || it.ticket?.link || '');
    for (let t = start, n = 0; t <= end && n < 7; t += 86400e3, n++) {
      const ev = { venue: venue || decode(it.venue?.title || it.venue || '') || label, title, date: new Date(t).toISOString().slice(0, 10), time, url };
      if (type && (!types || types.includes(type))) ev.type = type;
      out.push(ev);
    }
  }
  return out;
}
async function fetchPlot(url, ua, label, opts) {
  const { feed = {}, venue, types, defaultType, drop } = opts;
  const res = await fetch(url, { headers: { 'User-Agent': ua, Accept: 'application/json' }, signal: AbortSignal.timeout(60000) });
  if (!res.ok) { console.error(`${label} HTTP ${res.status}`); return []; }
  const evs = mapPlotListings(await res.json(), { venue, drop: drop || feed.drop, type: feed.type || defaultType, types, label });
  console.log(`${label} (Plot): ${evs.length} events`);
  return evs;
}

const CARD_MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
export function cardDates(text, today = new Date()) {
  const t = decode(text);
  const iso = /\b(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2})|\b)/.exec(t);
  if (iso) return [{ date: iso[1], time: iso[2] || cardClock(t.slice(iso.index + iso[0].length)) || cardClock(t) }];
  let m = /(?<!\d\s{0,2})([A-Za-z]{3,9})\.?\s+(\d{1,2})(?![:\d])(?:\s*[-–]\s*(?:([A-Za-z]{3,9})\.?\s+)?(\d{1,2}))?(?:\s*,?\s*(\d{4}))?/.exec(t);
  let mon1, d1, mon2, d2, year;
  if (m && CARD_MONTHS[m[1].slice(0, 3).toLowerCase()]) { [mon1, d1, mon2, d2, year] = [m[1], m[2], m[3], m[4], m[5]]; }
  else {
    m = /(\d{1,2})\s+([A-Za-z]{3,9})\.?(?:\s+(\d{4}))?/.exec(t);
    if (!m || !CARD_MONTHS[m[2].slice(0, 3).toLowerCase()]) return [];
    [d1, mon1, year] = [m[1], m[2], m[3]];
  }
  const mo1 = CARD_MONTHS[mon1.slice(0, 3).toLowerCase()];
  const mo2 = mon2 ? CARD_MONTHS[mon2.slice(0, 3).toLowerCase()] : mo1;
  if (!mo1 || !mo2) return [];
  let y = year ? Number(year) : today.getUTCFullYear();
  if (!year) {
    const guess = Date.UTC(y, mo1 - 1, Number(d1)); const now = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
    if (guess < now - 31 * 86400e3) y += 1;
  }
  const rest = t.slice(m.index + m[0].length);
  const time = cardClock(rest) || cardClock(t);
  const start = Date.UTC(y, mo1 - 1, Number(d1));
  const end = d2 ? Date.UTC(y, mo2 - 1, Number(d2)) : start;
  const out = [];
  for (let d = start; d <= end && out.length < 7; d += 86400e3) out.push({ date: new Date(d).toISOString().slice(0, 10), time });
  return out;
}
export function cardClock(text) {
  const t = String(text || '');
  const to24 = (h, mm, ap) => `${String((Number(h) % 12) + (ap.toLowerCase() === 'p' ? 12 : 0)).padStart(2, '0')}:${mm || '00'}`;
  const range = /(\d{1,2})(?::(\d{2}))?\s*(?:([ap])\.?m\.?)?\s*[-–‑—]\s*(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b/i.exec(t);
  const single = /(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b/i.exec(t);
  if (range && (!single || range.index <= single.index)) {
    const [, h1, m1, ap1, h2, m2, ap2] = range;
    if (ap1) return to24(h1, m1, ap1);
    const end = to24(h2, m2, ap2); let start = to24(h1, m1, ap2);
    if (start > end) start = to24(h1, m1, ap2.toLowerCase() === 'p' ? 'a' : 'p');
    return start;
  }
  return single ? to24(single[1], single[2], single[3]) : '';
}
export function parseCards(html, { item, title, when, place, venue, drop, type, types, base = '', time: defaultTime = '', venues } = {}) {
  const out = [];
  for (const card of String(html || '').split(item).slice(1)) {
    const tm = title.exec(card); const wm = when.exec(card);
    if (!tm || !wm) continue;
    const name = decode(tm[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim(); const url = decode(tm[1]);
    if (!name || (drop && drop.test(name))) continue;
    const pm = place && place.exec(card);
    const placeName = pm ? decode(pm[1].replace(/<[^>]+>/g, ' ')) : '';
    if (venues && !venues.test(placeName)) continue;
    const room = venue || placeName;
    let href = url; try { href = new URL(url, base || 'https://localhost/').href; } catch { }
    for (const { date, time: clock } of cardDates(wm.slice(1).filter(Boolean).map((x) => x.replace(/<[^>]+>/g, ' ')).join(' '))) {
      const time = clock || defaultTime;
      const ev = { venue: room, title: name, date, time, url: href };
      if (type && (!types || types.includes(type))) ev.type = type;
      out.push(ev);
    }
  }
  return out;
}
async function fetchCards(url, ua, label, opts) {
  const { feed = {}, venue, types, defaultType, drop } = opts;
  const html = feed.chrome ? (await chromeFetch([url], label)).get(url) || '' : await fetchText(url, ua);
  const evs = parseCards(html, { item: feed.item, title: feed.title, when: feed.when, place: feed.place, venue, drop: drop || feed.drop, type: feed.type || defaultType, types, base: url, time: feed.time, venues: opts.venues || feed.venues || opts.rooms || feed.rooms });
  console.log(`${label} (cards): ${evs.length} events from ${Math.max(0, String(html).split(feed.item).length - 1)} cards`);
  return evs;
}

export function parseMecInit(html) {
  const m = /mecListView\(\s*\{([\s\S]*?)\}\s*\);/.exec(String(html || ''));
  if (!m) return null;
  const field = (k) => { const f = new RegExp(`\\b${k}:\\s*"([^"]*)"`).exec(m[1]); return f ? f[1] : ''; };
  const init = { id: field('id'), startDate: field('start_date'), endDate: field('end_date'), offset: Number(field('offset')) || 0, limit: Number(field('limit')) || 12, atts: field('atts'), ajaxUrl: field('ajax_url') };
  return init.atts ? init : null;
}
export function parseMecCards(html, today = new Date()) {
  const out = [];
  for (const card of String(html || '').split(/<article\b[^>]*\bmec-event-article\b/).slice(1)) {
    const t = /mec-event-title"[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(card);
    const d = /mec-start-date-label"[^>]*>([^<]+)</.exec(card);
    if (!t || !d) continue;
    let title = decode(t[2].replace(/<[^>]+>/g, ' '));
    const st = /\b(CANCELL?ED|POSTPONED)\b\.?$/i.exec(title);
    if (st) title = title.slice(0, st.index).replace(/[\s:–—-]+$/, '').trim();
    const tm = /mec-start-time"[^>]*>([^<]+)</.exec(card);
    const pl = /mec-venue-details"[^>]*>[\s\S]*?<span[^>]*>([^<]+)</.exec(card);
    const [first] = cardDates(decode(d[1]), today);
    if (!first) continue;
    const ev = { title, url: decode(t[1]), date: first.date, time: tm ? cardClock(decode(tm[1])) : '', place: pl ? decode(pl[1]) : '' };
    if (st) ev.status = /^cancel/i.test(st[1]) ? 'cancelled' : 'postponed';
    out.push(ev);
  }
  return out;
}
const mecCache = new Map();
async function fetchMec(url, ua, label, opts) {
  if (!mecCache.has(url)) mecCache.set(url, mecCards(url, ua, label));
  return mecRows(await mecCache.get(url), label, opts);
}
async function mecCards(url, ua, label) {
  const html = await fetchText(url, ua);
  const init = parseMecInit(html);
  const pages = [html];
  if (!init) console.error(`${label}: no Modern Events Calendar list on the page — first cards only`);
  let { endDate, offset } = init || {};
  for (let page = 0; init && page < 40; page++) {
    const body = `action=mec_list_load_more&mec_start_date=${encodeURIComponent(endDate)}&mec_offset=${offset}&apply_sf_date=0&${init.atts}`;
    const res = await fetch(init.ajaxUrl || new URL('/wp-admin/admin-ajax.php', url).href, { method: 'POST', headers: { 'User-Agent': ua, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', Accept: 'application/json, text/javascript, */*' }, body, signal: AbortSignal.timeout(60000) });
    if (!res.ok) { console.error(`${label} load more ${page + 1} HTTP ${res.status}`); break; }
    const data = await res.json();
    pages.push(data.html || '');
    if (!data.has_more_event || !data.end_date) break;
    if (data.end_date === endDate && Number(data.offset) === offset) break;
    endDate = data.end_date; offset = Number(data.offset) || 0;
  }
  return { cards: pages.flatMap((h) => parseMecCards(h)), pages: pages.length };
}
function mecRows({ cards, pages }, label, opts) {
  const { feed = {}, venue, types, defaultType, drop, venues = feed.venues || opts.rooms || feed.rooms } = opts;
  const evs = [];
  for (const c of cards) {
    if (venues && !venues.test(c.place)) continue;
    if (drop && drop.test(c.title)) continue;
    const ev = { venue: venue || c.place, title: c.title, date: c.date, time: c.time, url: c.url };
    if (c.status) ev.status = c.status;
    const type = feed.type || defaultType;
    if (type && (!types || types.includes(type))) ev.type = type;
    evs.push(ev);
  }
  console.log(`${label} (MEC): ${evs.length} events from ${cards.length} cards on ${pages} pages`);
  return evs;
}

const clock12 = (t) => { const m = /(\d{1,2}):(\d{2})\s*([AP])M/i.exec(t || ''); return m ? `${String((Number(m[1]) % 12) + (m[3].toUpperCase() === 'P' ? 12 : 0)).padStart(2, '0')}:${m[2]}` : ''; };
export function mapNpsEvents(data, { venue, drop, type, types, label = 'feed' } = {}) {
  const out = [];
  for (const it of data?.data || []) {
    const title = decode(it.title || '');
    if (!title || (drop && drop.test(title))) continue;
    const time = it.isallday === 'true' ? '' : clock12(it.times?.[0]?.timestart);
    const url = it.infourl || `https://www.nps.gov/planyourvisit/event-details.htm?id=${it.eventid || it.id}`;
    for (const date of it.dates || []) {
      const ev = { venue: venue || decode(it.location || '') || label, title, date, time, url };
      if (type && (!types || types.includes(type))) ev.type = type;
      out.push(ev);
    }
  }
  return out;
}
async function fetchNps(url, ua, label, opts) {
  const { feed = {}, venue, types, defaultType, drop } = opts;
  const u = new URL(url); if (!u.searchParams.get('api_key')) u.searchParams.set('api_key', process.env.NPS_API_KEY || 'DEMO_KEY');
  const res = await fetch(u, { headers: { 'User-Agent': ua, Accept: 'application/json' } });
  if (!res.ok) { console.error(`${label} HTTP ${res.status}`); return []; }
  const evs = mapNpsEvents(await res.json(), { venue, drop: drop || feed.drop, type: feed.type || defaultType, types, label });
  console.log(`${label} (NPS events): ${evs.length} events`);
  return evs;
}

export function mapLocalistEvents(data, { venue, drop, type, types, defaultType, label = 'feed' } = {}) {
  const allowed = types ? new Set(types) : null;
  const out = [];
  for (const { event: e } of data?.events || []) {
    if (!e) continue;
    const title = decode(e.title || '').replace(/\s+/g, ' ').trim();
    if (!title || (drop && drop.test(title))) continue;
    const url = e.ticket_url || e.localist_url || e.url || '';
    const t = (type && (!allowed || allowed.has(type)) ? type : null) || tribeType((e.filters?.event_types || []).map((x) => x.name), allowed) || defaultType;
    for (const { event_instance: inst } of e.event_instances || []) {
      const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(inst?.start || '');
      if (!m) continue;
      const ev = { venue: venue || decode(e.location_name || '') || label, title, date: m[1], time: inst.all_day ? '' : m[2], url };
      if (t) ev.type = t;
      out.push(ev);
    }
  }
  return out;
}
async function fetchLocalist(url, ua, label, opts) {
  const { feed = {}, venue, types, defaultType, drop } = opts;
  const out = [];
  let next = url;
  for (let page = 1; next && page <= (feed.pages || 5); page++) {
    const res = await fetch(next, { headers: { 'User-Agent': ua, Accept: 'application/json' } });
    if (!res.ok) { console.error(`${label} HTTP ${res.status}`); break; }
    const data = await res.json();
    out.push(...mapLocalistEvents(data, { venue, drop: drop || feed.drop, type: feed.type, types, defaultType, label }));
    const u = new URL(next); next = data.page?.next_page ? (u.searchParams.set('page', data.page.next_page), u.href) : null;
  }
  console.log(`${label} (Localist): ${out.length} events`);
  return out;
}

export function parseLudus(html, { venue, base = '', drop, type, types, label = 'feed' } = {}) {
  const out = [];
  for (const show of String(html || '').split(/<div class="show_item"/).slice(1)) {
    const tm = /patron_heading_label"[^>]*>\s*([\s\S]*?)\s*<\/span>/.exec(show);
    const title = tm ? decode(tm[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() : '';
    if (!title || (drop && drop.test(title))) continue;
    const pm = /href="(show_page\.php\?show_id=\d+)"/.exec(show);
    let url = base; try { url = new URL(pm ? pm[1] : '', base || 'https://localhost/').href; } catch { }
    for (const st of show.split(/<div class="showtimes_item\b/).slice(1)) {
      if (/data-past-date="1"/.test(st)) continue;
      const classes = (/^([^"]*)"/.exec(st) || [, ''])[1];
      const wm = /span_link[^>]*>\s*([A-Za-z]+,\s*[A-Za-z]+\.?\s+\d{1,2},\s*\d{4})\s*<span[^>]*>\s*(?:&nbsp;)?\s*(\d{1,2}:\d{2}\s*[AP]M)/i.exec(st);
      if (!wm) continue;
      for (const { date, time } of cardDates(`${wm[1]} ${wm[2]}`)) {
        const ev = { venue: venue || label, title, date, time, url };
        if (type && (!types || types.includes(type))) ev.type = type;
        if (/\bsold-out\b/.test(classes) || /data-manual-soldout="1"/.test(st)) ev.soldOut = true;
        out.push(ev);
      }
    }
  }
  return out;
}
async function fetchLudus(url, ua, label, opts) {
  const { feed = {}, venue, types, defaultType, drop } = opts;
  const html = (await chromeFetch([url], label)).get(url) || '';
  const evs = parseLudus(html, { venue: venue || label, base: url, drop: drop || feed.drop, type: feed.type || defaultType, types, label });
  console.log(`${label} (Ludus): ${evs.length} performances from ${(html.match(/<div class="show_item"/g) || []).length} shows`);
  return evs;
}

export function parseBoldtypeList(html) {
  const text = (s) => decode(String(s || '').replace(/<[^>]+>/g, ' '));
  const out = [];
  for (const [, row] of String(html || '').matchAll(/<tr class="item">([\s\S]*?)<\/tr>/g)) {
    const link = /href="(https?:\/\/[^"]+\/events\/(\d+)\/[^"]+)"[^>]*class="title"[^>]*>([\s\S]*?)<\/a>/.exec(row);
    if (!link) continue;
    const place = /class="eventLocation">([\s\S]*?)<\/td>/.exec(row);
    const room = place && /<a[^>]*>([\s\S]*?)<\/a>/.exec(place[1]);
    out.push({ id: link[2], url: link[1], title: text(link[3]), place: text(place && place[1]), room: text(room && room[1]) });
  }
  return out;
}
const BOLDTYPE_DATE_ONLY = /^\s*(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?\s*$/i;
const boldtypeLists = new Map();
async function boldtypeList(url, ua, feed) {
  const seen = new Map();
  for (let page = 1; page <= (feed.maxPages || 30); page++) {
    const body = new URLSearchParams({ page: String(page), terms: '', city: feed.city || '', date: '', end: '', venue: '' });
    let res;
    for (let tries = 1; ; tries++) {
      try { res = await fetch(new URL('/Actions/Events/BrowseEvents.html', url), { method: 'POST', body, headers: { 'User-Agent': ua, Accept: 'text/html,*/*' }, signal: AbortSignal.timeout(30000) }); if (res.status >= 500) throw new Error(`HTTP ${res.status} on page ${page}`); res = { ok: res.ok, status: res.status, html: await res.text() }; break; }
      catch (err) { if (tries >= 4) throw err; await new Promise((r) => setTimeout(r, 2000 * tries)); }
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} on page ${page}`);
    const before = seen.size;
    for (const c of parseBoldtypeList(res.html)) if (!seen.has(c.id)) seen.set(c.id, c);
    if (seen.size === before) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  return seen;
}
async function fetchBoldtype(url, ua, label, opts) {
  const { feed = {}, venue, types, defaultType, drop } = opts;
  const rooms = feed.rooms || opts.rooms;
  const key = `${new URL(url).origin}|${feed.city || ''}|${feed.maxPages || 30}`;
  if (!boldtypeLists.has(key)) boldtypeLists.set(key, boldtypeList(url, ua, feed));
  const seen = await boldtypeLists.get(key);
  const keep = [...seen.values()].filter((c) => (!rooms || rooms.test(c.place)) && !(drop && drop.test(c.title)));
  const out = [];
  let pages = 0;
  for (const c of keep) {
    try {
      if (pages) await new Promise((r) => setTimeout(r, 250));
      const html = await fetchText(c.url, ua).catch(async () => { await new Promise((r) => setTimeout(r, 2000)); return fetchText(c.url, ua); });
      const evs = parseJsonLdEvents(html, { venue, types });
      pages++;
      for (const ev of evs) {
        if (!ev.url) ev.url = c.url;
        const so = /^\s*sold\s*out\b[\s:!-]*/i.exec(ev.title || '');
        if (so) { ev.title = ev.title.slice(so[0].length); ev.soldOut = true; }
        if (BOLDTYPE_DATE_ONLY.test(ev.title || '')) ev.title = `Show at ${c.room || ev.venue}`;
        const t = feed.type || defaultType;
        if (t && (!types || types.includes(t))) ev.type = t;
        out.push(ev);
      }
    } catch (err) { console.error(`${label}: ${c.url} ${err.message}`); }
  }
  console.log(`${label} (Bold Type): ${out.length} events from ${pages} of ${keep.length} kept shows (${seen.size} listed)`);
  return out;
}

export function mapSpektrix(events, instances, { venue, link = '', drop, type, types, today = '', label = 'feed' } = {}) {
  const byId = new Map((events || []).map((e) => [e.id, e]));
  const out = [];
  for (const inst of instances || []) {
    const e = byId.get(inst?.event?.id);
    if (!e || inst.cancelled || e.attribute_SLExcludeFromViewEventsPage) continue;
    const title = decode(e.name || '');
    if (!title || (drop && drop.test(title))) continue;
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(inst.start || '');
    if (!m || (today && m[1] < today)) continue;
    const num = (/^\d+/.exec(e.id) || [''])[0];
    const ev = { venue: venue || label, title, date: m[1], time: m[2], url: link.replace('{id}', num), instance: inst.id };
    if (type && (!types || types.includes(type))) ev.type = type;
    out.push(ev);
  }
  return out;
}
async function fetchSpektrix(url, ua, label, opts) {
  const { feed = {}, venue, types, defaultType, drop } = opts;
  const api = url.replace(/\/+$/, '');
  const get = async (path) => { const res = await fetch(`${api}/${path}`, { headers: { 'User-Agent': ua, Accept: 'application/json' }, signal: AbortSignal.timeout(60000) }); if (!res.ok) throw new Error(`HTTP ${res.status} on ${path}`); return res.json(); };
  const today = new Date().toISOString().slice(0, 10);
  const [events, instances] = await Promise.all([get('events'), get(`instances?startFrom=${today}`)]);
  const out = mapSpektrix(events, instances, { venue, link: feed.link || '', drop: drop || feed.drop, type: feed.type || defaultType, types, today, label });
  let asked = 0, sold = 0;
  for (const ev of out.slice(0, feed.maxStatus ?? 60)) {
    try {
      if (asked++) await new Promise((r) => setTimeout(r, 200));
      const st = await get(`instances/${ev.instance}/status`);
      if (st && st.capacity > 0 && st.available === 0) { ev.soldOut = true; sold++; }
    } catch (err) { console.error(`${label}: status ${ev.instance} ${err.message}`); }
  }
  for (const ev of out) delete ev.instance;
  console.log(`${label} (Spektrix): ${out.length} performances, ${sold} sold out of ${asked} asked`);
  return out;
}

export function parseRssEvents(xml, { venue, tz = 'UTC', venues, drop, type, types, defaultType, today = '' } = {}) {
  const allowed = types ? new Set(types) : null;
  const field = (item, tag) => { const m = new RegExp(`<${tag}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${tag}>`).exec(item); return m ? decode(m[1]).replace(/&apos;/g, "'") : ''; };
  const out = [];
  for (const item of String(xml || '').split(/<item\b[^>]*>/).slice(1)) {
    const title = field(item, 'title').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    const start = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2})?(?:\.\d+)?Z$/.exec(field(item, 'ev:startdate'));
    if (!title || !start || (drop && drop.test(title)) || /^cancell?ed\b/i.test(title)) continue;
    const where = field(item, 'ev:location');
    if (venues && !venues.test(where)) continue;
    const w = wallClock(Date.UTC(+start[1], +start[2] - 1, +start[3], +start[4], +start[5]), tz);
    const ev = { venue: venue || where, title, date: w.slice(0, 10), time: w.slice(11, 16), url: field(item, 'link') || field(item, 'guid') };
    if (ev.date < today) continue;
    const t = (type && (!allowed || allowed.has(type)) ? type : null) || tribeType([field(item, 'ev:type')], allowed) || defaultType;
    if (t) ev.type = t;
    out.push(ev);
  }
  return out;
}
async function fetchRss(url, ua, label, opts) {
  const { feed = {}, venue, types, defaultType, drop, tz } = opts;
  let xml;
  if (feed.chrome) xml = (await chromeFetch([url], label)).get(url) || '';
  else {
    const res = await fetch(url, { headers: { 'User-Agent': ua, Accept: 'application/rss+xml,application/xml,text/xml,*/*' } });
    if (!res.ok) { console.error(`${label} HTTP ${res.status}`); return []; }
    xml = await res.text();
  }
  const evs = parseRssEvents(xml, { venue, tz, venues: opts.venues || feed.venues, drop: drop || feed.drop, type: feed.type, types, defaultType, today: new Date().toISOString().slice(0, 10) });
  console.log(`${label} (RSS): ${evs.length} events from ${(xml.match(/<item\b/g) || []).length} items`);
  return evs;
}

let diceChain = Promise.resolve();
const diceTurn = (fn) => { const p = diceChain.then(fn); diceChain = p.catch(() => {}).then(() => new Promise((r) => setTimeout(r, 1500))); return p; };
export function mapDicePage(html, { venue = '', label = '', drop = null, type = '', tz = 'America/Los_Angeles' } = {}) {
  const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html || '');
  if (!m) throw new Error(`${label || 'DICE'}: no event data on the page`);
  const profile = JSON.parse(m[1])?.props?.pageProps?.profile;
  if (!profile) throw new Error(`${label || 'DICE'}: no venue profile on the page`);
  const sections = (profile.sections || []).filter((x) => x.key === 'upcoming');
  const local = (iso, zone) => new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso)).split(' ');
  const out = [];
  for (const e of sections.flatMap((x) => x.events || [])) {
    const start = e?.dates?.event_start_date;
    if (!e?.name || !start || !e.id) continue;
    const title = decode(e.name).replace(/\s+/g, ' ').trim();
    if (drop && drop.test(title)) continue;
    const zone = e.dates.timezone || tz;
    const [date, time] = local(start, zone);
    const ev = { venue: venue || e.venues?.[0]?.name || label, title, date, time, url: `https://dice.fm/event/${e.id}` };
    if (e.dates.event_end_date) { const [d2, t2] = local(e.dates.event_end_date, zone); if (d2 === date && t2 > time) ev.end = t2; }
    if (e.status === 'sold-out') ev.soldOut = true;
    else if (e.status === 'cancelled' || e.status === 'postponed') ev.status = e.status;
    if (type) ev.type = type;
    out.push(ev);
  }
  return out;
}
async function fetchDice(url, ua, label, opts) {
  const { feed = {}, venue, defaultType, drop, tz } = opts;
  const res = await diceTurn(() => fetch(url, { headers: { 'User-Agent': ua, Accept: 'text/html' }, signal: AbortSignal.timeout(30000) }));
  if (!res.ok) throw new Error(`${label} (DICE) HTTP ${res.status}`);
  const evs = mapDicePage(await res.text(), { venue, label, drop: drop || feed.drop, type: feed.type || defaultType, tz });
  console.log(`${label} (DICE): ${evs.length} events`);
  return evs;
}

export function popmenuSections(html) {
  const s = String(html || '');
  const at = [...s.matchAll(/"CustomPageSection:(\d+)":\{"__typename"/g)].map((m) => [m.index, m[1]]);
  const out = [];
  at.forEach(([i, id], n) => {
    const block = s.slice(i, n + 1 < at.length ? at[n + 1][0] : i + 8000);
    if (/"sectionType":"calendar_event_section"/.test(block) && !out.includes(id)) out.push(id);
  });
  return out;
}
const POPMENU_DAYS = ['isSunday', 'isMonday', 'isTuesday', 'isWednesday', 'isThursday', 'isFriday', 'isSaturday'];
const popmenuClock = (sec) => (typeof sec === 'number' && sec >= 0 && sec < 86400 ? `${String(Math.floor(sec / 3600)).padStart(2, '0')}:${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}` : '');
export function mapPopmenuEvents(list, { venue = '', base = '', today = '', until = '', drop = null, location = null, type = '', rename = [] } = {}) {
  const events = [], skipped = [];
  for (const e of list || []) {
    let title = decode(e?.name || '').replace(/\s+/g, ' ').trim();
    for (const [re, to] of rename || []) title = title.replace(re, to).trim();
    if (!title || e.status !== 'active' || e.isSecret || (drop && drop.test(title))) continue;
    const locs = (e.calendarEventSelectedLocations || []).filter((l) => l?.isEnabled !== false);
    if (location && locs.length && !locs.some((l) => location.test(`${l.location?.name || ''} ${l.location?.city || ''}`))) continue;
    const first = /^\d{4}-\d{2}-\d{2}/.exec(e.startAt || '')?.[0];
    if (!first) continue;
    const last = /^\d{4}-\d{2}-\d{2}/.exec(e.endAt || '')?.[0] || '';
    const time = e.isAllDay ? '' : popmenuClock(e.startTime);
    const end = e.isAllDay ? '' : popmenuClock(e.endTime);
    const url = e.externalLinkUrl || (base ? new URL(e.calendarEventPageUrl || '', base).href : '');
    let dates = [];
    if (e.isRecurring) {
      const weekly = /^weekly\b/i.test(e.eventTimeDescription || '') || e.recurringType === 'weekly';
      if (!weekly) { skipped.push(title); continue; }
      let on = POPMENU_DAYS.map((k) => !!e[k]);
      if (!on.some(Boolean)) on = POPMENU_DAYS.map((_, i) => i === new Date(`${first}T12:00:00Z`).getUTCDay());
      const off = new Set((e.calendarEventRecurringExceptions || []).map((x) => String(x?.exceptionAt || '').slice(0, 10)));
      const stop = last && last < until ? last : until;
      for (let d = first > today ? first : today; d <= stop; d = addDays(d, 1)) if (on[new Date(`${d}T12:00:00Z`).getUTCDay()] && !off.has(d)) dates.push(d);
    } else {
      const overnight = !e.isAllDay && last === addDays(first, 1) && typeof e.endTime === 'number' && e.endTime < e.startTime;
      const stop = last && last > first && !overnight ? last : first;
      for (let d = first; d <= stop && dates.length < 15; d = addDays(d, 1)) dates.push(d);
      if (dates.length > 14) dates = [first];
      dates = dates.filter((d) => d >= today && d <= until);
    }
    for (const date of dates) {
      const ev = { venue, title, date, time, url };
      if (time && end > time) ev.end = end;
      if (type) ev.type = type;
      events.push(ev);
    }
  }
  return { events, skipped };
}
const POPMENU_QUERY = 'query customPageCalendarSection($sectionId: Int!, $rangeStartAt: DateTime, $rangeEndAt: DateTime, $limit: Int) { customPageSection(sectionId: $sectionId) { id upcomingCalendarEvents(rangeStartAt: $rangeStartAt, rangeEndAt: $rangeEndAt, limit: $limit) { id name startAt endAt startTime endTime isAllDay isRecurring recurringType isMonday isTuesday isWednesday isThursday isFriday isSaturday isSunday status isSecret eventTimeDescription calendarEventPageUrl externalLinkUrl calendarEventRecurringExceptions { exceptionAt } calendarEventSelectedLocations { isEnabled location { name city } } } } }';
async function fetchPopmenu(url, ua, label, opts) {
  const { feed = {}, venue, defaultType, drop, tz = 'UTC' } = opts;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
  const until = addDays(today, feed.days ?? 42);
  const origin = new URL(url).origin;
  const html = feed.chrome ? (await chromeFetch([url], label)).get(url) || '' : await fetchText(url, ua);
  const sections = popmenuSections(html);
  if (!sections.length) throw new Error(`${label} (Popmenu): no calendar section on ${url}`);
  const list = [];
  for (const id of sections) {
    const body = { operationName: 'customPageCalendarSection', query: POPMENU_QUERY, variables: { sectionId: +id, rangeStartAt: `${today}T00:00:00Z`, rangeEndAt: `${until}T23:59:59Z`, limit: 200 } };
    let text;
    if (feed.chrome) {
      const key = JSON.stringify({ url: `${origin}/graphql`, json: body, headers: { Origin: origin, Referer: url } });
      text = (await chromeFetch([key], label)).get(key);
      if (text === undefined) throw new Error(`${label} (Popmenu): section ${id} not read`);
    } else {
      const res = await fetch(`${origin}/graphql`, { method: 'POST', headers: { 'User-Agent': ua, 'Content-Type': 'application/json', Accept: 'application/json', Origin: origin, Referer: url }, body: JSON.stringify(body), signal: AbortSignal.timeout(60000) });
      if (!res.ok) throw new Error(`${label} (Popmenu) HTTP ${res.status} on section ${id}`);
      text = await res.text();
    }
    const data = JSON.parse(text);
    if (data.errors?.length) throw new Error(`${label} (Popmenu): ${data.errors[0].message || 'error'} on section ${id}`);
    list.push(...(data.data?.customPageSection?.upcomingCalendarEvents || []));
  }
  const seen = new Set();
  const unique = list.filter((e) => !seen.has(e.id) && seen.add(e.id));
  const { events, skipped } = mapPopmenuEvents(unique, { venue: venue || label, base: url, today, until, drop: drop || feed.drop, location: feed.location, type: feed.type || defaultType, rename: feed.rename });
  if (skipped.length) console.error(`${label} (Popmenu): left out, repeats that are not weekly: ${skipped.join('; ')}`);
  console.log(`${label} (Popmenu): ${events.length} rows from ${unique.length} events in ${sections.length} section(s)`);
  return events;
}

export const PAUSED_KINDS = new Set(['dice']);

const KINDS = { tribe: fetchTribe, ics: fetchIcs, tusboletos: fetchTusboletos, jsonld: fetchJsonLd, ticketera: fetchTicketera, icsfile: fetchIcsFile, linked: fetchLinked, squarespace: fetchSquarespace, cards: fetchCards, nps: fetchNps, localist: fetchLocalist, ludus: fetchLudus, boldtype: fetchBoldtype, spektrix: fetchSpektrix, mec: fetchMec, rss: fetchRss, aeg: fetchAeg, plot: fetchPlot, dice: fetchDice, popmenu: fetchPopmenu };

export const feedFailedVenues = new Set();
export const feedQuietVenues = new Map();
export const feedQuietSites = new Map();
const feedFailedHost = (url, check = globalThis[Symbol.for('here.events/failedHost')]) => { try { return !!check?.(new URL(url).hostname); } catch { return false; } };
export function feedSources(city, ua) {
  const types = (city.types || []).map((t) => t.key);
  const run = (feed, label, venue) => async () => {
    const fn = KINDS[feed.kind];
    if (!fn) { console.error(`${label}: unknown feed kind "${feed.kind}"`); return []; }
    let rows;
    if (PAUSED_KINDS.has(feed.kind)) { console.log(`${label}: ${feed.kind} reading paused, its last rows are kept`); rows = []; }
    else try { rows = await fn(feed.url, ua, label, { drop: feed.drop, maxRepeat: feed.maxRepeat, venues: feed.venues, rooms: feed.rooms || feed.venues, types, defaultType: venue ? city.venues[venue].type : feed.type, feed, venue, tz: city.tz }); }
    catch (err) { if (venue) feedFailedVenues.add(venue); else feedQuietSites.set(feed.url, label); throw err; }
    if (!rows.length) { if (!venue) feedQuietSites.set(feed.url, label); else if (feedFailedHost(feed.url)) feedFailedVenues.add(venue); else feedQuietVenues.set(venue, (feedQuietVenues.get(venue) || []).concat(feed.url)); }
    return rows;
  };
  return [
    ...Object.entries(city.venues || {}).filter(([, v]) => v.feed).map(([label, v]) => run(v.feed, label, label)),
    ...(city.feeds || []).map((f) => run(f, f.label || f.kind, f.venue || null)),
  ];
}

export function emptyListGate(fresh, today, nSources, env = process.env) {
  const upcoming = fresh.filter((e) => e.date >= today).length;
  if (upcoming > 0 || nSources === 0) return true;
  const line = '!'.repeat(72);
  console.error(`\n${line}\nEMPTY LIST: ${nSources} sources, 0 upcoming events.\nThat is a scouting failure or an outage, not a fact about the town — the\ncity is not done, and not deployed, until Steve has seen this number.\nALLOW_EMPTY_LIST=1 publishes anyway.\n${line}\n`);
  return !!env.ALLOW_EMPTY_LIST;
}
