
export function slugify(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

export function endEstimate(e) {
  if (e.end) return e.end;
  if (!e.time) return '';
  const h = Number(e.time.slice(0, 2)) + 3;
  return h >= 24 ? '' : `${String(h).padStart(2, '0')}:${e.time.slice(3, 5)}:00`;
}

export function isDay(e) {
  const end = endEstimate(e);
  return !!end && end <= '16:00:00';
}

import '../site/city.js';
export const CITY = globalThis.LQACity;
export const TEAMS = CITY.teams.map(({ slug, label, re }) => ({ slug, label, re }));

export const BADGE_FEEDS = {
  '21plus': ['21+', (e) => !!e.age21],
  'day': ['daytime', isDay],
  'soldout': ['sold out', (e) => !!e.soldOut],
  'free': ['free', (e) => !!e.free],
  'movie': ['SIFF movies', (e) => !!e.movie],
  'siffevent': ['SIFF events', (e) => e.venue === 'SIFF Cinema Uptown' && !e.movie],
};
