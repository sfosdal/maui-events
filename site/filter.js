(function (global) {
  'use strict';

  var CITY = global.LQACity;
  if (!CITY) throw new Error('city.js must load before filter.js');
  var TEAMS = CITY.teams;
  var TEAM_BY_SLUG = {};
  TEAMS.forEach(function (t) { TEAM_BY_SLUG[t.slug] = t; });
  function venueTable(field) {
    var out = {};
    Object.keys(CITY.venues).forEach(function (v) { if (CITY.venues[v][field] !== undefined) out[v] = CITY.venues[v][field]; });
    return out;
  }

  var TYPE_VENUE_DEFAULT = venueTable('type');
  var TYPE_KEYS_OK = { concert: 1, sports: 1, arts: 1, movie: 1, community: 1, expo: 1, bar: 1 };
  (CITY.types || []).forEach(function (t) { TYPE_KEYS_OK[t.key] = 1; });
  function eventType(e) {
    var title = e.title || '';
    if (e.type === 'bar') return 'bar';
    if (e.movie) return 'movie';
    if (TEAMS.some(function (t) { return t.re.test(title); }) || /\bvs\.?\s/i.test(title)) return 'sports';
    var src = e.type && TYPE_KEYS_OK[e.type] ? e.type : '';
    if (src && src !== 'community') return src;
    if (/movie night|\bfilm\b|screening/i.test(title)) return 'movie';
    if (/ballet|opera|symphon|orchestra|philharmon|theatre|theater|musical|broadway|shakespeare|comedy|stand-?up|improv|dance|cirque|on ice|preview performance|opening night|matinee|open caption|sensory-friendly|audio described/i.test(title)) return 'arts';
    if (src) return src;
    if (/convention|\bexpo\b|\bcon\b|trade ?show|home show|boat show|card show|record show|book fair|gem & jewelry|bridal|craft (fair|show|uprising)|comic ?con/i.test(title)) return 'expo';
    if (/workshop|\bclass(es)?\b|intro to|open session|\b[A-Z]{2}\s?\d{3}:|festival|fest[aá]l|\bfair\b|\bexpo\b|market|convention|summit|celebration|ceremony|\bwalk\b|\brun\b|parade/i.test(title)) return 'community';
    if (/concert|\btour\b|live music|\bdj\b|\blive\b/i.test(title)) return 'concert';
    return TYPE_VENUE_DEFAULT[e.venue] || 'community';
  }

  var VENUE_ICON = venueTable('icon');
  var VENUE_COLOR = venueTable('color');

  var VENUE_CAPACITY = venueTable('capacity');

  function ticketState(e) {
    if (e.soldOut) return 'soldout';
    var t = e.tickets;
    if (!t || t.box == null || t.box <= 0) return '';
    var cap = e.capacity || VENUE_CAPACITY[e.venue];
    return t.box <= (cap ? Math.ceil(cap * 0.05) : 100) ? 'nearly' : '';
  }

  var CAP_BANDS = [
    { key: 'stadium', label: 'Stadiums', note: '40K+', min: 40000, max: Infinity },
    { key: 'arena', label: 'Arenas & Grounds', note: '5K\u201340K', min: 5000, max: 40000 },
    { key: 'hall', label: 'Halls', note: '800\u20135K', min: 800, max: 5000 },
    { key: 'room', label: 'Small Venues', note: 'under 800', min: 0, max: 800 },
  ];
  function bandOf(venue) {
    var c = VENUE_CAPACITY[venue] || 0;
    for (var i = 0; i < CAP_BANDS.length; i++) if (c >= CAP_BANDS[i].min && c < CAP_BANDS[i].max) return CAP_BANDS[i].key;
    return 'room';
  }

  var VENUE_AREA = venueTable('area');
  var VENUE_FESTIVAL = venueTable('festival');

  function slugify(s) {
    return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }

  function isNight(e) {
    if (!e.time) return false;
    var h = parseInt(e.time, 10);
    return h >= 16 || h < 5;
  }
  function matchesFilter(e, mode) {
    mode = mode || {};
    var venueMode = mode.venueMode || {}, badgeMode = mode.badgeMode || {}, teamMode = mode.teamMode || {}, capMode = mode.capMode || {};
    var band = bandOf(e.venue), type = eventType(e), title = e.title || '';
    if (mode.soldOnly && !ticketState(e)) return false;
    if (mode.nightOnly && !isNight(e)) return false;
    var k, anySpecific = false, anyType = false, anyBand = false;
    for (k in teamMode) {
      if (teamMode[k] === 'in') anySpecific = true;
      if (teamMode[k] && TEAM_BY_SLUG[k] && TEAM_BY_SLUG[k].re.test(title)) return teamMode[k] === 'in';
    }
    for (k in venueMode) if (venueMode[k] === 'in') anySpecific = true;
    if (venueMode[e.venue]) return venueMode[e.venue] === 'in';
    if (anySpecific) return false;
    if (badgeMode[type] === 'ex' || capMode[band] === 'ex') return false;
    for (k in badgeMode) if (badgeMode[k] === 'in') anyType = true;
    for (k in capMode) if (capMode[k] === 'in') anyBand = true;
    return (!anyType || badgeMode[type] === 'in') && (!anyBand || capMode[band] === 'in');
  }

  var CODE_LENGTH = CITY.codeLength;
  var REGISTRY = CITY.registry;
  var GROUP_MAP = { venue: 'venueMode', badge: 'badgeMode', team: 'teamMode', cap: 'capMode' };
  var BIG = typeof BigInt === 'function';
  var DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
  var EXACT = '_';
  function maskOf(mode, which) {
    var mask = BIG ? BigInt(0) : 0;
    REGISTRY.forEach(function (entry, i) {
      var map = mode[GROUP_MAP[entry[0]]] || {};
      if (map[entry[1]] !== which) return;
      if (BIG) mask += BigInt(1) << BigInt(i); else mask += Math.pow(2, i);
    });
    var code = mask.toString(36).toUpperCase();
    while (code.length < CODE_LENGTH) code = '0' + code;
    return BIG && mask > BigInt(Number.MAX_SAFE_INTEGER) ? EXACT + code : code;
  }
  function parseMask(text) {
    var s = String(text).toLowerCase(), exact = s.charAt(0) === EXACT, i, d, n = 0;
    if (exact) s = s.slice(1);
    if (!exact || !BIG) {
      var f = parseInt(s, 36);
      if (isNaN(f) || f < 0) return null;
      return BIG ? BigInt(f) : f;
    }
    var m = BigInt(0), b36 = BigInt(36);
    for (i = 0; i < s.length; i++) {
      d = DIGITS.indexOf(s.charAt(i));
      if (d < 0) break;
      m = m * b36 + BigInt(d); n++;
    }
    return n ? m : null;
  }
  function bitOf(mask, i) {
    return BIG ? ((mask >> BigInt(i)) & BigInt(1)) === BigInt(1) : Math.floor(mask / Math.pow(2, i)) % 2 === 1;
  }
  function encodeFilterCode(mode) {
    var ex = maskOf(mode, 'ex'), inn = maskOf(mode, 'in');
    return /^0+$/.test(inn) ? ex : ex + '.' + inn;
  }
  function parseFilterCode(code) {
    var mode = { venueMode: {}, badgeMode: {}, teamMode: {}, capMode: {} };
    var parts = String(code).split('.');
    var masks = [parseMask(parts[0]), parts.length > 1 ? parseMask(parts[1]) : (BIG ? BigInt(0) : 0)];
    if (masks[0] === null || masks[1] === null) return null;
    REGISTRY.forEach(function (entry, i) {
      if (bitOf(masks[0], i)) mode[GROUP_MAP[entry[0]]][entry[1]] = 'ex';
      else if (bitOf(masks[1], i)) mode[GROUP_MAP[entry[0]]][entry[1]] = 'in';
    });
    return mode;
  }

  var TYPE_WORDS = {
    concert: 'concert concerts music show', sports: 'sports game games home game',
    arts: 'arts art theater theatre', movie: 'movie movies film cinema',
    community: 'community festival festivals fair',
    expo: 'expo expos convention conventions conference trade show',
    bar: 'bar bars pub nightlife trivia karaoke happy hour watch party',
  };
  var SPORT_WORDS = {
    mariners: 'baseball mlb', storm: 'basketball wnba', seahawks: 'football nfl',
    reign: 'soccer nwsl', sounders: 'soccer mls', kraken: 'hockey nhl', torrent: 'hockey pwhl',
  };
  function matchesSearch(e, q) {
    var words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    var title = e.title || '';
    var hay = [e.venue || '', title, TYPE_WORDS[eventType(e)] || '', e.festival || ''];
    TEAMS.forEach(function (t) {
      if (t.re.test(title)) hay.push(t.label + ' home game ' + (SPORT_WORDS[t.slug] || ''));
    });
    hay = hay.join(' ').toLowerCase();
    return words.every(function (w) { return hay.indexOf(w) !== -1; });
  }
  var S_KEY = [0x4c, 0x51, 0x41, 0x21, 0x37, 0x6b];
  function encodeSearch(q) {
    var bytes = unescape(encodeURIComponent(String(q || '')));
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes.charCodeAt(i) ^ S_KEY[i % S_KEY.length]);
    return btoa(out).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function decodeSearch(code) {
    try {
      var bytes = atob(String(code || '').replace(/-/g, '+').replace(/_/g, '/'));
      var out = '';
      for (var i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes.charCodeAt(i) ^ S_KEY[i % S_KEY.length]);
      return decodeURIComponent(escape(out));
    } catch (e) { return ''; }
  }

  var TYPE_COLOR = { concert: '#f0806a', sports: '#f2d21b', arts: '#d63a4f', movie: '#8b9db0', community: '#e660a8', expo: '#4fd1c5', bar: '#e3ad3c' };

  function parseYmd(s) { var p = String(s).split('-'); return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])); }
  function seriesBase(e) { var t = String(e.title || ''); return VENUE_FESTIVAL[e.venue] ? e.venue : e.venue === 'Seattle Rep' ? t.split(':')[0] : t; }
  function seriesKey(e) { return e.venue + '|' + seriesBase(e).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
  function seriesLabel(s) {
    var f = function (d) { return parseYmd(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); };
    return seriesBase(s.events[0]).trim() + ' — ' + s.events.length + ' ' + (eventType(s.events[0]) === 'sports' ? 'games' : 'nights') + ' · ' + f(s.start) + ' – ' + f(s.end);
  }
  function findSeries(list) {
    var groups = {};
    list.forEach(function (e) {
      delete e.series;
      if (e.movie || e.set) return;
      var k = seriesKey(e);
      (groups[k] = groups[k] || []).push(e);
    });
    var all = [];
    var flush = function (run) {
      if (run.length < 2) return;
      var s = { venue: run[0].venue, start: run[0].date, end: run[run.length - 1].date, events: run };
      var span = Math.round((parseYmd(s.end) - parseYmd(s.start)) / 86400e3);
      var daily = run.length / (span + 1) >= 4 / 7;
      s.lane = !(daily && span >= 7);
      run.forEach(function (e, i) { e.series = { s: s, n: i + 1, total: run.length }; });
      all.push(s);
    };
    Object.keys(groups).forEach(function (k) {
      var evs = groups[k].sort(function (a, b) { return (a.date + (a.time || '')) < (b.date + (b.time || '')) ? -1 : 1; });
      var run = [evs[0]];
      for (var i = 1; i < evs.length; i++) {
        var gap = Math.round((parseYmd(evs[i].date) - parseYmd(evs[i - 1].date)) / 86400e3);
        if (gap <= 2) run.push(evs[i]); else { flush(run); run = [evs[i]]; }
      }
      flush(run);
    });
    all.sort(function (a, b) { return a.start < b.start ? -1 : a.start > b.start ? 1 : 0; });
    all.forEach(function (s, i) { s.id = i; });
    return all;
  }

  function assignLanes(items, maxLanes) {
    var laneEnd = [];
    var cap = maxLanes > 0 ? maxLanes : Infinity;
    items.forEach(function (it) {
      for (var l = 0; ; l++) {
        if (l >= cap) { it.lane = cap - 1; it.merged = true; laneEnd[it.lane] = Math.max(laneEnd[it.lane], it.to); break; }
        if (laneEnd[l] == null || laneEnd[l] < it.from) { laneEnd[l] = it.to; it.lane = l; break; }
      }
    });
    return laneEnd;
  }

  var SVG_NS = 'http://www.w3.org/2000/svg';
  function drawSeriesGraph(container, rows, opts) {
    var old = container.querySelector('.series-graph');
    if (old) old.remove();
    var byId = {};
    rows.forEach(function (r, i) {
      var k = r.series.id;
      if (!byId[k]) byId[k] = { s: r.series, els: [], idx: [] };
      byId[k].els.push(r.el); byId[k].idx.push(i);
    });
    var items = Object.keys(byId).map(function (k) {
      var it = byId[k], s = it.s;
      it.before = s.start < opts.firstDate; it.after = s.end > opts.lastDate;
      it.from = it.before ? -1 : it.idx[0]; it.to = it.after ? rows.length : it.idx[it.idx.length - 1];
      return it;
    }).sort(function (a, b) { return a.from - b.from; });
    var laneEnd = assignLanes(items, opts.maxLanes);
    if (opts.onLanes) opts.onLanes(laneEnd.length);
    if (!items.length) return 0;
    var box = container.getBoundingClientRect();
    var gx = typeof opts.gutterX === 'function' ? opts.gutterX(box) : opts.gutterX;
    var laneW = opts.laneWidth, b = opts.bend || 24, h = opts.hug || 0;
    var top = h + b, bot = h + b;
    var f = function (v) { return Math.round(v * 10) / 10; };
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'series-graph');
    svg.setAttribute('width', box.width);
    svg.setAttribute('height', box.height);
    svg.setAttribute('aria-hidden', 'true');
    var defs = null;
    var trunk = {};
    var merged = {};
    items.forEach(function (it) { if (it.merged) merged[it.lane] = true; });
    items.forEach(function (it, idx) {
      var pts = it.els.map(function (el) { var r = el.getBoundingClientRect(); return { x: r.right - box.left - 1, y: r.top + r.height / 2 - box.top }; });
      var x = f(gx + it.lane * laneW + laneW / 2);
      var n = pts.length;
      var d = '';
      if (it.before) {
        var leadEnd = f(pts[0].y - top);
        var group = it.els[0].closest(opts.groupSelector || '.day-row');
        var leadStart = group ? f(Math.max(0, group.getBoundingClientRect().top - box.top)) : 0;
        if (leadEnd > leadStart) {
          if (!defs) { defs = document.createElementNS(SVG_NS, 'defs'); svg.appendChild(defs); }
          var gid = 'sg-fade-' + idx + '-' + Math.round(Math.random() * 1e6);
          var grad = document.createElementNS(SVG_NS, 'linearGradient');
          grad.setAttribute('id', gid);
          grad.setAttribute('gradientUnits', 'userSpaceOnUse');
          grad.setAttribute('x1', 0); grad.setAttribute('x2', 0);
          grad.setAttribute('y1', leadStart); grad.setAttribute('y2', leadEnd);
          [[0, 0], [1, 1]].forEach(function (s) {
            var stop = document.createElementNS(SVG_NS, 'stop');
            stop.setAttribute('offset', s[0]);
            stop.style.stopColor = opts.color(it.s);
            stop.setAttribute('stop-opacity', s[1]);
            grad.appendChild(stop);
          });
          defs.appendChild(grad);
          var lead = document.createElementNS(SVG_NS, 'path');
          lead.setAttribute('class', 'sg-line');
          lead.setAttribute('d', 'M' + x + ' ' + leadStart + ' L' + x + ' ' + leadEnd);
          lead.style.stroke = 'url(#' + gid + ')';
          svg.appendChild(lead);
        }
        d = 'M' + x + ' ' + Math.max(leadStart, leadEnd);
      }
      pts.forEach(function (p, i) {
        var starts = i === 0 && !it.before, ends = i === n - 1 && !it.after;
        var px = f(p.x), py = f(p.y);
        var hi = f(py - h), lo = f(py + h);
        if (starts) d += 'M' + px + ' ' + py + ' L' + px + ' ' + lo;
        else d += ' L' + x + ' ' + f(py - top) + ' C' + x + ' ' + f(py - h - b / 2) + ' ' + px + ' ' + f(py - h - b / 2) + ' ' + px + ' ' + hi
          + ' L' + px + ' ' + (ends ? py : lo);
        if (!ends) d += ' C' + px + ' ' + f(py + h + b / 2) + ' ' + x + ' ' + f(py + h + b / 2) + ' ' + x + ' ' + f(py + bot);
      });
      if (it.after) d += ' L' + x + ' ' + f(box.height);
      if (d.indexOf('C') < 0 && d.indexOf('L') < 0) return;
      if (merged[it.lane]) {
        var t0 = it.before ? 0 : pts[0].y + bot, t1 = it.after ? box.height : pts[n - 1].y - top;
        if (t1 > t0) (trunk[it.lane] = trunk[it.lane] || []).push([t0, t1]);
      }
      var path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('class', 'sg-line');
      path.setAttribute('d', d);
      path.style.stroke = opts.color(it.s);
      if (opts.edgeColor) {
        if (!defs) { defs = document.createElementNS(SVG_NS, 'defs'); svg.appendChild(defs); }
        var eid = 'sg-edge-' + idx + '-' + Math.round(Math.random() * 1e6);
        var eg = document.createElementNS(SVG_NS, 'linearGradient');
        eg.setAttribute('id', eid);
        eg.setAttribute('gradientUnits', 'userSpaceOnUse');
        eg.setAttribute('x1', f(pts[0].x)); eg.setAttribute('x2', x); eg.setAttribute('y1', 0); eg.setAttribute('y2', 0);
        [[0, opts.edgeColor(it.s)], [1, opts.color(it.s)]].forEach(function (st) {
          var stop = document.createElementNS(SVG_NS, 'stop');
          stop.setAttribute('offset', st[0]);
          stop.style.stopColor = st[1];
          eg.appendChild(stop);
        });
        defs.appendChild(eg);
        path.style.stroke = 'url(#' + eid + ')';
      }
      if (opts.label) {
        var tip = document.createElementNS(SVG_NS, 'title');
        tip.textContent = opts.label(it.s);
        path.appendChild(tip);
      }
      svg.appendChild(path);
    });
    Object.keys(trunk).forEach(function (l) {
      var x = f(gx + Number(l) * laneW + laneW / 2);
      var edges = [];
      trunk[l].forEach(function (iv) { edges.push([iv[0], 1]); edges.push([iv[1], -1]); });
      edges.sort(function (a, b) { return a[0] - b[0] || b[1] - a[1]; });
      var depth = 0, from = null;
      edges.forEach(function (e) {
        var was = depth; depth += e[1];
        if (was < 2 && depth >= 2) from = e[0];
        else if (was >= 2 && depth < 2 && from != null) {
          var t = document.createElementNS(SVG_NS, 'path');
          t.setAttribute('class', 'sg-line sg-trunk');
          t.setAttribute('d', 'M' + x + ' ' + f(from) + ' L' + x + ' ' + f(e[0]));
          svg.appendChild(t);
          from = null;
        }
      });
    });
    container.appendChild(svg);
    return laneEnd.length;
  }

  function pagesToShow(total, page, slots) {
    var i, all = [];
    if (total <= slots) { for (i = 0; i < total; i++) all.push(i); return all; }
    var shown = {};
    shown[0] = shown[total - 1] = shown[page] = true;
    var keys = function () { return Object.keys(shown).map(Number).sort(function (a, b) { return a - b; }); };
    var rendered = function () {
      var k = keys(), n = k.length;
      for (var j = 1; j < k.length; j++) if (k[j] - k[j - 1] > 1) n++;
      return n;
    };
    for (var r = 1; r < total; r++) {
      var added = false;
      [page - r, page + r].forEach(function (p) {
        if (p <= 0 || p >= total - 1 || shown[p]) return;
        shown[p] = true;
        if (rendered() > slots) delete shown[p]; else added = true;
      });
      if (!added) break;
    }
    return keys();
  }

  global.LQAFilter = {
    TYPE_COLOR: TYPE_COLOR,
    findSeries: findSeries,
    assignLanes: assignLanes,
    seriesLabel: seriesLabel,
    drawSeriesGraph: drawSeriesGraph,
    pagesToShow: pagesToShow,
    TEAMS: TEAMS,
    TEAM_BY_SLUG: TEAM_BY_SLUG,
    VENUE_ICON: VENUE_ICON,
    VENUE_COLOR: VENUE_COLOR,
    VENUE_CAPACITY: VENUE_CAPACITY,
    CAP_BANDS: CAP_BANDS,
    bandOf: bandOf,
    VENUE_AREA: VENUE_AREA,
    VENUE_FESTIVAL: VENUE_FESTIVAL,
    slugify: slugify,
    eventType: eventType,
    matchesFilter: matchesFilter,
    ticketState: ticketState,
    isNight: isNight,
    matchesSearch: matchesSearch,
    encodeSearch: encodeSearch,
    decodeSearch: decodeSearch,
    encodeFilterCode: encodeFilterCode,
    parseFilterCode: parseFilterCode,
  };
})(typeof window !== 'undefined' ? window : globalThis);
