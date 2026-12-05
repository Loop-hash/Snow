// Snow · góry: wspólny kod apki i edytora gór.
// Teren z NMT/NMPT (GUGiK, .asc), PUWG 1992 <-> WGS84, wyciągi/trasy/budynki z OpenStreetMap,
// format paczki i synchronizacja przez prywatne repo na GitHubie (gory/<id>/teren.json + obiekty.json).
(() => {
  'use strict';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  // ile(5, ['wyciąg', 'wyciągi', 'wyciągów']) -> '5 wyciągów'
  const ile = (n, f) => { const a = Math.abs(n), d = a % 10, s = a % 100; return `${n.toLocaleString('pl-PL')} ${a === 1 ? f[0] : d >= 2 && d <= 4 && (s < 12 || s > 14) ? f[1] : f[2]}`; };
  const W = { lift: ['wyciąg', 'wyciągi', 'wyciągów'], piste: ['trasa', 'trasy', 'tras'], building: ['budynek', 'budynki', 'budynków'], tree: ['drzewo', 'drzewa', 'drzew'], obj: ['obiekt', 'obiekty', 'obiektów'], road: ['droga', 'drogi', 'dróg'] };
  const slug = (s) => (String(s).toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'gora').slice(0, 60);
  const uid = () => 'o' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  // ---------- base64 ----------
  const b64ToBuf = (t) => { const b = atob(String(t).trim()), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u.buffer; };
  const bufToB64 = (buf) => { const u = buf instanceof Uint8Array ? buf : new Uint8Array(buf.buffer || buf, buf.byteOffset || 0, buf.byteLength); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
  const utf8ToB64 = (str) => bufToB64(new TextEncoder().encode(str));
  const b64ToUtf8 = (b64) => new TextDecoder().decode(new Uint8Array(b64ToBuf(String(b64).replace(/\s/g, ''))));

  // ---------- PUWG 1992 (EPSG:2180) <-> WGS84 ----------
  const GEO = (() => {
    const a = 6378137, f = 1 / 298.257222101, e2 = f * (2 - f), ep2 = e2 / (1 - e2), k0 = 0.9993, FE = 500000, FN = -5300000, L0 = 19 * Math.PI / 180;
    const e4 = e2 * e2, e6 = e4 * e2, m0 = 1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256;
    const M = (p) => a * (m0 * p - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * Math.sin(2 * p) + (15 * e4 / 256 + 45 * e6 / 1024) * Math.sin(4 * p) - (35 * e6 / 3072) * Math.sin(6 * p));
    function fwd(lon, lat) {
      const p = lat * Math.PI / 180, s = Math.sin(p), c = Math.cos(p), t = Math.tan(p), N = a / Math.sqrt(1 - e2 * s * s), T = t * t, C = ep2 * c * c, A = (lon * Math.PI / 180 - L0) * c;
      return [FE + k0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5 / 120),
        FN + k0 * (M(p) + N * t * (A * A / 2 + (5 - T + 9 * C + 4 * C * C) * A ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6 / 720))];
    }
    function inv(x, y) {
      const mu = (y - FN) / k0 / (a * m0), e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
      const p1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 * e1 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu) + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
      const s = Math.sin(p1), c = Math.cos(p1), t = Math.tan(p1), C1 = ep2 * c * c, T1 = t * t, N1 = a / Math.sqrt(1 - e2 * s * s), R1 = a * (1 - e2) / Math.pow(1 - e2 * s * s, 1.5), D = (x - FE) / (N1 * k0);
      const lat = p1 - (N1 * t / R1) * (D * D / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * D ** 4 / 24 + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * D ** 6 / 720);
      const lon = L0 + (D - (1 + 2 * T1 + C1) * D ** 3 / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * D ** 5 / 120) / c;
      return [lon * 180 / Math.PI, lat * 180 / Math.PI];
    }
    return { fwd, inv };
  })();

  // ---------- teren ----------
  function finish(t) {   // pola pochodne po wczytaniu
    t.w = (t.nx - 1) * t.step; t.h = (t.ny - 1) * t.step;
    let mx = 0; for (let k = 0; k < t.dem.length; k++) if (t.dem[k] > mx) mx = t.dem[k];
    t.zmax = mx * t.zs; return t;
  }
  function hAt(t, x, y) {
    const s = t.step, n = t.nx, d = t.dem, fx = clamp(x / s, 0, t.nx - 1), fy = clamp(y / s, 0, t.ny - 1);
    const i = Math.min(t.nx - 2, Math.floor(fx)), j = Math.min(t.ny - 2, Math.floor(fy)), u = fx - i, v = fy - j;
    return ((d[j * n + i] * (1 - u) + d[j * n + i + 1] * u) * (1 - v) + (d[(j + 1) * n + i] * (1 - u) + d[(j + 1) * n + i + 1] * u) * v) * t.zs;
  }
  function terenToJSON(t) {
    return { format: 'snowgora-teren', v: 1, id: t.id, name: t.name, crs: 'EPSG:2180', x0: t.x0, y0: t.y0, step: t.step, nx: t.nx, ny: t.ny,
      zmin: t.zmin, zs: t.zs, ts: t.ts, th: t.th, dem: bufToB64(t.dem), trees: bufToB64(t.trees), created: t.created || new Date().toISOString() };
  }
  function terenFrom(j) {
    const dem = j.dem instanceof Uint16Array ? j.dem : new Uint16Array(b64ToBuf(j.dem));
    const trees = j.trees instanceof Uint16Array ? j.trees : (j.trees ? new Uint16Array(b64ToBuf(j.trees)) : new Uint16Array(0));
    return finish({ id: j.id || slug(j.name), name: j.name, x0: j.x0, y0: j.y0, step: j.step, nx: j.nx, ny: j.ny, zmin: j.zmin,
      zs: j.zs || 0.01, ts: j.ts || 0.1, th: j.th || 0.01, dem, trees, created: j.created });
  }
  // stary format: jeden plik z terenem i obiektami (.snowgora.json z edytora 0.1)
  function packJSON(t, objects) { return Object.assign(terenToJSON(t), { format: 'snowgora', objects: objects || [], saved: new Date().toISOString() }); }
  function packFrom(j) {
    if (!j || (j.format !== 'snowgora' && j.format !== 'snowgora-teren')) throw new Error('to nie jest paczka góry Snow');
    return { teren: terenFrom(j), objects: Array.isArray(j.objects) ? j.objects : [], saved: j.saved ? Date.parse(j.saved) : 0 };
  }

  // ---------- pliki ASC z geoportalu ----------
  function parseAsc(text, name) {
    let pos = 0; const H = {};
    for (let k = 0; k < 8; k++) {
      const nl = text.indexOf('\n', pos); if (nl < 0) break;
      const line = text.slice(pos, nl).trim().split(/\s+/);
      if (line.length !== 2 || !/^[a-zA-Z_]+$/.test(line[0]) || isNaN(+line[1])) break;
      H[line[0].toLowerCase()] = +line[1]; pos = nl + 1;
    }
    const nc = H.ncols, nr = H.nrows, cs = H.cellsize;
    if (!nc || !nr || !cs) throw new Error((name || 'plik') + ': to nie wygląda na plik ASC (brak nagłówka)');
    const nd = 'nodata_value' in H ? H.nodata_value : -9999, data = new Float32Array(nc * nr);
    let i = 0, num = 0, sign = 1, frac = 0, scale = 0.1, inNum = false, dot = false, ex = false, exp = 0, es = 1;
    const push = () => {
      if (!inNum) return; let v = sign * (num + frac); if (ex) v *= Math.pow(10, es * exp);
      data[i++] = v === nd ? NaN : v; num = 0; frac = 0; sign = 1; inNum = false; dot = false; ex = false; exp = 0; es = 1;
    };
    for (let p = pos, L = text.length; p < L && i < data.length; p++) {
      const c = text.charCodeAt(p);
      if (c >= 48 && c <= 57) { inNum = true; if (ex) exp = exp * 10 + (c - 48); else if (dot) { frac += (c - 48) * scale; scale *= 0.1; } else num = num * 10 + (c - 48); }
      else if (c === 46) { dot = true; scale = 0.1; } else if (c === 45) { if (ex) es = -1; else sign = -1; inNum = true; }
      else if (c === 101 || c === 69) ex = true; else push();
    }
    push();
    if (i < data.length) throw new Error((name || 'plik') + ': plik jest ucięty (' + i + ' z ' + data.length + ' wartości)');
    const corner = 'xllcorner' in H, x0 = (corner ? H.xllcorner : H.xllcenter) + (corner ? cs / 2 : 0), y0 = (corner ? H.yllcorner : H.yllcenter) + (corner ? cs / 2 : 0);
    return { nc, nr, cs, x0, y0, data, name };   // wiersz 0 = północ
  }
  function sampler(grids) {
    return (x, y) => {
      for (const g of grids) {
        const fx = (x - g.x0) / g.cs, fy = (y - g.y0) / g.cs; if (fx < 0 || fy < 0 || fx > g.nc - 1 || fy > g.nr - 1) continue;
        const i = Math.min(g.nc - 2, Math.floor(fx)), j = Math.min(g.nr - 2, Math.floor(fy)), u = fx - i, v = fy - j, r0 = g.nr - 1 - j, r1 = r0 - 1, d = g.data, n = g.nc;
        const val = (d[r0 * n + i] * (1 - u) + d[r0 * n + i + 1] * u) * (1 - v) + (d[r1 * n + i] * (1 - u) + d[r1 * n + i + 1] * u) * v;
        if (!isNaN(val)) return val;
        const nn = d[Math.round(g.nr - 1 - fy) * n + Math.round(fx)]; if (!isNaN(nn)) return nn;
      }
      return NaN;
    };
  }
  function extent(grids) {
    return { minX: Math.min(...grids.map((g) => g.x0)), minY: Math.min(...grids.map((g) => g.y0)),
      maxX: Math.max(...grids.map((g) => g.x0 + (g.nc - 1) * g.cs)), maxY: Math.max(...grids.map((g) => g.y0 + (g.nr - 1) * g.cs)) };
  }
  // podgląd do wyboru obszaru: obraz z cieniowaniem rzeźby, f = metrów na piksel
  function overview(grids, maxPx = 520) {
    const E = extent(grids), Wd = E.maxX - E.minX, Hd = E.maxY - E.minY, f = Math.max(Wd, Hd) / maxPx;
    const cw = Math.max(2, Math.round(Wd / f)), ch = Math.max(2, Math.round(Hd / f)), zs = sampler(grids), z = new Float32Array(cw * ch);
    let lo = 1e9, hi = -1e9;
    for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) { const v = zs(E.minX + i * f, E.maxY - j * f); z[j * cw + i] = v; if (!isNaN(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
    const rgba = new Uint8ClampedArray(cw * ch * 4);
    for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
      const k = j * cw + i, v = z[k]; if (isNaN(v)) continue;
      const dx = (z[j * cw + Math.min(cw - 1, i + 1)] - z[j * cw + Math.max(0, i - 1)]) / (2 * f), dy = (z[Math.max(0, j - 1) * cw + i] - z[Math.min(ch - 1, j + 1) * cw + i]) / (2 * f);
      const sh = clamp(0.55 + (-dx * 0.7 + dy * 0.7) * 0.9, 0, 1), tt = (v - lo) / Math.max(1, hi - lo), c = (0.35 + 0.65 * (isNaN(sh) ? 0.5 : sh)) * (0.75 + 0.25 * tt) * 255;
      rgba[k * 4] = c; rgba[k * 4 + 1] = c * 1.02; rgba[k * 4 + 2] = c * 1.08; rgba[k * 4 + 3] = 255;
    }
    return { cw, ch, f, minX: E.minX, maxY: E.maxY, rgba, lo, hi };
  }
  const gridStep = (Wm, Hm, cap = 300000) => Math.max(1, Math.ceil(Math.sqrt(Wm * Hm / cap)));
  // zbuduj teren z NMT (+ las z NMPT) w prostokącie X0,Y0 (róg SW), Wm × Hm metrów
  function buildTerrain(nmt, nmpt, name, X0, Y0, Wm, Hm) {
    const st = gridStep(Wm, Hm), nx = Math.floor(Wm / st) + 1, ny = Math.floor(Hm / st) + 1, zs = sampler(nmt), z = new Float32Array(nx * ny);
    let lo = 1e9, hi = -1e9;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const v = zs(X0 + i * st, Y0 + j * st); z[j * nx + i] = v; if (!isNaN(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
    if (lo > hi) throw new Error('w tym obszarze nie ma danych NMT');
    for (let k = 0; k < z.length; k++) if (isNaN(z[k])) z[k] = lo;
    const zmin = Math.floor(lo), zsc = hi - zmin > 650 ? 0.02 : 0.01, dem = new Uint16Array(nx * ny);
    for (let k = 0; k < z.length; k++) dem[k] = Math.round((z[k] - zmin) / zsc);
    let tr = [];
    if (nmpt && nmpt.length) {
      const ss = sampler(nmpt), cw = Math.floor(Wm) + 1, chh = Math.floor(Hm) + 1, C = new Float32Array(cw * chh);
      for (let j = 0; j < chh; j++) for (let i = 0; i < cw; i++) { const a = ss(X0 + i, Y0 + j), b = zs(X0 + i, Y0 + j); C[j * cw + i] = isNaN(a) || isNaN(b) ? 0 : clamp(a - b, 0, 45); }
      const Cs = new Float32Array(C.length);
      for (let j = 1; j < chh - 1; j++) for (let i = 1; i < cw - 1; i++) { let s = 0; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) s += C[(j + dj) * cw + i + di]; Cs[j * cw + i] = s / 9; }
      const find = (r) => {
        const out = [];
        for (let j = r; j < chh - r; j++) for (let i = r; i < cw - r; i++) {
          const v = Cs[j * cw + i]; if (v < 4) continue; let mx = true;
          for (let dj = -r; dj <= r && mx; dj++) for (let di = -r; di <= r; di++) if (Cs[(j + dj) * cw + i + di] > v) { mx = false; break; }
          if (mx) out.push(i, j, Math.max(v, C[j * cw + i]));
        }
        return out;
      };
      let rad = 2; tr = find(rad); while (tr.length / 3 > 40000 && rad < 6) tr = find(++rad);
    }
    const trees = new Uint16Array(tr.length);
    for (let k = 0; k < tr.length; k += 3) { trees[k] = Math.round(tr[k] * 10); trees[k + 1] = Math.round(tr[k + 1] * 10); trees[k + 2] = Math.round(tr[k + 2] * 100); }
    return finish({ id: slug(name), name, x0: Math.round(X0), y0: Math.round(Y0), step: st, nx, ny, zmin, zs: zsc, ts: 0.1, th: 0.01, dem, trees, created: new Date().toISOString() });
  }

  // ---------- OpenStreetMap ----------
  const LIFT = { orczyk: { nazwa: 'Orczyk', h: 7, sp: 45 }, krzeselko: { nazwa: 'Krzesełko', h: 10, sp: 70 }, gondola: { nazwa: 'Gondola', h: 14, sp: 140 } };
  function bboxWGS(t, margin = 0) {
    const c = [[-margin, -margin], [t.w + margin, -margin], [-margin, t.h + margin], [t.w + margin, t.h + margin]].map(([x, y]) => GEO.inv(t.x0 + x, t.y0 + y));
    return { s: Math.min(...c.map((v) => v[1])), n: Math.max(...c.map((v) => v[1])), w: Math.min(...c.map((v) => v[0])), e: Math.max(...c.map((v) => v[0])) };
  }
  const ROAD = { glowna: { nazwa: 'Główna', w: 7 }, lokalna: { nazwa: 'Lokalna', w: 5 }, dojazd: { nazwa: 'Dojazdowa', w: 3.5 }, polna: { nazwa: 'Polna / leśna', w: 3 } };
  const HW = { motorway: 'glowna', trunk: 'glowna', primary: 'glowna', secondary: 'glowna', tertiary: 'glowna', unclassified: 'lokalna', residential: 'lokalna', living_street: 'lokalna', road: 'lokalna', service: 'dojazd', track: 'polna' };
  const roadKind = (hw) => HW[String(hw || '').replace(/_link$/, '')] || null;
  // t: góra albo dowolny prostokąt { x0, y0, w, h } w PUWG 1992
  function overpassQuery(t) {
    const b = bboxWGS(t, 50), bb = `${b.s.toFixed(5)},${b.w.toFixed(5)},${b.n.toFixed(5)},${b.e.toFixed(5)}`;
    return `[out:json][timeout:45];\n(\n  way["aerialway"](${bb});\n  way["piste:type"="downhill"](${bb});\n  way["building"](${bb});\n  way["highway"~"^(${Object.keys(HW).join('|')})(_link)?$"](${bb});\n  node["place"~"^(town|village|hamlet|suburb|neighbourhood|locality)$"](${bb});\n  node["natural"="peak"](${bb});\n);\nout geom;`;
  }
  // prostokąt podglądu z overview() w postaci, jaką rozumie overpassQuery
  const ovArea = (ov) => ({ x0: ov.minX, y0: ov.maxY - ov.ch * ov.f, w: ov.cw * ov.f, h: ov.ch * ov.f });
  // kilka publicznych serwerów Overpass; gdy wszystkie zajęte, druga runda po chwili
  const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function fetchOSM(t, onTry) {
    const body = 'data=' + encodeURIComponent(overpassQuery(t)); let last = null, n = 0;
    for (let round = 0; round < 2; round++) {
      if (round) await sleep(5000);
      for (const url of OVERPASS) {
        n++; if (onTry) try { onTry(n, OVERPASS.length * 2, url); } catch (e) { /* */ }
        const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null, tm = ctl && setTimeout(() => ctl.abort(), 60000);
        try {
          const r = await fetch(url, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ctl ? ctl.signal : undefined });
          if (!r.ok) { last = new Error(`serwer OSM odpowiedział ${r.status}${r.status === 429 || r.status === 504 ? ' (przeciążony)' : ''}`); continue; }
          const d = await r.json();
          if (d && d.remark && /error/i.test(d.remark)) { last = new Error('serwer OSM przerwał zapytanie'); continue; }
          if (d && Array.isArray(d.elements)) return d;
          last = new Error('dziwna odpowiedź serwera OSM');
        } catch (e) { last = new Error(e && e.name === 'AbortError' ? 'serwer OSM nie odpowiedział w minutę' : 'brak połączenia z serwerem OSM'); }
        finally { if (tm) clearTimeout(tm); }
      }
    }
    throw last;
  }
  // dane z Overpass albo GeoJSON z overpass-turbo -> linie i punkty w PUWG 1992 (metry, bezwzględnie)
  function projOSM(data) {
    if (data && data._proj) return data._proj;
    const lines = [], points = [], P = (c) => GEO.fwd(c[0], c[1]);
    const closedOf = (l) => l.length > 3 && l[0][0] === l[l.length - 1][0] && l[0][1] === l[l.length - 1][1];
    if (data && Array.isArray(data.elements)) {
      for (const el of data.elements) {
        if (el.type === 'way' && el.geometry) { const ll = el.geometry.map((g) => [g.lon, g.lat]); lines.push({ tags: el.tags || {}, xy: ll.map(P), closed: closedOf(ll) }); }
        else if (el.type === 'node' && el.tags && el.lat != null) points.push({ tags: el.tags, xy: P([el.lon, el.lat]) });
      }
    } else if (data && Array.isArray(data.features)) {
      for (const f of data.features) {
        const g = f.geometry, tags = f.properties || {}; if (!g) continue;
        if (g.type === 'Point') { points.push({ tags, xy: P(g.coordinates) }); continue; }
        const ll = g.type === 'LineString' ? g.coordinates : g.type === 'Polygon' ? g.coordinates[0] : g.type === 'MultiPolygon' ? g.coordinates[0][0] : null;
        if (ll) lines.push({ tags, xy: ll.map(P), closed: g.type !== 'LineString' || closedOf(ll) });
      }
    } else throw new Error('to nie są dane z OpenStreetMap');
    const out = { lines, points };
    try { Object.defineProperty(data, '_proj', { value: out, enumerable: false }); } catch (e) { /* zamrożone */ }
    return out;
  }
  // przycięcie łamanej do prostokąta [0,w]×[0,h] (Liang–Barsky); zwraca kawałki, które są w środku
  function clipSeg(a, b, w, h) {
    let t0 = 0, t1 = 1; const dx = b[0] - a[0], dy = b[1] - a[1], P = [-dx, dx, -dy, dy], Q = [a[0], w - a[0], a[1], h - a[1]];
    for (let k = 0; k < 4; k++) {
      if (P[k] === 0) { if (Q[k] < 0) return null; continue; }
      const r = Q[k] / P[k];
      if (P[k] < 0) { if (r > t1) return null; if (r > t0) t0 = r; } else { if (r < t0) return null; if (r < t1) t1 = r; }
    }
    return [[a[0] + t0 * dx, a[1] + t0 * dy], [a[0] + t1 * dx, a[1] + t1 * dy]];
  }
  function clipRuns(pts, w, h) {
    const runs = []; let cur = null;
    for (let i = 1; i < pts.length; i++) {
      const sg = clipSeg(pts[i - 1], pts[i], w, h); if (!sg) { cur = null; continue; }
      const e = cur && cur[cur.length - 1];
      if (e && Math.abs(e[0] - sg[0][0]) < 1e-6 && Math.abs(e[1] - sg[0][1]) < 1e-6) cur.push(sg[1]); else { cur = [sg[0], sg[1]]; runs.push(cur); }
    }
    return runs;
  }
  const lineLen = (l) => { let L = 0; for (let i = 1; i < l.length; i++) L += Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]); return L; };
  // sklej kawałki dróg, które w OSM są pocięte na odcinki (koniec jednego = początek drugiego)
  function joinLines(list) {
    const L = list.map((l) => l.slice()), eq = (a, b) => Math.abs(a[0] - b[0]) < 0.5 && Math.abs(a[1] - b[1]) < 0.5;
    if (L.length > 600) return L;
    for (let changed = true; changed;) {
      changed = false;
      outer: for (let i = 0; i < L.length; i++) for (let j = 0; j < L.length; j++) {
        if (i === j) continue; const a = L[i], b = L[j], ae = a[a.length - 1];
        let m = null;
        if (eq(ae, b[0])) m = a.concat(b.slice(1)); else if (eq(ae, b[b.length - 1])) m = a.concat(b.slice(0, -1).reverse());
        else if (eq(a[0], b[b.length - 1])) m = b.concat(a.slice(1)); else if (eq(a[0], b[0])) m = b.slice().reverse().concat(a.slice(1));
        if (m) { L[i] = m; L.splice(j, 1); changed = true; break outer; }
      }
    }
    return L;
  }
  function osmToObjects(data, t, existing) {
    const D = projOSM(data), to = (p) => [p[0] - t.x0, p[1] - t.y0], r1 = (p) => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10];
    const inside = (p) => p[0] > -50 && p[1] > -50 && p[0] < t.w + 50 && p[1] < t.h + 50, strict = (p) => p[0] >= 0 && p[1] >= 0 && p[0] <= t.w && p[1] <= t.h;
    const LK = { chair_lift: 'krzeselko', drag_lift: 'orczyk', 't-bar': 'orczyk', 'j-bar': 'orczyk', platter: 'orczyk', rope_tow: 'orczyk', gondola: 'gondola', cable_car: 'gondola', mixed_lift: 'gondola' };
    const DF = { novice: 'zielona', easy: 'niebieska', intermediate: 'czerwona', advanced: 'czarna', expert: 'czarna', freeride: 'czarna' };
    const cnt = (k) => (existing || []).filter((o) => o.t === k).length + out.filter((o) => o.t === k).length + 1;
    const out = [], roads = {}; let nl = 0, np = 0, nb = 0, nr = 0;
    for (const f of D.lines) {
      const tg = f.tags, name = tg.name || tg['piste:name'] || '', closed = f.closed, line = f.xy.map(to);
      if (tg.aerialway && LK[tg.aerialway] && !closed) {
        let a = line[0], b = line[line.length - 1]; if (!inside(a) && !inside(b)) continue;
        if (hAt(t, a[0], a[1]) > hAt(t, b[0], b[1])) [a, b] = [b, a];
        const k = LK[tg.aerialway], K = LIFT[k];
        out.push({ id: uid(), t: 'lift', kind: k, name: name || K.nazwa + ' ' + cnt('lift'), a: r1(a), b: r1(b), sp: K.sp, h: K.h, cabs: true, src: 'osm' }); nl++;
      } else if (tg['piste:type'] === 'downhill' && !closed) {
        const pts = line.filter(inside); if (pts.length < 2) continue;
        if (hAt(t, pts[0][0], pts[0][1]) < hAt(t, pts[pts.length - 1][0], pts[pts.length - 1][1])) pts.reverse();
        out.push({ id: uid(), t: 'piste', name: name || 'Trasa ' + cnt('piste'), diff: DF[tg['piste:difficulty']] || 'niebieska', w: 30, pts: pts.map(r1), src: 'osm' }); np++;
      } else if (tg.building && closed) {
        const ring = line, c = ring.reduce((s, p) => [s[0] + p[0] / ring.length, s[1] + p[1] / ring.length], [0, 0]); if (!strict(c)) continue;
        let best = 0, ang = 0;
        for (let i = 1; i < ring.length; i++) { const L = Math.hypot(ring[i][0] - ring[i - 1][0], ring[i][1] - ring[i - 1][1]); if (L > best) { best = L; ang = Math.atan2(ring[i][1] - ring[i - 1][1], ring[i][0] - ring[i - 1][0]); } }
        const ca = Math.cos(ang), sa = Math.sin(ang), us = ring.map((p) => (p[0] - c[0]) * ca + (p[1] - c[1]) * sa), vs = ring.map((p) => -(p[0] - c[0]) * sa + (p[1] - c[1]) * ca);
        const w = Math.max(3, Math.max(...us) - Math.min(...us)), d = Math.max(3, Math.max(...vs) - Math.min(...vs)), lv = +tg['building:levels'] || 0, h = +tg.height || (lv ? lv * 3 : (w * d > 300 ? 7 : 4.5));
        out.push({ id: uid(), t: 'building', preset: 'osm', name, p: r1(c), rot: Math.round((ang * 180 / Math.PI + 360) % 360), w: +w.toFixed(1), d: +d.toFixed(1), h, roof: w * d > 400 ? 'plaski' : 'dwuspadowy', wall: 'bialy', roofc: 'grafit', src: 'osm' }); nb++;
      } else if (roadKind(tg.highway) && !(tg.area === 'yes')) {
        const k = roadKind(tg.highway), key = k + '|' + (tg.name || tg.ref || '');
        (roads[key] = roads[key] || { kind: k, name: tg.name || tg.ref || '', lines: [] }).lines.push(line);
      }
    }
    for (const r of Object.values(roads)) {
      for (const l of joinLines(r.lines)) for (const run of clipRuns(l, t.w, t.h)) {
        if (lineLen(run) < 12) continue;
        out.push({ id: uid(), t: 'road', kind: r.kind, name: r.name, w: ROAD[r.kind].w, pts: run.map(r1), src: 'osm' }); nr++;
      }
    }
    for (const pt of D.points) {
      const tg = pt.tags, p = to(pt.xy); if (!tg.name || !strict(p)) continue;
      const peak = tg.natural === 'peak', ele = parseFloat(String(tg.ele || '').replace(',', '.'));
      out.push({ id: uid(), t: 'label', p: r1(p), text: peak ? `▲ ${tg.name}${ele ? ' ' + Math.round(ele) + ' m' : ''}` : tg.name, src: 'osm', osm: peak ? 'peak' : 'place' });
    }
    return { objects: out, text: `Z OpenStreetMap: ${ile(nl, W.lift)}, ${ile(np, W.piste)}, ${ile(nb, W.building)}, ${ile(nr, W.road)}.` };
  }
  // to, czego jeszcze nie ma na stoku (OSM pobrane drugi raz się nie zdubluje)
  function freshOSM(existing, objs) {
    const near = (p, q, d) => p && q && Math.hypot(p[0] - q[0], p[1] - q[1]) < d;
    const same = (o, n) => near(o.a, n.a, 12) || near(o.p, n.p, 4) || (o.pts && n.pts && near(o.pts[0], n.pts[0], 12) && near(o.pts[o.pts.length - 1], n.pts[n.pts.length - 1], 12));
    return objs.filter((n) => !(existing || []).some((o) => o.t === n.t && same(o, n)));
  }
  // mapa OSM na podglądzie wyboru obszaru (drogi, wyciągi, trasy, budynki, nazwy miejsc)
  function drawOSM(g, data, ov) {
    const D = projOSM(data), X = (x) => (x - ov.minX) / ov.f, Y = (y) => (ov.maxY - y) / ov.f, sc = Math.max(1, ov.cw / 480);
    const path = (xy) => { g.beginPath(); xy.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1])))); };
    const stroke = (xy, c, w, dash) => { path(xy); g.setLineDash(dash ? dash.map((v) => v * sc) : []); g.strokeStyle = c; g.lineWidth = w * sc; g.stroke(); };
    g.save(); g.lineCap = 'round'; g.lineJoin = 'round';
    const rd = { polna: [], dojazd: [], lokalna: [], glowna: [] };
    for (const l of D.lines) { const k = !l.tags.building && !l.tags.aerialway && roadKind(l.tags.highway); if (k) rd[k].push(l.xy); }
    g.fillStyle = 'rgba(50,38,30,.85)';
    for (const l of D.lines) if (l.tags.building && l.closed) { path(l.xy); g.fill(); }
    for (const xy of rd.polna) stroke(xy, 'rgba(120,86,40,.95)', 1.3, [3, 2.5]);
    for (const k of ['dojazd', 'lokalna', 'glowna']) for (const xy of rd[k]) stroke(xy, 'rgba(25,25,28,.9)', { dojazd: 2.6, lokalna: 3.8, glowna: 5.2 }[k]);
    for (const k of ['dojazd', 'lokalna', 'glowna']) for (const xy of rd[k]) stroke(xy, k === 'glowna' ? '#f6c445' : '#ffffff', { dojazd: 1.2, lokalna: 2.2, glowna: 3.4 }[k]);
    const DC = { novice: '#2fa66a', easy: '#3b82f6', intermediate: '#e5484d', advanced: '#1c1d21', expert: '#1c1d21' };
    for (const l of D.lines) if (l.tags['piste:type'] === 'downhill' && !l.closed) stroke(l.xy, DC[l.tags['piste:difficulty']] || '#3b82f6', 3, [5, 3]);
    for (const l of D.lines) if (l.tags.aerialway && !l.closed && l.tags.aerialway !== 'station') {
      stroke([l.xy[0], l.xy[l.xy.length - 1]], '#d81e3c', 2.4);
      g.fillStyle = '#d81e3c'; for (const p of [l.xy[0], l.xy[l.xy.length - 1]]) { g.beginPath(); g.arc(X(p[0]), Y(p[1]), 3 * sc, 0, 7); g.fill(); }
    }
    g.setLineDash([]); g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 3 * sc; g.strokeStyle = 'rgba(0,0,0,.75)'; g.fillStyle = '#fff';
    for (const p of D.points) {
      if (!p.tags.name) continue; const peak = p.tags.natural === 'peak', big = /^(town|village)$/.test(p.tags.place || '');
      g.font = `${big ? 700 : 600} ${(big ? 13 : 11) * sc}px Manrope, system-ui, sans-serif`;
      const txt = (peak ? '▲ ' : '') + p.tags.name, x = X(p.xy[0]), y = Y(p.xy[1]); g.strokeText(txt, x, y); g.fillText(txt, x, y);
    }
    g.restore();
  }
  // wybór obszaru na podglądzie: przeciągnięcie poza ramką rysuje nową, wewnątrz ją przesuwa.
  // st = { R, data (OSM), touched }; draw() rysuje od nowa (np. gdy dojdą dane z OSM)
  function cropUI(cv, ov, st, onDraw) {
    const g = cv.getContext('2d'), { cw, ch } = ov, img = new ImageData(ov.rgba, cw, ch), lw = Math.max(1, cw / 480);
    let base = null, baseData;
    const draw = () => {
      if (!base || baseData !== st.data) {
        base = document.createElement('canvas'); base.width = cw; base.height = ch; const b = base.getContext('2d');
        b.putImageData(img, 0, 0); if (st.data) try { drawOSM(b, st.data, ov); } catch (e) { /* mapa to tylko dodatek */ } baseData = st.data;
      }
      const R = st.R; g.drawImage(base, 0, 0);
      g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(0, 0, cw, R.y); g.fillRect(0, R.y + R.h, cw, ch - R.y - R.h); g.fillRect(0, R.y, R.x, R.h); g.fillRect(R.x + R.w, R.y, cw - R.x - R.w, R.h);
      g.strokeStyle = '#D4F56A'; g.lineWidth = 2.5 * lw; g.strokeRect(R.x, R.y, R.w, R.h);
      if (onDraw) onDraw(R);
    };
    const at = (e) => {   // canvas może być pomniejszony z marginesami (object-fit: contain)
      const r = cv.getBoundingClientRect(), k = Math.min(r.width / cw, r.height / ch), ox = (r.width - cw * k) / 2, oy = (r.height - ch * k) / 2;
      return [clamp((e.clientX - r.left - ox) / k, 0, cw), clamp((e.clientY - r.top - oy) / k, 0, ch)];
    };
    let a0 = null, mode = null, R0 = null;
    cv.onpointerdown = (e) => {
      a0 = at(e); const R = st.R; R0 = Object.assign({}, R); st.touched = true;
      mode = a0[0] > R.x && a0[0] < R.x + R.w && a0[1] > R.y && a0[1] < R.y + R.h ? 'move' : 'new';
      try { cv.setPointerCapture(e.pointerId); } catch (x) { /* */ }
    };
    cv.onpointermove = (e) => {
      if (!a0) return; const b = at(e);
      st.R = mode === 'move' ? Object.assign({}, R0, { x: clamp(R0.x + b[0] - a0[0], 0, cw - R0.w), y: clamp(R0.y + b[1] - a0[1], 0, ch - R0.h) })
        : { x: Math.min(a0[0], b[0]), y: Math.min(a0[1], b[1]), w: Math.max(8, Math.abs(b[0] - a0[0])), h: Math.max(8, Math.abs(b[1] - a0[1])) };
      draw();
    };
    cv.onpointerup = cv.onpointercancel = () => { a0 = null; };
    draw(); return { draw };
  }
  // prostokąt (w pikselach podglądu) wokół wyciągów i tras, z zapasem; null gdy ich nie ma
  function fitSlope(data, ov, marginM = 120) {
    const D = projOSM(data); let a = [Infinity, Infinity, -Infinity, -Infinity], n = 0;
    for (const l of D.lines) if ((l.tags.aerialway && l.tags.aerialway !== 'station') || l.tags['piste:type'] === 'downhill') for (const p of l.xy) {
      const x = (p[0] - ov.minX) / ov.f, y = (ov.maxY - p[1]) / ov.f; if (x < 0 || y < 0 || x > ov.cw || y > ov.ch) continue;
      a = [Math.min(a[0], x), Math.min(a[1], y), Math.max(a[2], x), Math.max(a[3], y)]; n++;
    }
    if (n < 2) return null;
    const m = marginM / ov.f, x0 = clamp(a[0] - m, 0, ov.cw), y0 = clamp(a[1] - m, 0, ov.ch), x1 = clamp(a[2] + m, 0, ov.cw), y1 = clamp(a[3] + m, 0, ov.ch);
    return { x: x0, y: y0, w: Math.max(8, x1 - x0), h: Math.max(8, y1 - y0) };
  }

  // ---------- GitHub: prywatne repo z górami ----------
  class GitHub {
    constructor({ token, owner, repo }) { this.token = token; this.owner = owner; this.repo = repo || 'snow-gory'; }
    async req(path, opt = {}, accept = 'application/vnd.github+json') {
      const r = await fetch('https://api.github.com' + path, Object.assign({}, opt, { cache: 'no-store', headers: Object.assign({ Authorization: 'Bearer ' + this.token, Accept: accept, 'X-GitHub-Api-Version': '2022-11-28' }, opt.headers || {}) }));
      if (r.status === 404) { const e = new Error('nie ma'); e.code = 404; throw e; }
      if (r.status === 401) { const e = new Error('token jest nieprawidłowy albo wygasł'); e.code = 401; throw e; }
      if (r.status === 403 && r.headers.get('x-ratelimit-remaining') === '0') { const e = new Error('za dużo zapytań do GitHuba, spróbuj za chwilę'); e.code = 429; throw e; }
      if (r.status === 403) { const e = new Error('token nie ma uprawnień do zapisu (Contents: Read and write)'); e.code = 403; throw e; }
      if (r.status === 409 || r.status === 422) { const e = new Error('ktoś zmienił plik w międzyczasie'); e.code = 409; throw e; }
      if (!r.ok) { let m = ''; try { m = (await r.json()).message; } catch (x) { /* */ } const e = new Error('GitHub: ' + (m || r.status)); e.code = r.status; throw e; }
      return r;
    }
    base() { return `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}`; }
    async check() {   // sprawdza token i dostęp do repo; uzupełnia właściciela
      if (!this.owner) { const u = await (await this.req('/user')).json(); this.owner = u.login; }
      try { await this.req(this.base()); } catch (e) { if (e.code === 404) throw new Error(`token nie ma dostępu do repo ${this.owner}/${this.repo} (albo repo nie istnieje)`); throw e; }
      return this.owner;
    }
    async dir(path) { try { return await (await this.req(this.base() + '/contents/' + path)).json(); } catch (e) { if (e.code === 404) return []; throw e; } }
    async raw(path) { return (await this.req(this.base() + '/contents/' + path, {}, 'application/vnd.github.raw+json')).text(); }
    async put(path, text, sha, message) {
      const body = { message, content: utf8ToB64(text) }; if (sha) body.sha = sha;
      const j = await (await this.req(this.base() + '/contents/' + path, { method: 'PUT', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })).json();
      return j.content.sha;
    }
    async del(path, sha, message) { await this.req(this.base() + '/contents/' + path, { method: 'DELETE', body: JSON.stringify({ message, sha }), headers: { 'Content-Type': 'application/json' } }); }
    // lista gór: [{id, shaT, shaO}]
    async listMountains() {
      const top = await this.dir('gory'); const out = [];
      await Promise.all(top.filter((e) => e.type === 'dir').map(async (e) => {
        const files = await this.dir('gory/' + e.name), t = files.find((f) => f.name === 'teren.json'), o = files.find((f) => f.name === 'obiekty.json');
        if (t) out.push({ id: e.name, shaT: t.sha, shaO: o ? o.sha : null });
      }));
      return out.sort((a, b) => a.id.localeCompare(b.id));
    }
    async getObjects(id) { return JSON.parse(await this.raw(`gory/${id}/obiekty.json`)); }
    async getTerrain(id) { return terenFrom(JSON.parse(await this.raw(`gory/${id}/teren.json`))); }
    async putTerrain(t, sha, who) { return this.put(`gory/${t.id}/teren.json`, JSON.stringify(terenToJSON(t)), sha, `${who || 'Snow'}: teren ${t.name}`); }
    async putObjects(id, doc, sha, who) { return this.put(`gory/${id}/obiekty.json`, JSON.stringify(doc), sha, `${who || 'Snow'}: ${doc.name} (${ile(doc.objects.length, W.obj)})`); }
    async deleteMountain(id, who) {
      const files = await this.dir('gory/' + id);
      for (const f of files) await this.del(f.path, f.sha, `${who || 'Snow'}: usunięto ${id}`);
    }
  }
  const objectsDoc = (t, objects, updatedAt, by) => ({ v: 1, id: t.id, name: t.name, objects, updatedAt: updatedAt || Date.now(), by: by || 'snow' });

  const api = { clamp, ile, W, slug, uid, b64ToBuf, bufToB64, utf8ToB64, b64ToUtf8, GEO, hAt, finish, terenToJSON, terenFrom, packJSON, packFrom,
    parseAsc, sampler, extent, overview, gridStep, buildTerrain, LIFT, ROAD, roadKind, bboxWGS, overpassQuery, ovArea, fetchOSM, projOSM, clipRuns, joinLines, osmToObjects, freshOSM, drawOSM, fitSlope, cropUI, GitHub, objectsDoc };
  (typeof window !== 'undefined' ? window : globalThis).SnowGory = api;
})();
