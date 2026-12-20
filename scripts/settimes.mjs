
export function shortClock(t) {
  if (!/^\d\d?:\d\d$/.test(t || '')) return t || '';
  const [h, m] = t.split(':').map(Number);
  return (h % 12 || 12) + ':' + String(m).padStart(2, '0');
}

export function stagesFrom(day) {
  return Object.entries(day || {}).map(([stage, rows]) => ({
    stage,
    acts: (rows || []).map(([start, end, act]) => ({ act, start, end })),
  })).filter((s) => s.acts.length);
}

export function applySetTimes(events, table, festivalVenue = 'Capitol Hill Block Party') {
  const days = (table && table.days) || {};
  return events.flatMap((e) => {
    if (e.venue !== festivalVenue || !days[e.date]) return [e];
    const sets = stagesFrom(days[e.date]);
    if (!sets.length) return [e];
    const starts = sets.flatMap((s) => s.acts.map((a) => a.start)).filter((t) => /^\d\d:\d\d$/.test(t)).sort();
    const acts = sets.flatMap((s) => s.acts.map((a) => ({
      venue: e.venue, type: e.type, ...(e.url ? { url: e.url } : {}), date: e.date,
      title: a.act, time: a.start, ...(/^\d\d:\d\d$/.test(a.end) ? { end: a.end } : {}), stage: s.stage, set: true,
    }))).sort((a, b) => a.time.localeCompare(b.time) || a.stage.localeCompare(b.stage));
    return [{ ...e, time: starts[0] || e.time, sets }, ...acts];
  });
}

export function setTimesText(sets) {
  return (sets || []).map((s) => s.stage + ': ' + s.acts.map((a) => shortClock(a.start) + ' ' + a.act).join(', ')).join('\n');
}
