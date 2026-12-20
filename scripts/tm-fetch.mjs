import { dropClashes } from './merge.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const retryable = (status) => status === 429 || status >= 500;

export function makeTmFetch(fetchImpl, { gap = 400, tries = 5, log = console.warn } = {}) {
  let last = 0;
  let queue = Promise.resolve();
  return function tmFetch(url, init) {
    const run = async () => {
      for (let attempt = 0; ; attempt++) {
        const wait = last + gap - Date.now();
        if (wait > 0) await sleep(wait);
        last = Date.now();
        let res;
        try { res = await fetchImpl(url, init); }
        catch (err) { res = { ok: false, status: 0, statusText: err.message, headers: { get: () => null }, json: async () => ({}) }; }
        if (!retryable(res.status) && res.status !== 0) return res;
        if (attempt >= tries) return res;
        const after = Number(res.headers?.get?.('retry-after'));
        const delay = after > 0 ? after * 1000 : Math.min(2000 * 2 ** attempt, 30000);
        log(`Ticketmaster ${res.status || res.statusText} — retrying in ${delay / 1000} s (${attempt + 1}/${tries})`);
        await sleep(delay);
      }
    };
    const p = queue.then(run, run);
    queue = p.catch(() => {});
    return p;
  };
}

export const tmFetch = makeTmFetch((...a) => fetch(...a), { gap: Number(process.env.TM_GAP_MS) || 400 });

export const tmFailedVenues = new Set();
export function tmFailed(label, res) {
  tmFailedVenues.add(label);
  globalThis[Symbol.for('here.events/recordFailure')]?.(`Ticketmaster ${label}`, res.status ? `HTTP ${res.status}` : res.statusText || 'no answer');
  return new Error(`Ticketmaster ${label} failed after retries (${res.status ? 'HTTP ' + res.status : res.statusText || 'no answer'})`);
}

export function pickVenueRows(events, { venueIds, venueMatch = '', exclude } = {}) {
  const renamed = new Set();
  const rows = events.filter((e) => {
    const v = e._embedded?.venues?.[0] || {};
    if ((v.name || '').toLowerCase().includes(venueMatch)) return true;
    if (v.id && venueIds.includes(v.id)) { renamed.add(v.name || '(no name)'); return true; }
    return false;
  }).filter((e) => !exclude || !exclude.test(e.name || ''));
  return { rows, renamed: [...renamed] };
}
export function reportRenamed(label, venueMatch, renamed, log = console.warn) {
  for (const name of renamed) {
    const what = `Ticketmaster ${label}`, detail = `venue renamed — Ticketmaster now calls it "${name}" (city.js tm.match '${venueMatch}'); its shows are kept by venue id`;
    log(`${what}: ${detail}`);
    globalThis[Symbol.for('here.events/recordFailure')]?.(what, detail);
  }
}

export function keepFailedVenues(archived, fresh, today, failed = tmFailedVenues, log = console.error, what = 'Ticketmaster') {
  if (!failed.size) return [];
  const kept = dropClashes(archived.filter((e) => failed.has(e.venue) && e.date >= today), fresh);
  for (const v of failed) log(`${what} ${v}: failed — kept ${kept.filter((e) => e.venue === v).length} upcoming rows from the previous feed`);
  return kept;
}
