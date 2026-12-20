
const MONTHS = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
  jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
};

export function poeDate(s) {
  const m = /^([A-Za-z]{3,})\.?\s+(\d{1,2}),\s*(\d{4})/.exec(String(s).trim());
  if (!m) return '';
  const mo = MONTHS[m[1].slice(0, 3).toLowerCase()];
  return mo ? `${m[3]}-${mo}-${m[2].padStart(2, '0')}` : '';
}

export function parsePoeMonths(xml) {
  return [...String(xml).matchAll(/<month>(\d{6})<\/month>/g)].map((m) => m[1]);
}

export function parsePoeEvents(xml) {
  const out = [];
  for (const ev of String(xml).match(/<event [\s\S]*?<\/event>/g) || []) {
    const grab = (re) => { const m = ev.match(re); return m ? m[1].trim() : ''; };
    const title = grab(/<name>\s*<!\[CDATA\[([\s\S]*?)\]\]/);
    if (!title || /^CANCEL/i.test(title) || /^Special Event Parking/i.test(title)) continue;
    const rawTime = grab(/<time_begin>([^<]*)<\/time_begin>/);
    const time = /^\d{1,2}:\d{2}$/.test(rawTime) ? `${rawTime.padStart(5, '0')}:00` : '';
    const dates = [];
    const rawDates = grab(/<dates>\s*([^<]*?)\s*<\/dates>/);
    if (rawDates) {
      for (const d of rawDates.split(',')) {
        const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(d.trim());
        if (m) dates.push(`${m[3]}-${m[1]}-${m[2]}`);
      }
    } else {
      const iso = poeDate(grab(/<date_begin>([^<]*)<\/date_begin>/));
      if (iso) dates.push(iso);
    }
    for (const date of dates) out.push({ title, date, time });
  }
  return out;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", '#x27': "'", nbsp: ' ' };
function decodeEntities(s) {
  return String(s).replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, name) => {
    if (name in ENTITIES) return ENTITIES[name];
    if (/^#x/i.test(name)) return String.fromCodePoint(parseInt(name.slice(2), 16));
    if (name[0] === '#') return String.fromCodePoint(parseInt(name.slice(1), 10));
    return m;
  });
}

export function parseSquarespaceEvents(data, { base, fallbackVenue = 'Everett', venue } = {}) {
  const tz = data?.website?.timeZone || 'America/Los_Angeles';
  const fmtDate = new Intl.DateTimeFormat('sv-SE', { timeZone: tz, dateStyle: 'short' });
  const fmtTime = new Intl.DateTimeFormat('sv-SE', { timeZone: tz, timeStyle: 'medium' });
  const out = [];
  for (const it of data?.upcoming || []) {
    if (!Number.isFinite(it.startDate)) continue;
    const start = new Date(it.startDate);
    out.push({
      venue: venue || (it.location?.addressTitle || '').trim() || fallbackVenue,
      title: decodeEntities(it.title || '').replace(/\s+/g, ' ').trim(),
      date: fmtDate.format(start),
      time: fmtTime.format(start),
      url: it.fullUrl ? new URL(it.fullUrl, base).href : base,
    });
  }
  return out;
}

const CHURCH_RE = /\b(?:church(?:es)?|chapel|ministr(?:y|ies)|worship|congregation|parish|cathedral|tabernacle|sermon|bible stud(?:y|ies)|new life center)\b/i;
export function isChurch(e) { return CHURCH_RE.test(e.venue || '') || CHURCH_RE.test(e.title || ''); }

export function dropTimeClashes(candidates, existing) {
  const at = (e) => `${e.venue}|${e.date}|${String(e.time).slice(0, 5)}`;
  const taken = new Set(existing.filter((e) => e.time).map(at));
  return candidates.filter((e) => !e.time || !taken.has(at(e)));
}

const PT_DATE = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Los_Angeles', dateStyle: 'short' });
const PT_TIME = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Los_Angeles', timeStyle: 'medium' });
function icsText(s) { return String(s || '').replace(/\\([,;\\])/g, '$1').replace(/\\n/gi, ' ').trim(); }
export function parseNwacIcal(ics, { team = 'Everett', name = 'Everett CC Trojans', venue = 'Everett Community College', sport = '', base = 'https://nwacsports.com' } = {}) {
  const text = String(ics).replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
  const out = [];
  for (const ev of text.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g) || []) {
    const grab = (key) => { const m = ev.match(new RegExp(`^${key}(;[^:\\n]*)?:(.*)$`, 'm')); return m ? [m[2].trim(), m[1] || ''] : ['', '']; };
    const [summaryRaw] = grab('SUMMARY'), [location] = grab('LOCATION'), [categories] = grab('CATEGORIES'), [url] = grab('URL'), [dtstart, params] = grab('DTSTART');
    const summary = icsText(summaryRaw);
    const m = summary.match(/^(?:\(([^)]*)\)\s*)?(.*?)(?:\s*\(\d+-\d+\))?$/);
    const kind = (m && m[1]) || icsText(categories) || sport;
    const matchup = (m && m[2]) || summary;
    const sides = matchup.split(/\s+(?:at|vs\.?)\s+/i);
    if (sides.length !== 2) continue;
    const away = /\s+at\s+/i.test(matchup) ? sides[0] : null;
    const hasTeam = new RegExp(`\\b${team}\\b`, 'i');
    if (!hasTeam.test(sides[0]) && !hasTeam.test(sides[1])) continue;
    const home = /everett/i.test(icsText(location)) || (!icsText(location) && away !== null && hasTeam.test(sides[1]));
    if (!home) continue;
    const opp = hasTeam.test(sides[0]) ? sides[1] : sides[0];
    let date = '', time = '';
    if (/VALUE=DATE/i.test(params)) { const d = dtstart.match(/^(\d{4})(\d{2})(\d{2})/); if (d) date = `${d[1]}-${d[2]}-${d[3]}`; }
    else { const d = dtstart.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/); if (d) { const t = new Date(Date.UTC(+d[1], d[2] - 1, +d[3], +d[4], +d[5], +d[6])); date = PT_DATE.format(t); time = PT_TIME.format(t); } }
    if (!date) continue;
    out.push({ venue, title: `${name} vs ${opp}${kind ? ` (${kind})` : ''}`, date, time, url: url ? new URL(icsText(url), base).href : base, type: 'sports' });
  }
  return out;
}

const MONTH_NO = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
export function civicDate(s) {
  const m = /([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/.exec(String(s || ''));
  const mo = m && MONTH_NO[m[1].toLowerCase()];
  return mo ? `${m[3]}-${String(mo).padStart(2, '0')}-${m[2].padStart(2, '0')}` : '';
}
export function civicTime(s) {
  const m = /(\d{1,2})(?::(\d{2}))?\s*([AaPp])\.?[Mm]\.?/.exec(String(s || ''));
  if (!m) return '';
  let h = Number(m[1]) % 12; if (/p/i.test(m[3])) h += 12;
  return `${String(h).padStart(2, '0')}:${m[2] || '00'}:00`;
}
const MEETING_RE = /\b(?:council|commission|committee|board|hearing|work session|study session|meeting|food bank|support group|klatch|office hours|public comment)\b/i;
export function isMeeting(title) { return MEETING_RE.test(title || ''); }
export function parseCivicPlusRss(xml, { venue, strip = /^(?:APPROVED|TENTATIVE|PENDING)\s*[-:]?\s*/i } = {}) {
  const out = [];
  for (const m of String(xml || '').matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const item = m[1];
    const tag = (n) => { const r = new RegExp(`<${n}>([\\s\\S]*?)</${n}>`).exec(item); return r ? decodeEntities(r[1].replace(/<!\[CDATA\[|\]\]>/g, '')).replace(/\s+/g, ' ').trim() : ''; };
    const title = tag('title').replace(strip, '');
    const date = civicDate(tag('calendarEvent:EventDates'));
    if (!title || !date || isMeeting(title)) continue;
    out.push({ venue, title, date, time: civicTime(tag('calendarEvent:EventTimes')), url: tag('link') });
  }
  return out;
}

export function parseBiblioCommonsEvents(data, { venue, branches, base = 'https://sno-isle.bibliocommons.com' }) {
  const out = [];
  for (const [id, ev] of Object.entries(data?.entities?.events || {})) {
    const d = ev?.definition || {};
    const branch = branches[String(d.branchLocationId)];
    if (!branch || d.isCancelled || !/^\d{4}-\d{2}-\d{2}/.test(d.start || '')) continue;
    const title = decodeEntities(d.title || '').replace(/\s+/g, ' ').trim();
    if (isMeeting(title)) continue;
    out.push({ venue, title: `${title} (${branch})`, date: d.start.slice(0, 10), time: /T\d{2}:\d{2}/.test(d.start) ? `${d.start.slice(11, 16)}:00` : '', url: `${base}/events/${id}` });
  }
  return out;
}

export function parseJsonLdEvents(html, { venue, at, titleStrip }) {
  const out = [];
  for (const m of String(html || '').matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    let j; try { j = JSON.parse(m[1]); } catch { continue; }
    for (const o of (Array.isArray(j) ? j : [j])) {
      if (!o || !/Event/.test(String(o['@type']))) continue;
      const loc = typeof o.location === 'object' ? o.location?.name : o.location;
      if (at && !at.test(loc || '')) continue;
      const sd = String(o.startDate || '');
      if (!/^\d{4}-\d{2}-\d{2}/.test(sd)) continue;
      out.push({ venue, title: decodeEntities(o.name || '').replace(titleStrip || /$^/, '').replace(/\s+/g, ' ').trim(), date: sd.slice(0, 10), time: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(sd) ? `${sd.slice(11, 16)}:00` : '', url: String(o.url || '').split('?')[0] });
    }
  }
  return out;
}

export function parseMillCreekEvents(html, { venue, base = 'https://millcreekwa.gov' }) {
  const out = [];
  for (const m of String(html || '').matchAll(/event-list__item-name">\s*<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?event-list__item-date">\s*([^<]+)</g)) {
    const date = civicDate(m[3]);
    const title = decodeEntities(m[2]).replace(/\s+/g, ' ').trim();
    if (!date || isMeeting(title)) continue;
    out.push({ venue, title, date, time: '', url: new URL(m[1], base).href });
  }
  return out;
}
export function millCreekTime(html) {
  const text = String(html || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ');
  const main = text.slice(Math.max(0, text.search(/event-detail|field--name-field-date|\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?/i)));
  return civicTime(/\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?/i.exec(main)?.[0]);
}
