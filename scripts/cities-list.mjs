import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const src = process.env.CITIES_JSON || join(homedir(), 'Desktop', 'projects', 'here-events', 'repo', 'site', 'cities.json');
const STATES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', DC: 'District of Columbia', PR: 'Puerto Rico', QR: 'Quintana Roo, Mexico' };
const { cities } = JSON.parse(readFileSync(src, 'utf8'));
const list = cities.map((c) => ({
  key: c.key, name: c.name, city: c.city, state: c.state, stateName: STATES[c.state] || c.state,
  url: c.url || `https://${c.key}.here.events/`, live: !!c.live,
  lat: c.lat, lon: c.lon,
})).sort((a, b) => a.stateName.localeCompare(b.stateName) || a.name.localeCompare(b.name));
const out = `window.LQACities = ${JSON.stringify({ map: 'https://here.events/', cities: list }, null, 1).replace(/\n\s*/g, ' ')};
`;
writeFileSync('site/cities.js', out);
console.log(`cities.js: ${list.length} cities (${list.filter((c) => c.live).length} live) in ${new Set(list.map((c) => c.stateName)).size} states`);
