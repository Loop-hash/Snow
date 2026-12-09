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
const UP = 0.5;        // m/s w górę (średnio z ±20 s): wyciąg, nie zjazd. Wysokość z GPS szumi, więc z zapasem
const GAP = 180000;    // postój albo dziura w GPS do 3 min nie dzieli zjazdu, jeśli w międzyczasie nie było wyciągu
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
  // wysokość z GPS potrafi skoczyć o kilkadziesiąt metrów w sekundę (np. +39 m przy 11 m w poziomie).
  // Takie skoki wycinamy: zostawiamy tylko zmiany, jakie da się przejechać (w pionie najwyżej ~80% drogi w poziomie).
  const raw = new Array(n).fill(null);
  let z = null;
  let prev = null;
  for (let i = 0; i < n; i++) {
    const a0 = pts[i].alt;
    if (a0 == null) continue;
    if (prev == null) z = a0;
    else {
      const dz = a0 - pts[prev].alt;
      const d = haversine(pts[prev], pts[i]);
      const dt = (pts[i].t - pts[prev].t) / 1000;
      if (Math.abs(dz) <= Math.max(5, 0.8 * d, 1.5 * dt)) z += dz;
    }
    raw[i] = z;
    prev = i;
  }
  for (let i = 0; i < n; i++) {
    let s = 0;
    let c = 0;
    for (let k = i; k >= 0 && pts[i].t - pts[k].t <= 10000; k--) if (raw[k] != null) { s += raw[k]; c++; }
    for (let k = i + 1; k < n && pts[k].t - pts[i].t <= 10000; k++) if (raw[k] != null) { s += raw[k]; c++; }
    alt[i] = c ? s / c : null;
  }
  for (let i = 0; i < n; i++) {
    let a = i;
    let b = i;
    while (a > 0 && pts[i].t - pts[a - 1].t <= 20000) a--;
    while (b < n - 1 && pts[b + 1].t - pts[i].t <= 20000) b++;
    const dt = (pts[b].t - pts[a].t) / 1000;
    vz[i] = dt > 2 && alt[a] != null && alt[b] != null ? (alt[b] - alt[a]) / dt : 0;
  }
  return { alt, vz, hasAlt };
}

// co jest w śladzie (gdy nie wyszedł żaden zjazd)
export function describe(pts) {
  if (!pts.length) return 'brak punktów';
  const dur = (pts[pts.length - 1].t - pts[0].t) / 1000;
  const al = pts.map((p) => p.alt).filter((x) => x != null);
  let vmax = 0;
  let mov = 0;
  for (const p of pts) { if (p.spd > vmax && p.spd < 40) vmax = p.spd; if (p.spd >= MOVE) mov++; }
  const acc = pts.map((p) => p.acc).filter((x) => x != null).sort((a, b) => a - b);
  return `${pts.length} punktów, ${Math.round(dur / 60)} min, v max ${Math.round(vmax * 3.6)} km/h, w ruchu ${Math.round(100 * mov / pts.length)}%`
    + (al.length ? `, wysokość ${Math.round(Math.min(...al))}–${Math.round(Math.max(...al))} m` : ', bez wysokości')
    + (acc.length ? `, dokładność ~${Math.round(acc[acc.length >> 1])} m` : '');
}

// punkty -> zjazdy [{t0, t1, dur, dist, drop, vmax}]
export function findRuns(pts) {
  const P = pts.filter((p) => p.acc == null || p.acc <= 60).slice().sort((a, b) => a.t - b.t);
  if (P.length < 5) return [];
  if (P.some((p) => p.spd == null)) fillSpeed(P);
  const { alt, vz, hasAlt } = vert(P);
  // kawałki ciągłego ruchu; kawałek, na którym wyraźnie rośnie wysokość, to wyciąg
  const mv = (i) => P[i].spd >= MOVE && P[i].spd < 40;
  const pieces = [];
  let pc = null;
  for (let i = 0; i < P.length; i++) {
    if (!mv(i) || vz[i] >= UP) continue;   // jedzie i nie wjeżdża (pojedyncze skoki wysokości sklei GAP niżej)
    if (pc && P[i].t - P[pc.b].t <= 10000) pc.b = i;
    else { pc = { a: i, b: i }; pieces.push(pc); }
  }
  const lift = (q) => {
    if (!hasAlt) return false;
    const dur = (P[q.b].t - P[q.a].t) / 1000;
    const up = (alt[q.b] ?? 0) - (alt[q.a] ?? 0);
    if (up > 8 && dur > 0 && up / dur > 0.25) return true;
    // końcówka wyciągu: tuż przed kawałkiem wysokość rosła, a sam kawałek nie schodzi w dół
    let k0 = q.a;
    while (k0 > 0 && P[q.a].t - P[k0 - 1].t <= 30000) k0--;
    if (alt[k0] != null && alt[q.a] != null && alt[q.a] - alt[k0] > 10 && up > -3) return true;
    // początek wyciągu: zaraz po kawałku wysokość rośnie
    let k1 = q.b;
    while (k1 < P.length - 1 && P[k1 + 1].t - P[q.b].t <= 30000) k1++;
    if (alt[k1] != null && alt[q.b] != null && alt[k1] - alt[q.b] > 10 && up > -3) return true;
    let n = 0;
    for (let k = q.a; k <= q.b; k++) if (vz[k] >= UP) n++;
    return n > 0.6 * (q.b - q.a + 1);
  };
  const segs = [];
  let cur = null;
  for (const q of pieces) {
    if (lift(q)) { cur = null; continue; }
    if (cur && P[q.a].t - P[cur.b].t <= GAP && !climbedBetween(P, alt, cur.b, q.a)) cur.b = q.b;
    else { cur = { a: q.a, b: q.b }; segs.push(cur); }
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
  return hi - alt[a] > 30;   // wyciąg to dziesiątki metrów w górę; mniej to szum wysokości z GPS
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

// ---------- tabele: CSV i Excel (np. phyphox: „Lokalizacja (GPS)”), też spakowane w ZIP ----------

// ZIP bez bibliotek: katalog centralny + rozpakowanie przez DecompressionStream
async function unzip(buf) {
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);
  let e = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('uszkodzony plik ZIP/Excel.');
  const n = dv.getUint16(e + 10, true);
  let p = dv.getUint32(e + 16, true);
  const files = {};
  for (let k = 0; k < n; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true);
    const xl = dv.getUint16(p + 30, true);
    const cl = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nl));
    p += 46 + nl + xl + cl;
    files[name] = async () => {
      const s = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
      const raw = u8.subarray(s, s + csize);
      if (method === 0) return new TextDecoder().decode(raw);
      if (method !== 8) throw new Error('nieobsługiwana kompresja w ZIP.');
      const st = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new TextDecoder().decode(await new Response(st).arrayBuffer());
    };
  }
  return files;
}

const xmlText = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

// Excel (.xlsx) -> { nazwa arkusza: wiersze }
async function readXlsx(files) {
  const get = async (n) => (files[n] ? files[n]() : '');
  const shared = [...(await get('xl/sharedStrings.xml')).matchAll(/<si>([\s\S]*?)<\/si>/g)]
    .map((m) => xmlText([...m[1].matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((x) => x[1]).join('')));
  const rels = {};
  for (const m of (await get('xl/_rels/workbook.xml.rels')).matchAll(/<Relationship\b([^>]*)\/?>/g)) rels[attr(m[1], 'Id')] = attr(m[1], 'Target');
  const out = {};
  for (const m of (await get('xl/workbook.xml')).matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const name = xmlText(attr(m[1], 'name') || '');
    let tgt = rels[attr(m[1], 'r:id')] || '';
    tgt = tgt.replace(/^\/?xl\//, '').replace(/^\//, '');
    const xml = await get('xl/' + tgt);
    const rows = [];
    for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const row = [];
      for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = attr(c[1], 'r') || '';
        const col = ref ? ref.replace(/\d+/g, '').split('').reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1 : row.length;
        const typ = attr(c[1], 't');
        const body = c[2] || '';
        const v = (body.match(/<v>([^<]*)<\/v>/) || [])[1];
        let val = v == null ? xmlText((body.match(/<t[^>]*>([^<]*)<\/t>/) || [])[1] || '') : xmlText(v);
        if (typ === 's') val = shared[Number(v)] || '';
        row[col] = val;
      }
      rows.push(row);
    }
    out[name] = rows;
  }
  return out;
}

// CSV: przecinek, średnik albo tabulator; liczby z kropką albo przecinkiem
function readCsv(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const h = lines[0];
  const sep = h.includes('\t') ? '\t' : (h.split(';').length > h.split(',').length ? ';' : ',');
  const split = (l) => {
    const out = [];
    let cur = '';
    let q = false;
    for (const ch of l) {
      if (ch === '"') q = !q;
      else if (ch === sep && !q) { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur);
    return out.map((x) => x.trim());
  };
  return lines.map(split);
}

const toNum = (v) => {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v;
  const s = String(v).trim().replace(/\s/g, '');
  const x = Number(/^-?\d+,\d+([eE][-+]?\d+)?$/.test(s) ? s.replace(',', '.') : s);
  return Number.isFinite(x) ? x : null;
};

// kolumny po nazwach (phyphox i inne loggery, po angielsku, polsku, niemiecku)
const COLS = {
  t: /^(time|czas|zeit|timestamp|date|data|datetime|utc)\b|time ?\(s\)|czas ?\(s\)/i,
  lat: /lat|szeroko|breite/i,
  lon: /lon|lng|długo|dlugo|länge|lange/i,
  alt: /height|alti|ele(v|\b)|wysoko|höhe|hohe/i,
  spd: /veloc|speed|prędko|predko|geschwind/i,
  acc: /horiz|poziom|genauigkeit|accuracy|dokładn|dokladn/i,
};
function findCols(head) {
  const c = {};
  head.forEach((h, i) => {
    const s = String(h || '');
    for (const k of ['lat', 'lon', 'alt', 'spd', 't']) if (c[k] == null && COLS[k].test(s) && !(k === 't' && /lat|lon/i.test(s))) { c[k] = i; break; }
    if (c.acc == null && COLS.acc.test(s) && !/vert|pion/i.test(s)) c.acc = i;
  });
  return c;
}

// tabela -> punkty. Czas: bezwzględny w tabeli, albo względny + START-y z metadanych phyphoxa
function tableToPoints(rows, starts) {
  const hi = rows.findIndex((r) => r && r.some((x) => /lat|szeroko|breite/i.test(String(x || ''))));
  if (hi < 0) return null;
  const c = findCols(rows[hi]);
  if (c.lat == null || c.lon == null) return null;
  if (c.t == null) c.t = 0;
  const pts = [];
  let rel = null;
  for (const r of rows.slice(hi + 1)) {
    if (!r) continue;
    const lat = toNum(r[c.lat]);
    const lon = toNum(r[c.lon]);
    if (lat == null || lon == null || (lat === 0 && lon === 0)) continue;
    const tv = r[c.t];
    let t = toNum(tv);
    if (t == null && tv) { const d = Date.parse(tv); t = Number.isFinite(d) ? d : null; }
    else if (t != null) {
      if (rel == null) rel = t < 1e8;               // sekundy od startu pomiaru
      if (!rel) t = t > 1e11 ? t : t * 1000;        // czas unixowy w s albo ms
    }
    if (t == null) continue;
    pts.push({ t, rel: !!rel, lat, lon, alt: c.alt != null ? toNum(r[c.alt]) : null,
      spd: c.spd != null ? toNum(r[c.spd]) : null, acc: c.acc != null ? toNum(r[c.acc]) : null });
  }
  if (!pts.length) return null;
  let approx = false;
  if (pts[0].rel) {
    if (!starts || !starts.length) return { pts, needT0: true };
    for (const p of pts) {
      let s = starts[0];
      for (const x of starts) if (x.exp <= p.t + 1e-6) s = x;
      p.t = s.sys + (p.t - s.exp) * 1000;
    }
  }
  for (const p of pts) delete p.rel;
  return { pts, approx };
}

// metadane phyphoxa: zdarzenia START/PAUSE z czasem pomiaru i czasem systemowym
function phyphoxStarts(rows) {
  if (!rows || !rows.length) return null;
  const head = rows[0].map((x) => String(x || '').toLowerCase());
  const ie = head.findIndex((h) => /event|zdarzen/.test(h));
  const ix = head.findIndex((h) => /experiment|eksperym|pomiar/.test(h));
  const is = head.findIndex((h) => /system/.test(h) && !/text|tekst/.test(h));
  if (ix < 0 || is < 0) return null;
  const out = [];
  for (const r of rows.slice(1)) {
    if (ie >= 0 && !/start/i.test(String(r[ie] || ''))) continue;
    const exp = toNum(r[ix]);
    let sys = toNum(r[is]);
    if (exp == null || sys == null) continue;
    sys = sys > 1e11 ? sys : sys * 1000;
    out.push({ exp, sys });
  }
  return out.length ? out.sort((a, b) => a.exp - b.exp) : null;
}

function finishPts(pts) {
  const ok = pts.filter((p) => Number.isFinite(p.t) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180).sort((a, b) => a.t - b.t);
  const out = [];
  for (const p of ok) {
    if (out.length && p.t - out[out.length - 1].t < 200) continue;
    if (p.spd != null && !(p.spd >= 0 && p.spd < 60)) p.spd = null;
    if (p.alt != null && !Number.isFinite(p.alt)) p.alt = null;
    out.push(p);
  }
  if (!out.length) throw new Error('w pliku nie ma punktów GPS.');
  return fillSpeed(out);
}

// dowolny plik -> { pts, approx }. approx: czas startu zgadnięty z daty pliku (brak metadanych)
export async function parseFile(name, buf, lastModified) {
  const u8 = new Uint8Array(buf);
  const isZip = u8[0] === 0x50 && u8[1] === 0x4b;
  let tables = [];       // [[nazwa, wiersze]]
  if (isZip) {
    const files = await unzip(buf);
    if (files['xl/workbook.xml']) tables = Object.entries(await readXlsx(files));
    else {
      for (const [n, f] of Object.entries(files)) {
        if (/\.(gpx|kml|tcx)$/i.test(n)) return { pts: parseTrack(await f()), approx: false };
        if (/\.(csv|txt|tsv)$/i.test(n)) tables.push([n, readCsv(await f())]);
      }
    }
  } else {
    const text = new TextDecoder().decode(u8);
    if (/^\s*(<\?xml|<gpx|<kml|<TrainingCenterDatabase)/i.test(text.slice(0, 300)) || /\.(gpx|kml|tcx)$/i.test(name)) return { pts: parseTrack(text), approx: false };
    if (/^\s*[{[]/.test(text)) throw new Error('JSON nie obsługuję. Wyeksportuj jako GPX, CSV albo Excel.');
    tables = [[name, readCsv(text)]];
  }
  const meta = tables.find(([n, rows]) => /time|czas/i.test(n) && phyphoxStarts(rows));
  const starts = meta ? phyphoxStarts(meta[1]) : null;
  for (const [, rows] of tables) {
    const r = tableToPoints(rows, starts);
    if (!r) continue;
    let toAbs = null;     // czas pomiaru [s] -> czas rzeczywisty [ms]
    let approx = r.approx;
    if (r.needT0) {      // sam CSV z phyphoxa, bez metadanych: zakładamy, że pomiar skończył się przy zapisie pliku
      const end = r.pts[r.pts.length - 1].t;
      const t0 = (lastModified || Date.now()) - end * 1000;
      for (const p of r.pts) { p.t = t0 + p.t * 1000; delete p.rel; }
      toAbs = (x) => t0 + x * 1000;
      approx = true;
    } else if (starts) {
      toAbs = (x) => { let st = starts[0]; for (const q of starts) if (q.exp <= x + 1e-6) st = q; return st.sys + (x - st.exp) * 1000; };
    }
    const pts = finishPts(r.pts);
    let imu = null;
    try { imu = toAbs ? readImu(tables, toAbs) : null; } catch (e) { imu = null; }
    return { pts, approx, imu };
  }
  throw new Error('nie znalazłem kolumn z szerokością i długością geograficzną. Obsługuję GPX, KML, TCX, CSV i Excel (np. z phyphoxa).');
}

// ---------- czujniki telefonu (phyphox: akcelerometr, żyroskop, grawitacja) ----------
// Telefon w kieszeni nie zmierzy kąta krawędzi, ale skręty widać w obrocie wokół pionu,
// a przeciążenia w module przyspieszenia.
const BIN = 0.05;   // s

function sensorTable(tables, re) {
  const hit = tables.find(([n, rows]) => re.test(n) && rows.length > 10);
  if (!hit) return null;
  const rows = hit[1];
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r) continue;
    const t = toNum(r[0]); const x = toNum(r[1]); const y = toNum(r[2]); const z = toNum(r[3]);
    if (t == null || x == null || y == null || z == null) continue;
    out.push(t, x, y, z);
  }
  return out.length ? Float64Array.from(out) : null;
}

// -> { t0 [ms], bin [s], g: moduł przyspieszenia [g] w binach, yaw: obrót wokół pionu [rad/s] w binach }
function readImu(tables, toAbs) {
  const A = sensorTable(tables, /^(?!.*linear)(.*accel|.*przyspiesz)/i);
  const W = sensorTable(tables, /gyro|żyrosk|zyrosk/i);
  if (!A && !W) return null;
  const Gr = sensorTable(tables, /gravit|grawit/i);
  const tEnd = Math.max(A ? A[A.length - 4] : 0, W ? W[W.length - 4] : 0);
  const n = Math.ceil(tEnd / BIN) + 1;
  const g = new Float32Array(n);
  const gc = new Uint16Array(n);
  const up = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  const uc = new Uint16Array(n);
  if (A) {
    for (let k = 0; k < A.length; k += 4) {
      const i = Math.min(n - 1, Math.floor(A[k] / BIN));
      g[i] += Math.hypot(A[k + 1], A[k + 2], A[k + 3]) / 9.81; gc[i]++;
      if (!Gr) { up[0][i] += A[k + 1]; up[1][i] += A[k + 2]; up[2][i] += A[k + 3]; uc[i]++; }
    }
  }
  if (Gr) for (let k = 0; k < Gr.length; k += 4) { const i = Math.min(n - 1, Math.floor(Gr[k] / BIN)); up[0][i] += Gr[k + 1]; up[1][i] += Gr[k + 2]; up[2][i] += Gr[k + 3]; uc[i]++; }
  // kierunek "w górę": grawitacja z telefonu albo wygładzony akcelerometr (ok. 1 s)
  let ux = 0; let uy = 0; let uz = 1;
  const a = Gr ? 1 : 0.05;
  const U = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    if (uc[i]) {
      const x = up[0][i] / uc[i]; const y = up[1][i] / uc[i]; const z = up[2][i] / uc[i]; const m = Math.hypot(x, y, z) || 1;
      ux += a * (x / m - ux); uy += a * (y / m - uy); uz += a * (z / m - uz);
    }
    const m = Math.hypot(ux, uy, uz) || 1;
    U[i * 3] = ux / m; U[i * 3 + 1] = uy / m; U[i * 3 + 2] = uz / m;
    g[i] = gc[i] ? g[i] / gc[i] : 1;
  }
  const yaw = new Float32Array(n);
  const yc = new Uint16Array(n);
  if (W) {
    for (let k = 0; k < W.length; k += 4) {
      const i = Math.min(n - 1, Math.floor(W[k] / BIN));
      yaw[i] += W[k + 1] * U[i * 3] + W[k + 2] * U[i * 3 + 1] + W[k + 3] * U[i * 3 + 2]; yc[i]++;
    }
    for (let i = 0; i < n; i++) yaw[i] = yc[i] ? yaw[i] / yc[i] : 0;
  }
  return { t0: toAbs(0), bin: BIN, g: A ? g : null, yaw: W ? yaw : null };
}

const movAvg = (x, k) => {   // średnia ruchoma o szerokości k, wyśrodkowana
  const c = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) c[i + 1] = c[i] + x[i];
  const out = new Float32Array(x.length);
  const h = k >> 1;
  for (let i = 0; i < x.length; i++) {
    const a = Math.max(0, i - h);
    const b = Math.min(x.length, i - h + k);
    out[i] = (c[b] - c[a]) / (b - a);
  }
  return out;
};

// statystyki zjazdu z czujników telefonu: skręty (strona z kierunku obrotu i ustawienia nóg), przeciążenia
export function imuStats(imu, t0, t1, stance = 'regular') {
  if (!imu) return null;
  const i0 = Math.max(0, Math.floor((t0 - imu.t0) / 1000 / imu.bin));
  const i1 = Math.floor((t1 - imu.t0) / 1000 / imu.bin);
  const out = {};
  if (imu.yaw && i1 - i0 > 20) {
    const y = movAvg(imu.yaw.subarray(Math.max(0, i0 - 10), Math.min(imu.yaw.length, i1 + 10)), Math.round(0.6 / imu.bin));
    const off = Math.max(0, i0 - 10);
    let st = 0;
    const tl = [];
    for (let k = 0; k < y.length; k++) {
      const i = off + k;
      if (i < i0 || i > i1) continue;
      const dir = y[k] > 0.35 ? 1 : y[k] < -0.35 ? -1 : 0;   // +1: w lewo (patrząc z góry)
      if (dir && dir !== st) {
        st = dir;
        // regular (lewa noga z przodu): skręt w lewo to pięta, w prawo palce; goofy odwrotnie
        const side = (dir > 0) === (stance !== 'goofy') ? -1 : 1;
        tl.push([Math.round((i - i0) * imu.bin * 1000), side, 0, 0]);
      }
    }
    out.tl = tl;
    out.turns = tl.length;
    out.toe = tl.filter((x) => x[1] > 0).length;
    out.heel = tl.length - out.toe;
  }
  if (imu.g && i1 - i0 > 20) {
    const gs = movAvg(imu.g.subarray(i0, Math.min(imu.g.length, i1 + 1)), Math.round(0.5 / imu.bin));   // pół sekundy: bez pojedynczych stuknięć
    let gmax = 0;
    const g1 = [];
    const per = Math.round(1 / imu.bin);
    for (let k = 0; k < gs.length; k++) {
      if (gs[k] > gmax) gmax = gs[k];
      const sI = Math.floor(k / per);
      g1[sI] = Math.max(g1[sI] || 0, Math.round(gs[k] * 10));
    }
    out.gmax = Math.round(gmax * 100) / 100;
    out.g1 = g1;
  }
  return Object.keys(out).length ? out : null;
}
