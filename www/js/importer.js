// Import zjazdów nagranych samym telefonem: plik GPX / KML / TCX z innej apki
// albo ślad GPS z apki Snow z dnia, w którym deska nie była podłączona.
// Z punktów GPS wycinamy zjazdy: ruch w dół stoku, bez wyciągów i postojów.

import { haversine } from './logic.js';

const num = (s) => (s == null || s === '' ? null : Number(s));
const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>([^<]*)<`, 'i'));
  return m ? m[1].trim() : null;
};
const attr = (s, name) => {
  const m = s.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i'));
  return m ? m[1] : null;
};

// tekst pliku -> punkty {t, lat, lon, alt, spd}, posortowane po czasie
export function parseTrack(text) {
  const pts = [];
  const head = text.slice(0, 4000);
  if (/<gpx\b/i.test(head)) {
    const re = /<trkpt\b([^>]*)>([\s\S]*?)<\/trkpt>/gi;
    let m;
    while ((m = re.exec(text))) {
      const t = Date.parse(tag(m[2], 'time') || '');
      const sp = num(tag(m[2], 'speed'));
      pts.push({ t, lat: num(attr(m[1], 'lat')), lon: num(attr(m[1], 'lon')), alt: num(tag(m[2], 'ele')), spd: sp });
    }
  } else if (/<TrainingCenterDatabase\b/i.test(head)) {
    const re = /<Trackpoint\b[^>]*>([\s\S]*?)<\/Trackpoint>/gi;
    let m;
    while ((m = re.exec(text))) {
      pts.push({ t: Date.parse(tag(m[1], 'Time') || ''), lat: num(tag(m[1], 'LatitudeDegrees')), lon: num(tag(m[1], 'LongitudeDegrees')),
        alt: num(tag(m[1], 'AltitudeMeters')), spd: num(tag(m[1], 'Speed')) });
    }
  } else if (/<kml\b/i.test(head)) {
    // gx:Track: <when> i <gx:coord> idą parami
    const re = /<(?:gx:)?Track\b[^>]*>([\s\S]*?)<\/(?:gx:)?Track>/gi;
    let m;
    while ((m = re.exec(text))) {
      const when = [...m[1].matchAll(/<when>([^<]*)<\/when>/gi)].map((x) => Date.parse(x[1].trim()));
      const co = [...m[1].matchAll(/<gx:coord>([^<]*)<\/gx:coord>/gi)].map((x) => x[1].trim().split(/\s+/).map(Number));
      for (let i = 0; i < Math.min(when.length, co.length); i++) pts.push({ t: when[i], lon: co[i][0], lat: co[i][1], alt: co[i].length > 2 ? co[i][2] : null, spd: null });
    }
    if (!pts.length && /<LineString\b/i.test(text)) throw new Error('ten plik KML ma samą linię, bez czasu. Wyeksportuj zjazd jako GPX.');
  } else {
    throw new Error('nie rozpoznaję pliku. Obsługuję GPX, KML i TCX.');
  }
  const ok = pts.filter((p) => Number.isFinite(p.t) && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180);
  if (!ok.length) throw new Error(pts.length ? 'punkty w pliku nie mają czasu, a bez czasu nie policzę zjazdu.' : 'w pliku nie ma śladu z punktami.');
  ok.sort((a, b) => a.t - b.t);
  const out = [];
  for (const p of ok) {
    if (out.length && p.t - out[out.length - 1].t < 200) continue;   // duplikaty
    if (p.alt != null && !Number.isFinite(p.alt)) p.alt = null;
    if (p.spd != null && !(p.spd >= 0 && p.spd < 60)) p.spd = null;
    out.push(p);
  }
  fillSpeed(out);
  return out;
}

// prędkość z drogi i czasu (okno ok. ±3 s), gdy plik jej nie podaje
export function fillSpeed(pts) {
  for (let i = 0; i < pts.length; i++) {
    if (pts[i].spd != null) continue;
    let a = i;
    let b = i;
    while (a > 0 && pts[i].t - pts[a - 1].t <= 3000) a--;
    while (b < pts.length - 1 && pts[b + 1].t - pts[i].t <= 3000) b++;
    if (a === b) { if (b < pts.length - 1) b++; else if (a > 0) a--; }
    const d = haversine(pts[a], pts[b]);   // przemieszczenie, nie suma odcinków: szum GPS nie dodaje prędkości
    const dt = (pts[b].t - pts[a].t) / 1000;
    pts[i].spd = dt > 0 && dt < 30 ? d / dt : 0;
  }
  return pts;
}

const MOVE = 2.5;      // m/s (9 km/h): szybciej niż marsz z deską
const UP = 0.35;       // m/s w górę: wyciąg, nie zjazd
const GAP = 30000;     // krótszy postój nie dzieli zjazdu
const MIN_DUR = 20;    // s
const MIN_DIST = 150;  // m
const MIN_DROP = 25;   // m w pionie

// wysokość wygładzona i prędkość pionowa (okno ±10 s)
function vert(pts) {
  const n = pts.length;
  const hasAlt = pts.some((p) => p.alt != null);
  const alt = new Array(n).fill(null);
  const vz = new Array(n).fill(0);
  if (!hasAlt) return { alt, vz, hasAlt };
  for (let i = 0; i < n; i++) {
    let s = 0;
    let c = 0;
    for (let k = i; k >= 0 && pts[i].t - pts[k].t <= 10000; k--) if (pts[k].alt != null) { s += pts[k].alt; c++; }
    for (let k = i + 1; k < n && pts[k].t - pts[i].t <= 10000; k++) if (pts[k].alt != null) { s += pts[k].alt; c++; }
    alt[i] = c ? s / c : null;
  }
  for (let i = 0; i < n; i++) {
    let a = i;
    let b = i;
    while (a > 0 && pts[i].t - pts[a - 1].t <= 10000) a--;
    while (b < n - 1 && pts[b + 1].t - pts[i].t <= 10000) b++;
    const dt = (pts[b].t - pts[a].t) / 1000;
    vz[i] = dt > 2 && alt[a] != null && alt[b] != null ? (alt[b] - alt[a]) / dt : 0;
  }
  return { alt, vz, hasAlt };
}

// punkty -> zjazdy [{t0, t1, dur, dist, drop, vmax}]
export function findRuns(pts) {
  const P = pts.filter((p) => p.acc == null || p.acc <= 35).slice().sort((a, b) => a.t - b.t);
  if (P.length < 5) return [];
  if (P.some((p) => p.spd == null)) fillSpeed(P);
  const { alt, vz, hasAlt } = vert(P);
  const segs = [];
  let cur = null;
  for (let i = 0; i < P.length; i++) {
    const down = P[i].spd >= MOVE && P[i].spd < 40 && vz[i] < UP;
    if (!down) continue;
    if (cur && P[i].t - P[cur.b].t <= GAP && !climbedBetween(P, alt, cur.b, i)) cur.b = i;
    else { cur = { a: i, b: i }; segs.push(cur); }
  }
  const out = [];
  for (const s of segs) {
    const t0 = P[s.a].t;
    const t1 = P[s.b].t;
    const dur = (t1 - t0) / 1000;
    let dist = 0;
    let vmax = 0;
    for (let k = s.a; k < s.b; k++) {
      const d = haversine(P[k], P[k + 1]);
      if (P[k + 1].t - P[k].t <= 10000 && d < 150) dist += d;
    }
    for (let k = s.a; k <= s.b; k++) if (P[k].spd > vmax && P[k].spd < 40) vmax = P[k].spd;
    const drop = hasAlt && alt[s.a] != null && alt[s.b] != null ? alt[s.a] - alt[s.b] : null;
    if (dur < MIN_DUR || dist < MIN_DIST) continue;
    if (hasAlt && (drop == null || drop < MIN_DROP)) continue;
    out.push({ t0, t1, dur: Math.round(dur), dist: Math.round(dist), drop: drop == null ? null : Math.round(drop), vmax: vmax * 3.6, alt: hasAlt });
  }
  return out;
}

// między dwoma kawałkami ruchu w dół był wyciąg (wysokość poszła w górę) - to już osobne zjazdy
function climbedBetween(P, alt, a, b) {
  if (alt[a] == null) return false;
  let hi = alt[a];
  for (let k = a + 1; k <= b; k++) if (alt[k] != null && alt[k] > hi) hi = alt[k];
  return hi - alt[a] > 15;
}

// zjazd z GPS jako raport w formacie raportów ze Snowa (bez danych z deski)
export function runReport(r, src, name) {
  const b = src === 'gps' ? 'gps' : 'gpx';
  return { t: 'run', b, i: Math.round(r.t0 / 1000), ms: 0, tsr: r.t0, dur: r.dur, src: b, file: name || null, drop: r.drop, gdist: r.dist };
}

// nie dubluj zjazdów, które Snow już nagrał (albo które już raz zaimportowano)
export function freshRuns(runs, existing) {
  return runs.filter((r) => !existing.some((e) => {
    if (e.t !== 'run' || !e.tsr) return false;
    const e1 = e.tsr + (e.dur || 0) * 1000;
    const ov = Math.min(e1, r.t1) - Math.max(e.tsr, r.t0);
    return ov > 0.3 * Math.min(e1 - e.tsr || 1, r.t1 - r.t0);
  }));
}
