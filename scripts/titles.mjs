
export const NOTICE_RE = /\b(closure|closed|notice|advisory|road work|construction)\b/i;
export const isNotice = (title) => NOTICE_RE.test(String(title || ''));

export const ADD_ON_RE = /^parking\b|\b(fan pass|court pass|replica (game )?ball|vip (package|upgrade)|parking pass|(two|2|three|3|multi)[- ]?day package|meet (&|and) greet (upgrade|package)|ticket includes access)\b/i;
export function dropAddOns(rows) {
  const real = new Set(rows.filter((e) => !ADD_ON_RE.test(e.title || '')).map((e) => `${e.venue}|${e.date}`));
  return rows.filter((e) => !(ADD_ON_RE.test(e.title || '') && real.has(`${e.venue}|${e.date}`)));
}

const KEEP = new Set(['MGMT', 'NOFX', 'KISS', 'TOOL', 'ABBA', 'INXS', 'WNBA', 'NWSL', 'NCAA', 'ESPN', 'KEXP', 'SIFF', 'USAA', 'KIRO', 'KOMO', 'KUOW', 'KING', 'KATSEYE', 'ODESZA', 'RÜFÜS', 'IDLES', 'HAIM', 'MUNA', 'JPEGMAFIA', 'NBA', 'NFL', 'NHL', 'MLB', 'MLS', 'MLR', 'UFC', 'WWE', 'AEW', 'PBR', 'NYE', 'LGBTQ', 'PNW', 'CEO', 'STEM', 'TEDX', 'EDM', 'USA', 'WSU', 'OSU', 'UAA', 'UAF', 'SEA', 'VIP', 'TBA', 'TBD', 'IPA', 'AI', 'EP', 'LP', 'UK', 'EU']);
const SMALL_WORDS = new Set(['THE', 'AND', 'OF', 'A', 'AN', 'IN', 'ON', 'AT', 'TO', 'FOR', 'VS', 'LIVE', 'TOUR', 'SHOW', 'NIGHT', 'DAY', 'ONE', 'TWO', 'ALL', 'NEW', 'BIG', 'OUT', 'UP', 'HIT', 'HOT', 'TOP', 'BAND', 'THIS', 'THAT', 'YOUR', 'OUR', 'YOU', 'ME', 'MY', 'WE', 'IT', 'IS', 'BE', 'BY', 'OR', 'NO', 'SO', 'DO', 'GO', 'WITH', 'FROM', 'INTO', 'OVER', 'LAST', 'NEXT', 'MORE', 'BEST', 'LOVE', 'LIFE', 'TIME', 'HOME', 'BACK', 'FEAT', 'PLUS', 'AFTER', 'PARTY', 'FINAL', 'WORLD', 'GREAT', 'YEARS', 'MUSIC', 'DANCE', 'ROCK', 'SOUL', 'JAZZ', 'BLUES', 'FOLK', 'PUNK', 'METAL', 'SONGS', 'HITS', 'STORY', 'RETURN', 'RETURNS', 'PRESENTS', 'PRESENT', 'FEATURING', 'ANNIVERSARY', 'CELEBRATION', 'SPECIAL', 'GUEST', 'GUESTS', 'FRIENDS', 'EVENING', 'MORNING', 'SUMMER', 'WINTER', 'SPRING', 'FALL', 'HOLIDAY', 'CHRISTMAS', 'HALLOWEEN',
  'EL', 'LA', 'LOS', 'LAS', 'DE', 'DEL', 'Y', 'EN', 'CON', 'UN', 'UNA', 'AL', 'LO', 'MI', 'TU', 'SU', 'SIN', 'POR', 'PARA', 'SOBRE', 'GIRA', 'NOCHE', 'FIESTA', 'VIVO', 'MUNDO', 'CARTAS', 'MESA']);
const WORD = /^([^A-ZÀ-Þ]*)([A-ZÀ-Þ][A-ZÀ-Þ'’]*[A-ZÀ-Þ])([^A-ZÀ-Þ]*)$/;
const shouted = (tok) => { const m = tok.match(WORD); return m && m[2].length >= 2 && !/[a-z]/.test(tok) ? m : null; };
const isAcronym = (w) => !SMALL_WORDS.has(w) && (w.length <= 2 || (w.length === 3 && !/[AEIOU]/.test(w)));
export function calmTitle(title) {
  const s = String(title || '');
  const toks = s.split(/(\s+)/);
  const loud = toks.filter((t) => shouted(t)).length;
  if (loud < 2) return s;
  return toks.map((t) => {
    const m = shouted(t); if (!m) return t;
    const w = m[2];
    if (KEEP.has(w) || isAcronym(w)) return t;
    return m[1] + w[0] + w.slice(1).toLowerCase() + m[3];
  }).join('');
}
