(function (global) {
  'use strict';

  var UH_LOGO = 'https://a.espncdn.com/i/teamlogos/ncaa/500/62.png';
  var TEAMS = [
    { slug: 'football', label: 'Warriors Football', name: 'Hawaii Rainbow Warriors', abbr: 'HAW', re: /rainbow warriors football|hawai.i (rainbow warriors )?football/i, sport: 'football', venue: 'Ching Athletics Complex', colors: ['#024731', '#a7a9ac'],
      espn: { sport: 'football', league: 'college-football', id: '62' }, season: { kind: 'espn' }, form: { kind: 'espn' },
      logo: UH_LOGO, schedule: 'https://hawaiiathletics.com/sports/football/schedule',
      club: 'Hawaii Rainbow Warriors Football', opens: 'late August', wiki: { title: 'Hawaii Rainbow Warriors football', startYear: true } },
    { slug: 'basketball', label: 'Warriors Basketball', name: 'Hawaii Rainbow Warriors', abbr: 'HAW', re: /rainbow warriors men'?s basketball|rainbow warriors basketball/i, sport: 'basketball', venue: 'Stan Sheriff Center', colors: ['#024731', '#000000'],
      espn: { sport: 'basketball', league: 'mens-college-basketball', id: '62' }, season: { kind: 'espn' }, form: { kind: 'espn' },
      logo: UH_LOGO, schedule: 'https://hawaiiathletics.com/sports/mens-basketball/schedule',
      club: 'Hawaii Rainbow Warriors Mens Basketball', opens: 'early November', wiki: { title: "Hawaii Rainbow Warriors men's basketball", startYear: true } },
    { slug: 'volleyball', label: 'Wahine Volleyball', name: 'Hawaii Rainbow Wahine', abbr: 'HAW', re: /women'?s volleyball|rainbow wahine volleyball/i, sport: 'volleyball', venue: 'Stan Sheriff Center', colors: ['#024731', '#ffffff'],
      espn: { sport: 'volleyball', league: 'womens-college-volleyball', id: '62' }, season: { kind: 'espn' }, form: { kind: 'espn' },
      logo: UH_LOGO, schedule: 'https://hawaiiathletics.com/sports/womens-volleyball/schedule',
      club: 'Hawaii Rainbow Warriors Womens Volleyball', opens: 'late August', wiki: { title: 'Hawaii Rainbow Wahine volleyball', startYear: true } },
  ];

  var TM_EXCLUDE = /season tickets?|parking|suite|\btours?\b|ticket packages?|vip (upgrade|package|tailgate)|club (level|seating)|^half price:|\b\d+[- ]day pass|grounds pass|all[- ]session|mini[- ]plan|lawn chair|cabana/i;
  var VENUES = {
    'Maui Arts & Cultural Center': {
      geo: [20.8927, -156.4804],
      capacity: 5000,
      type: 'arts',
      cssVar: '--v-macc',
      color: '#ea8686',
      url: 'https://mauiarts.org/events',
      icon: 'marks/venues/mauiarts.org.png',
      tm: { id: 'KovZpZA1aEAA', match: '', fallbackUrl: 'https://mauiarts.org/events', exclude: TM_EXCLUDE, secondary: true },
      alias: /maui arts|\bmacc\b|castle theater|mccoy studio|a&b amphitheater/i,
    },
    'ʻĪao Theater': {
      geo: [20.88929, -156.50227],
      capacity: 350,
      type: 'arts',
      cssVar: '--v-iao',
      color: '#eac086',
      url: 'https://www.mauionstage.com/',
      tm: { id: 'KovZ917AVGO', match: '', fallbackUrl: 'https://www.mauionstage.com/', exclude: TM_EXCLUDE, secondary: true },
      alias: /iao theater|maui onstage/i,
    },
    'Hale Hōʻikeʻike': {
      geo: [20.88604, -156.50788],
      capacity: 200,
      type: 'community',
      cssVar: '--v-bailey',
      color: '#e1ea86',
      url: 'https://mauimuseum.org/events',
      icon: 'marks/venues/mauimuseum.org.png',
      feed: { kind: 'icsfile', url: 'https://calendar.google.com/calendar/ical/c_1fc5647f076988d8a12b088af23ee31a9be3fba581a6cac2b4652568ddf94b83@group.calendar.google.com/public/basic.ics', drop: /museum closed|\bclosed\b|birthday|\bholiday\b/i },
      alias: /hale h[oō].?ike.?ike|bailey house|maui historical/i,
    },
    'ProArts Playhouse': {
      area: 'town',
      geo: [20.74933, -156.45697],
      capacity: 70,
      type: 'arts',
      cssVar: '--v-proarts',
      color: '#b8ea86',
      url: 'https://proartsmaui.org/events/',
      icon: 'marks/venues/proartsmaui.org.jpg',
      feed: { kind: 'tribe', url: 'https://proartsmaui.org/wp-json/tribe/events/v1/events', maxRepeat: 30 },
      alias: /proarts/i,
    },
    'Mulligans on the Blue': {
      area: 'town',
      geo: [20.6898, -156.4393],
      capacity: 200,
      type: 'concert',
      cssVar: '--v-mulligans',
      color: '#86ea86',
      url: 'https://mulligansontheblue.com/events/',
      icon: 'marks/venues/mulligansontheblue.com.jpg',
      feed: { kind: 'tribe', url: 'https://mulligansontheblue.com/wp-json/tribe/events/v1/events', maxRepeat: 30 },
      alias: /mulligans/i,
    },
    'Da Playground': {
      area: 'town',
      geo: [20.7905, -156.5125],
      capacity: 500,
      type: 'concert',
      cssVar: '--v-playground',
      color: '#86eadc',
      url: 'https://www.daplaygroundmaui.com/collections/tickets',
      icon: 'marks/venues/daplaygroundmaui.com.jpg',
      alias: /da playground/i,
    },
    'Pacific Whale Foundation': {
      area: 'town',
      geo: [20.79278, -156.51188],
      capacity: 2000,
      type: 'community',
      cssVar: '--v-pwf',
      color: '#86c0ea',
      url: 'https://pacificwhale.org/how-you-can-help/events/',
      icon: 'marks/venues/pacificwhale.org.png',
      feed: { kind: 'cards', url: 'https://pacificwhale.org/how-you-can-help/events/', item: '<article class="list-item list-item--event', title: /<a href="([^"]+)" class="list-item__link">[\s\S]*?<h1 class="list-item__title[^"]*">\s*([^<]+?)\s*<\/h1>/, when: /<time>([^<]+)<\/time>/, drop: /webinar|\bvolunteer/i },
      alias: /pacific whale|maui whale festival|world whale day/i,
    },
    'Lahaina Civic Center': {
      area: 'town',
      geo: [20.9044, -156.68367],
      capacity: 2400,
      type: 'sports',
      cssVar: '--v-civic',
      color: '#86a4ea',
      url: 'https://mauiinvitational.com/',
      icon: 'marks/venues/mauiinvitational.com.png',
      tm: { id: 'Za5ju3rKuqZDenu1kVogavqyiltejGA787', match: '', fallbackUrl: 'https://mauiinvitational.com/', exclude: TM_EXCLUDE },
      feed: { kind: 'jsonld', url: 'https://mauiinvitational.com/' },
      alias: /lahaina civic/i,
    },
    'Lahaina Cannery Mall': {
      area: 'town',
      geo: [20.88631, -156.68416],
      capacity: 500,
      type: 'community',
      cssVar: '--v-cannery',
      color: '#a786ea',
      url: 'https://lahainacannerymall.com/entertainment/',
      feed: { kind: 'tribe', url: 'https://lahainacannerymall.com/wp-json/tribe/events/v1/events', maxRepeat: 30 },
      alias: /lahaina cannery/i,
    },
    'Hui Noʻeau': {
      area: 'town',
      geo: [20.87054, -156.32155],
      capacity: 300,
      type: 'arts',
      cssVar: '--v-hui',
      color: '#d686ea',
      url: 'https://www.huinoeau.com/exhibitions',
      icon: 'marks/venues/huinoeau.com.png',
      feed: { kind: 'squarespace', url: 'https://www.huinoeau.com/exhibitions', drop: /call for|proposals/i },
      alias: /hui no.?eau/i,
    },
    'Haleakalā National Park': {
      area: 'town',
      geo: [20.71511, -156.24981],
      capacity: 300,
      type: 'community',
      cssVar: '--v-haleakala',
      color: '#ea86d9',
      url: 'https://www.nps.gov/hale/planyourvisit/calendar.htm',
      icon: 'marks/venues/nps.gov.png',
      feed: { kind: 'nps', url: 'https://developer.nps.gov/api/v1/events?parkCode=hale', drop: /sunrise orientation/i },
      alias: /haleakal[aā]/i,
    },
    'Lānaʻi Culture & Heritage Center': {
      area: 'town',
      geo: [20.82607, -156.91803],
      capacity: 100,
      type: 'community',
      cssVar: '--v-lanai',
      color: '#ea869f',
      url: 'https://lanaichc.org/our-events/',
      icon: 'marks/venues/lanaichc.org.png',
      feed: { kind: 'tribe', url: 'https://lanaichc.org/wp-json/tribe/events/v1/events' },
      alias: /l[aā]na.?i culture/i,
    },
  };

  var FEEDS = [];

  var DEFAULT_ON = ['Maui Arts & Cultural Center', 'ʻĪao Theater', 'Hale Hōʻikeʻike', 'ProArts Playhouse', 'Mulligans on the Blue', 'Da Playground', 'Pacific Whale Foundation', 'Lahaina Civic Center', 'Lahaina Cannery Mall', 'Hui Noʻeau', 'Haleakalā National Park', 'Lānaʻi Culture & Heritage Center'];
  var DEFAULT_OFF = [];
  var PREFS_KNOWN_FROM = null;

  var TYPES = [
    { key: 'concert', label: 'Concerts', title: 'Live music — the MACC’s touring shows, Da Playground, Mulligans' },
    { key: 'sports', label: 'Sports', title: 'The Maui Invitational at the Lahaina Civic Center; the Rainbow Warriors and Wahine in the Teams view' },
    { key: 'arts', label: 'Arts & Theater', title: 'The MACC, the ʻĪao Theater, ProArts and Hui Noʻeau — plays, dance, film, the exhibitions' },
    { key: 'community', label: 'Community', title: 'The museums’ talks and festivals, the whale days, the park’s programmes, the mall’s hula' },
  ];
  var MOVIE_VENUE = null;

  var CODE_LENGTH = 5;
  var REGISTRY = [
    ['venue', 'Maui Arts & Cultural Center'], ['venue', 'ʻĪao Theater'], ['venue', 'Hale Hōʻikeʻike'], ['venue', 'ProArts Playhouse'], ['venue', 'Mulligans on the Blue'], ['venue', 'Da Playground'], ['venue', 'Pacific Whale Foundation'], ['venue', 'Lahaina Civic Center'], ['venue', 'Lahaina Cannery Mall'], ['venue', 'Hui Noʻeau'], ['venue', 'Haleakalā National Park'], ['venue', 'Lānaʻi Culture & Heritage Center'],
    ['badge', 'concert'], ['badge', 'sports'], ['badge', 'arts'], ['badge', 'community'],
    ['team', 'football'], ['team', 'basketball'], ['team', 'volleyball'],
    ['cap', 'stadium'], ['cap', 'arena'], ['cap', 'hall'], ['cap', 'room'],
  ];

  var WORDS = {
    teamCity: 'Hawaii',
    presetDefault: 'Every venue on the island — Kahului and Wailuku, the south and west shores, Upcountry, Haleakalā and Lānaʻi — every team and type',
    presetNeighborhood: 'Central Maui only — the MACC, the ʻĪao Theater and Hale Hōʻikeʻike',
    presetBig: 'Only the places that hold 2,000 or more — the MACC and the Lahaina Civic Center',
    phrases: { all: 'Showing everything.', none: 'Showing nothing yet — open Filter and pick some venues.', neighborhood: 'Showing Central Maui only — Kahului and Wailuku.', big: 'Showing the big venues only — the MACC and the Lahaina Civic Center.' },
  };

  function nthWeekday(y, month, weekday, n) { var d = new Date(y, month, 1); while (d.getDay() !== weekday) d.setDate(d.getDate() + 1); d.setDate(d.getDate() + (n - 1) * 7); return d; }
  function lastMonday(y, month) { var d = new Date(y, month + 1, 0); while (d.getDay() !== 1) d.setDate(d.getDate() - 1); return d; }
  function easter(y) {
    var a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    var h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    var month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(y, month - 1, day);
  }
  var HOLIDAYS = function (y) {
    var gf = easter(y); gf.setDate(gf.getDate() - 2);
    return [
      [new Date(y, 0, 1), "New Year's Day"],
      [nthWeekday(y, 0, 1, 3), 'Martin Luther King Jr. Day'],
      [nthWeekday(y, 1, 1, 3), "Presidents' Day"],
      [new Date(y, 2, 26), 'Prince Kūhiō Day'],
      [gf, 'Good Friday'],
      [lastMonday(y, 4), 'Memorial Day'],
      [new Date(y, 5, 11), 'King Kamehameha I Day'],
      [new Date(y, 6, 4), 'Independence Day'],
      [nthWeekday(y, 7, 5, 3), 'Statehood Day'],
      [nthWeekday(y, 8, 1, 1), 'Labor Day'],
      [new Date(y, 10, 11), 'Veterans Day'],
      [nthWeekday(y, 10, 4, 4), 'Thanksgiving'],
      [new Date(y, 11, 25), 'Christmas Day'],
    ];
  };

  global.LQACity = {
    key: 'maui',
    name: 'Maui',
    site: 'https://maui.here.events/',
    userAgent: 'Mozilla/5.0 (compatible; maui-events/1.0; +https://maui.here.events/)',
    tz: 'Pacific/Honolulu', tzName: 'Hawaii',
    state: 'Hawaii', stateOutline: null,
    ics: { name: 'Maui Events', short: 'Maui Events', teams: 'Hawaiʻi teams — every season', prodid: '-//here.events//maui-events//EN', uidDomain: 'fosdal.net',
      desc: 'Upcoming events on Maui — the Maui Arts & Cultural Center\, the ʻĪao Theater\, Hale Hōʻikeʻike\, ProArts\, Mulligans\, Da Playground\, the Pacific Whale Foundation\, the Lahaina Civic Center and Cannery Mall\, Hui Noʻeau\, Haleakalā and Lānaʻi' },
    teams: TEAMS,
    map: {
      kind: 'island',
      country: 'USA',
      land: [[20.8, -156.3], [20.83, -156.92], [21.13, -157.0]],
      far: [[20.55, -156.6]],
      labels: [
        { name: 'Kahului', lat: 20.889, lon: -156.474, anchor: 'start', dy: -6 },
        { name: 'Wailuku', lat: 20.891, lon: -156.506, anchor: 'end', dy: -6 },
        { name: 'Kīhei', lat: 20.765, lon: -156.446, anchor: 'end' },
        { name: 'Wailea', lat: 20.69, lon: -156.44, anchor: 'end' },
        { name: 'Māʻalaea', lat: 20.793, lon: -156.512, anchor: 'end', dy: 12 },
        { name: 'Lahaina', lat: 20.878, lon: -156.682, anchor: 'end' },
        { name: 'Kāʻanapali', lat: 20.925, lon: -156.694, anchor: 'end', dy: -4 },
        { name: 'Pāʻia', lat: 20.903, lon: -156.37, anchor: 'start', dy: -6 },
        { name: 'Makawao', lat: 20.857, lon: -156.313, anchor: 'start' },
        { name: 'Hāna', lat: 20.758, lon: -155.99, anchor: 'start' },
        { name: 'Lānaʻi City', lat: 20.828, lon: -156.92, anchor: 'start', dy: 12 },
        { name: 'Kaunakakai', lat: 21.093, lon: -157.023, anchor: 'start', dy: 12 },
        { name: 'Haleakalā', lat: 20.71, lon: -156.253, kind: 'peak' },
        { name: 'Puʻu Kukui', lat: 20.89, lon: -156.587, kind: 'peak' },
      ],
    },
    venues: VENUES,
    feeds: FEEDS,
    defaultOn: DEFAULT_ON,
    defaultOff: DEFAULT_OFF,
    prefsKnownFrom: PREFS_KNOWN_FROM,
    types: TYPES,
    movieVenue: MOVIE_VENUE,
    groundsVenue: null,
    codeLength: CODE_LENGTH,
    registry: REGISTRY,
    words: WORDS,
    holidays: HOLIDAYS,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
