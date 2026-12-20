import { writeFileSync } from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';

const scope = new AsyncLocalStorage();
export const callScope = (fn) => { const store = { last: '' }; return scope.run(store, () => fn(store)); };

export const QUIET = Symbol.for('here.events/quiet');
const RETRY = new Set([408, 425, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524]);
const REFUSED = new Set([403, 406]);
const PASS = [/(^|\.)ticketmaster\.com$/i];
const EXPECTED = [
  (u) => /(^|\.)espn\.com$/i.test(u.hostname) && /\/leaders$/.test(u.pathname),
  (u, status) => /(^|\.)wikipedia\.org$/i.test(u.hostname) && status === 404,
  (u, status) => status === 404 && seasonAhead(u.pathname),
];
export function seasonAhead(path, year = new Date().getFullYear()) {
  const m = /(?:^|\/|-|_)(20\d\d)[-_](\d\d|20\d\d)(?=$|\/|-|_)/.exec(path);
  return !!m && Number(m[1]) >= year;
}

export function makeCallLog({ fetchImpl, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), waits = [2000, 6000] } = {}) {
  const failures = new Map();
  let lastUrl = '';
  const record = (key, entry) => {
    const had = failures.get(key);
    failures.set(key, { ...entry, count: (had?.count || 0) + 1 });
  };
  async function loggedFetch(input, init = {}) {
    const href = typeof input === 'string' ? input : input?.url || String(input);
    let u; try { u = new URL(href); } catch { return fetchImpl(input, init); }
    if (PASS.some((re) => re.test(u.hostname))) return fetchImpl(input, init);
    const quiet = init?.[QUIET] || String(init?.method || 'GET').toUpperCase() === 'HEAD';
    const clean = `${u.origin}${u.pathname}`;
    const sc = scope.getStore(); if (sc) sc.last = clean; else lastUrl = clean;
    for (let attempt = 0; ; attempt++) {
      let res, err;
      try { res = await fetchImpl(input, init); } catch (e) { err = e; }
      const aborted = err && init?.signal?.aborted;
      const again = err ? !aborted && attempt < waits.length
        : RETRY.has(res.status) ? attempt < waits.length
        : REFUSED.has(res.status) ? attempt < 1 : false;
      if (again) { await sleep(waits[attempt]); continue; }
      if (!quiet) {
        if (err) record(`${clean} ${err.name || 'Error'}`, { url: clean, error: String(err.cause?.code || err.message || err).slice(0, 160) });
        else if (!res.ok && !EXPECTED.some((f) => f(u, res.status))) record(`${clean} HTTP ${res.status}`, { url: clean, status: res.status });
      }
      if (err) throw err;
      return res;
    }
  }
  return {
    fetch: loggedFetch,
    recordFailure: (what, detail = '') => record(`${what} ${detail}`.trim(), { what, ...(detail ? { error: String(detail).slice(0, 160) } : {}) }),
    noteSourceFailed: (message) => { const last = scope.getStore()?.last ?? lastUrl; if (/HTTP \d{3}/.test(message) || /^Ticketmaster /.test(message) || [...failures.values()].some((f) => f.url === last && (f.error || f.status))) return; record(`source ${message.slice(0, 80)}`, { what: 'Source failed', error: message.slice(0, 160), after: last }); },
    list: () => [...failures.entries()].map(([key, v]) => ({ key, ...v })),
    failedHost: (host) => [...failures.entries()].some(([key, v]) => (v.url ? new URL(v.url).hostname === host : key.includes(host))),
  };
}

export const RECORD = Symbol.for('here.events/recordFailure');
let active = null;
export function installCallLog({ path = 'failures.json', env = process.env } = {}) {
  if (active || env.CALL_LOG === '0' || env.NODE_TEST_CONTEXT) return active;
  active = makeCallLog({ fetchImpl: globalThis.fetch.bind(globalThis) });
  globalThis.fetch = active.fetch;
  globalThis[RECORD] = active.recordFailure;
  globalThis[Symbol.for('here.events/failedHost')] = active.failedHost;
  const error = console.error.bind(console);
  console.error = (...a) => {
    if (typeof a[0] === 'string' && /failed:$/i.test(a[0])) try { active.noteSourceFailed(a.slice(1).map(String).join(' ')); } catch { }
    error(...a);
  };
  process.on('exit', () => {
    const failures = active.list();
    try { writeFileSync(path, JSON.stringify({ at: new Date().toISOString(), failures }, null, 1) + '\n'); } catch (e) { error('failures.json:', e.message); }
    if (failures.length) error(`\nCalls still failing after their retries: ${failures.length}\n` + failures.map((f) => `  ${f.key}${f.after ? ` (after ${f.after})` : ''}`).join('\n'));
  });
  return active;
}
installCallLog();
