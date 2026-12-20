import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
export const CALL_SIGNS = {
  '^ESPN2$': 'ESPN2',
  '^ESPNU$': 'ESPNU',
  '^ESPN(/ESPN App)?$|^ESPN Deportes$': 'ESPN',
  '^ABC$|KOMO': 'KOMO',
  '^NBC(/Peacock)?$|^KING( 5)?$': 'KING',
  '^CBS$|KIRO': 'KIRO',
  '^FOX( / FOX ONE)?$|KCPQ': 'KCPQ',
  '^CNBC$': 'CNBC',
  'CW Seattle|KUNS': 'KUNS',
  'FOX 13\\+|KZJO': 'KZJO',
  '^KONG': 'KONG',
  'Kraken Hockey Network|KHN': 'KONG',
  '^USA Net(work)?$': 'USAP',
  '^FS1$|Fox Sports 1': 'FS1',
  '^FS2$|Fox Sports 2': 'FS2',
  '^BTN$|Big Ten Network': 'BIGTEN',
  '^TNT$|^HBO MAX$|^Max$': 'TNTP',
  '^TBS$': 'TBSP',
  '^truTV$': 'TRUTVP',
  'NFL Network': 'NFLNET',
  'MLB Network|^MLBN$': 'MLBN',
  'NHL Network': 'NHLNET',
  'NBA TV': 'NBATV',
  'CBS Sports Network|CBSSN': 'CBSSN',
  '^ION$': 'KWPX',
  'Root Sports': 'RSNW',
  'Mariners\\.TV': 'SEAM',
};
export function applyLineup(channels, lineup) {
  const out = [];
  for (const c of channels.channels) {
    const cs = CALL_SIGNS[c.match];
    if (!cs) { out.push(c); continue; }
    const n = lineup[cs];
    const next = { ...c };
    if (n != null) next.xfinity = String(n); else delete next.xfinity;
    out.push(next);
  }
  return { ...channels, channels: out };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dataPath = join(here, 'data', 'xfinity-98109.json'), chPath = join(here, '..', 'site', 'channels.json');
  const data = JSON.parse(readFileSync(dataPath, 'utf8')), channels = JSON.parse(readFileSync(chPath, 'utf8'));
  const next = applyLineup(channels, data.lineup);
  writeFileSync(chPath, JSON.stringify(next, null, 1) + '\n');
  const changed = channels.channels.map((c, i) => [c, next.channels[i]]).filter(([a, b]) => a.xfinity !== b.xfinity).map(([a, b]) => `${a.match}: ${a.xfinity ?? '—'} -> ${b.xfinity ?? '—'}`);
  console.log(`channels.json: ${changed.length} Xfinity numbers changed (lineup of ${data.fetched})`);
  changed.forEach((l) => console.log('  ' + l));
}
