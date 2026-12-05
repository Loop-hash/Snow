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
    const nc = H.ncols, nr = H.nrows, sq = H.dx && H.dy && Math.abs(H.dx - H.dy) < 1e-6 * H.dx, cs = H.cellsize || (sq ? H.dx : 0);
    if (!H.cellsize && H.dx && !sq) throw new Error((name || 'plik') + ': komórki siatki nie są kwadratowe');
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
  // cr: oczko siatki lasu w metrach (1 przy plikach z geoportalu, 2-3 m przy dużych obszarach z WCS)
  function buildTerrain(nmt, nmpt, name, X0, Y0, Wm, Hm, cr = 1) {
    const st = gridStep(Wm, Hm), nx = Math.floor(Wm / st) + 1, ny = Math.floor(Hm / st) + 1, zs = sampler(nmt), z = new Float32Array(nx * ny);
    let lo = 1e9, hi = -1e9;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const v = zs(X0 + i * st, Y0 + j * st); z[j * nx + i] = v; if (!isNaN(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
    if (lo > hi) throw new Error('w tym obszarze nie ma danych NMT');
    for (let k = 0; k < z.length; k++) if (isNaN(z[k])) z[k] = lo;
    const zmin = Math.floor(lo), zsc = hi - zmin > 1300 ? 0.05 : hi - zmin > 650 ? 0.02 : 0.01, dem = new Uint16Array(nx * ny);
    for (let k = 0; k < z.length; k++) dem[k] = Math.round((z[k] - zmin) / zsc);
    let tr = [];
    if (nmpt && nmpt.length) {
      const ss = sampler(nmpt), cw = Math.floor(Wm / cr) + 1, chh = Math.floor(Hm / cr) + 1, C = new Float32Array(cw * chh);
      for (let j = 0; j < chh; j++) for (let i = 0; i < cw; i++) { const a = ss(X0 + i * cr, Y0 + j * cr), b = zs(X0 + i * cr, Y0 + j * cr); C[j * cw + i] = isNaN(a) || isNaN(b) ? 0 : clamp(a - b, 0, 45); }
      const Cs = new Float32Array(C.length);
      for (let j = 1; j < chh - 1; j++) for (let i = 1; i < cw - 1; i++) { let s = 0; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) s += C[(j + dj) * cw + i + di]; Cs[j * cw + i] = s / 9; }
      const find = (r) => {
        const out = [];
        for (let j = r; j < chh - r; j++) for (let i = r; i < cw - r; i++) {
          const v = Cs[j * cw + i]; if (v < 4) continue; let mx = true;
          for (let dj = -r; dj <= r && mx; dj++) for (let di = -r; di <= r; di++) if (Cs[(j + dj) * cw + i + di] > v) { mx = false; break; }
          if (mx) out.push(i * cr, j * cr, Math.max(v, C[j * cw + i]));
        }
        return out;
      };
      const cells = (m) => Math.max(1, Math.round(m / cr));   // promień szukania czubków drzew: 2-6 m
      let rad = 2; tr = find(cells(rad)); while (tr.length / 3 > 40000 && rad < 6) tr = find(cells(++rad));
    }
    const ts = Math.max(0.1, Math.ceil(Math.max(Wm, Hm) / 6500 * 10) / 10), trees = new Uint16Array(tr.length);   // Uint16: do 65535 × ts metrów
    for (let k = 0; k < tr.length; k += 3) { trees[k] = Math.round(tr[k] / ts); trees[k + 1] = Math.round(tr[k + 1] / ts); trees[k + 2] = Math.round(tr[k + 2] * 100); }
    return finish({ id: slug(name), name, x0: Math.round(X0), y0: Math.round(Y0), step: st, nx, ny, zmin, zs: zsc, ts, th: 0.01, dem, trees, created: new Date().toISOString() });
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
  // light: bez budynków (na duży podgląd, w mieście budynków są tysiące)
  function overpassQuery(t, light) {
    const b = bboxWGS(t, 50), bb = `${b.s.toFixed(5)},${b.w.toFixed(5)},${b.n.toFixed(5)},${b.e.toFixed(5)}`;
    return `[out:json][timeout:45];\n(\n  way["aerialway"](${bb});\n  way["piste:type"="downhill"](${bb});\n${light ? '' : `  way["building"](${bb});\n`}  way["highway"~"^(${Object.keys(HW).join('|')})(_link)?$"](${bb});\n  node["place"~"^(town|village|hamlet|suburb|neighbourhood|locality)$"](${bb});\n  node["natural"="peak"](${bb});\n);\nout geom;`;
  }
  // prostokąt podglądu z overview() w postaci, jaką rozumie overpassQuery
  const ovArea = (ov) => ({ x0: ov.minX, y0: ov.maxY - ov.ch * ov.f, w: ov.cw * ov.f, h: ov.ch * ov.f });
  // kilka publicznych serwerów Overpass; gdy wszystkie zajęte, druga runda po chwili
  const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function fetchOSM(t, onTry, light) {
    const body = 'data=' + encodeURIComponent(overpassQuery(t, light)); let last = null, n = 0;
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
          if (d && Array.isArray(d.elements)) { if (light) d.light = true; return d; }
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
  // ---------- Geoportal (GUGiK): NMT i NMPT prosto z usługi WCS, w formacie ASC ----------
  const GP = {
    nmt: { url: 'https://mapy.geoportal.gov.pl/wss/service/PZGIK/NMT/GRID1/WCS/DigitalTerrainModel', cov: ['DTM_PL-EVRF2007-NH', 'DTM_PL-KRON86-NH'], re: /^DTM/i },
    nmpt: { url: 'https://mapy.geoportal.gov.pl/wss/service/PZGIK/NMPT/GRID1/WCS/DigitalSurfaceModel', cov: ['DSM_PL-EVRF2007-NH', 'DSM_PL-KRON86-NH'], re: /^DSM/i },
  };
  const gpCov = {}, gpList = {};
  async function fetchRetry(url, tries = 4) {
    let last;
    for (let k = 0; k < tries; k++) {
      if (k) await sleep(k * 2500);
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null, tm = ctl && setTimeout(() => ctl.abort(), 180000);
      try {
        const r = await fetch(url, { signal: ctl ? ctl.signal : undefined });
        if (r.ok) return await r.text();
        last = new Error(`Geoportal odpowiedział ${r.status}`); if (r.status < 500 && r.status !== 429) break;
      } catch (e) { last = new Error(e && e.name === 'AbortError' ? 'Geoportal nie odpowiedział w 3 minuty' : 'brak połączenia z Geoportalem'); last.net = true; }
      finally { if (tm) clearTimeout(tm); }
    }
    throw last;
  }
  async function gpCoverages(kind) {
    if (gpCov[kind]) return [gpCov[kind]].concat(GP[kind].cov.filter((c) => c !== gpCov[kind]));
    if (!gpList[kind]) {
      gpList[kind] = GP[kind].cov;
      try {
        const x = await fetchRetry(GP[kind].url + '?SERVICE=WCS&VERSION=1.0.0&REQUEST=GetCapabilities', 1);
        const names = [...x.matchAll(/<(?:\w+:)?name>\s*([^<\s]+)\s*<\/(?:\w+:)?name>/gi)].map((m) => m[1]).filter((n) => GP[kind].re.test(n) && !/tiff/i.test(n));
        if (names.length) gpList[kind] = GP[kind].cov.filter((c) => names.includes(c)).concat(names.filter((n) => !GP[kind].cov.includes(n)));
      } catch (e) { /* zostają nazwy domyślne */ }
    }
    return gpList[kind];
  }
  // Usługi GUGiK potrafią oddać siatkę "na boku": kolumny na północ, wiersze na wschód, xllcorner = northing.
  // Ustawiamy ją normalnie (wiersz 0 = północ, kolumny na wschód) względem prostokąta, o który prosiliśmy.
  // ref(x, y): znany teren (NMT) do wyboru ułożenia; bez niego decyduje nagłówek.
  function orientTile(g, x0, y0, x1, y1, res, ref) {
    const W = Math.round((x1 - x0) / res), H = Math.round((y1 - y0) / res), N = W * H;
    if (g.nc * g.nr !== N) return { g, how: 'inny rozmiar' };
    const d = g.data, near = (a, b) => Math.abs(a - b) < 3 * res + 1;
    const C = [];   // (wiersz, kolumna) nowej siatki -> indeks w starej
    if (g.nc === W) {
      C.push(['zwykłe', (r, c) => r * W + c], ['odwrócone N-S', (r, c) => (H - 1 - r) * W + c], ['odwrócone W-E', (r, c) => r * W + (W - 1 - c)], ['obrócone 180°', (r, c) => (H - 1 - r) * W + (W - 1 - c)]);
    }
    if (g.nc === H && g.nr === W) {   // na boku: kolumny = północ, wiersze = wschód
      C.push(['na boku', (r, c) => (W - 1 - c) * H + (H - 1 - r)], ['na boku A', (r, c) => c * H + (H - 1 - r)], ['na boku B', (r, c) => (W - 1 - c) * H + r], ['na boku C', (r, c) => c * H + r]);
    }
    if (!C.length) return { g, how: 'nieznane' };
    let best = C[0];
    if (ref && C.length > 1) {
      let bs = Infinity;
      for (const cand of C) {
        const diffs = [];
        for (let k = 0; k < 600; k++) {
          const r = Math.floor(((k * 7919) % 1000) / 1000 * H), c = Math.floor(((k * 104729) % 997) / 997 * W), v = d[cand[1](r, c)], z = ref(x0 + (c + 0.5) * res, y1 - (r + 0.5) * res);
          if (!isNaN(v) && !isNaN(z)) diffs.push(Math.abs(v - z));
        }
        if (diffs.length < 50) continue; diffs.sort((a, b) => a - b); const sc = diffs[diffs.length >> 1];
        if (sc < bs) { bs = sc; best = cand; }
      }
    } else {
      const xs = g.x0 - g.cs / 2, ys = g.y0 - g.cs / 2;
      if (g.nc !== W || (near(xs, y0) && near(ys, x0) && !near(xs, x0))) best = C.find((c) => c[0] === 'na boku') || C[0];
    }
    if (best[0] === 'zwykłe') { g.x0 = x0 + res / 2; g.y0 = y0 + res / 2; g.cs = res; return { g, how: best[0] }; }
    const out = new Float32Array(N), f = best[1];
    for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) out[r * W + c] = d[f(r, c)];
    return { g: { nc: W, nr: H, cs: res, x0: x0 + res / 2, y0: y0 + res / 2, data: out, name: g.name }, how: best[0] };
  }
  // czy ta przeglądarka w ogóle dostanie dane z Geoportalu (na stronie blokuje to CORS)
  async function gpProbe() { try { await fetchRetry(GP.nmt.url + '?SERVICE=WCS&VERSION=1.0.0&REQUEST=GetCapabilities', 1); return true; } catch (e) { return !e.net; } }
  const gpOrient = [];   // ostatnie decyzje o ułożeniu (do Dziennika)
  async function gpTile(kind, x0, y0, x1, y1, res, ref) {
    const w = Math.round((x1 - x0) / res), h = Math.round((y1 - y0) / res); let last = null;
    for (const cov of await gpCoverages(kind)) {
      const url = `${GP[kind].url}?SERVICE=WCS&VERSION=1.0.0&REQUEST=GetCoverage&FORMAT=image/x-aaigrid&COVERAGE=${encodeURIComponent(cov)}&BBOX=${x0},${y0},${x1},${y1}&CRS=EPSG:2180&RESPONSE_CRS=EPSG:2180&WIDTH=${w}&HEIGHT=${h}`;
      let txt;
      try { txt = await fetchRetry(url); } catch (e) { if (e.net) throw e; last = e; continue; }
      // NMPT przychodzi jako multipart (opis GML + część image/x-aaigrid): bierzemy część od "ncols"
      const at = txt.search(/(^|\n)[ \t]*ncols[ \t]/i);
      if (at < 0) { const m = /<ServiceException[^>]*>([\s\S]*?)<\/ServiceException>/i.exec(txt); last = new Error('Geoportal: ' + (m ? m[1].replace(/<[^>]+>/g, '').trim().slice(0, 160) : 'nieoczekiwana odpowiedź (' + txt.slice(0, 60).replace(/\s+/g, ' ') + ')')); continue; }
      if (at > 0) txt = txt.slice(at).replace(/^\s+/, '');
      const g = parseAsc(txt, kind + ' ' + cov); let nan = 0; for (let k = 0; k < g.data.length; k++) if (isNaN(g.data[k])) nan++;
      if (nan === g.data.length) { last = new Error('Geoportal nie ma danych dla tego miejsca'); last.empty = true; continue; }
      gpCov[kind] = cov;
      const o = orientTile(g, x0, y0, x1, y1, res, ref); gpOrient.push(`${kind}: ${o.how} (nagłówek ${g.nc}×${g.nr}, xll ${Math.round(g.x0)})`); if (gpOrient.length > 20) gpOrient.shift();
      return o.g;
    }
    throw last || new Error('Geoportal nie odpowiedział');
  }
  // prostokąt [X0, X0+W] × [Y0, Y0+H] w kafelkach po ≤ 1000 px, z zakładką, żeby między kafelkami nie było dziury
  async function gpGrids(kind, X0, Y0, W, H, res, onProg, ref) {
    const T = 800 * res, nx = Math.max(1, Math.ceil(W / T)), ny = Math.max(1, Math.ceil(H / T)), jobs = [], out = [];
    const lo = (v) => Math.floor(v / res) * res, hi = (v) => Math.ceil(v / res) * res;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      jobs.push([lo(X0 + i * T - 2 * res), lo(Y0 + j * T - 2 * res), hi(Math.min(X0 + W, X0 + (i + 1) * T) + 2 * res), hi(Math.min(Y0 + H, Y0 + (j + 1) * T) + 2 * res)]);
    }
    const total = jobs.length; let done = 0, empty = 0; if (onProg) onProg(1, total);
    const worker = async () => {
      while (jobs.length) {
        const b = jobs.shift();
        try { out.push(await gpTile(kind, b[0], b[1], b[2], b[3], res, ref)); } catch (e) { if (!e.empty) throw e; empty++; }
        done++; if (onProg && done < total) onProg(done + 1, total);
      }
    };
    await Promise.all(kind === 'nmpt' ? [worker()] : [worker(), worker()]);   // NMPT po jednym: serwer zrywa połączenia przy kilku naraz
    if (!out.length) throw new Error('Geoportal nie ma danych dla tego miejsca');
    return out;
  }
  // jak gęsto pobierać: NMT w oczku siatki góry, NMPT (las) gęściej, ale z umiarem; bajty to zgrubny szacunek tekstu ASC
  function gpPlan(W, H, forest) {
    const st = gridStep(W, H), km2 = (W * H) / 1e6, rN = Math.max(1, st), rP = km2 <= 2.5 ? 1 : km2 <= 9 ? 2 : 3;
    const cells = (r) => (W / r + 5) * (H / r + 5), bytes = 7.5 * (cells(rN) + (forest ? cells(rP) : 0));
    return { st, rN, rP, forest: !!forest, bytes, mb: Math.max(1, Math.round(bytes / 1048576)) };
  }
  // podgląd do wyboru obszaru: rzadka siatka NMT na całym obszarze
  async function gpPreview(a, onProg) {
    const res = Math.max(5, Math.ceil(Math.max(a.w, a.h) / 500));
    return gpGrids('nmt', a.x0, a.y0, a.w, a.h, res, onProg);
  }
  // wyszukiwarka miejsc (Nominatim, zapasowo Photon), tylko Polska, bo Geoportal ma tylko Polskę
  async function findPlace(q, opts = {}) {
    const hd = opts.ua ? { 'User-Agent': 'Snow/0.1 (+https://github.com/Loop-hash/Snow)' } : {};
    try {
      const r = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=pl&accept-language=pl&limit=8&q=' + encodeURIComponent(q), { headers: hd });
      if (r.ok) {
        const a = await r.json();
        if (Array.isArray(a)) return a.map((p) => ({ name: p.name || String(p.display_name).split(',')[0], label: p.display_name, lat: +p.lat, lon: +p.lon, type: p.type, bb: p.boundingbox ? p.boundingbox.map(Number) : null }));
      }
    } catch (e) { /* zapasowo Photon */ }
    const r = await fetch('https://photon.komoot.io/api/?limit=8&bbox=14.1,49.0,24.2,54.9&q=' + encodeURIComponent(q));
    if (!r.ok) throw new Error('wyszukiwarka miejsc nie odpowiada');
    const d = await r.json();
    return (d.features || []).map((f) => { const p = f.properties || {}, c = f.geometry.coordinates, e = p.extent;
      return { name: p.name || q, label: [p.name, p.city, p.county, p.state].filter(Boolean).join(', '), lat: c[1], lon: c[0], type: p.osm_value, bb: e ? [e[3], e[1], e[0], e[2]] : null }; });
  }
  // obszar podglądu dla znalezionego miejsca: jego granice z zapasem, albo kwadrat wokół punktu
  function placeArea(p, size = 5000) {
    const [cx, cy] = GEO.fwd(p.lon, p.lat);
    if (cx < 140000 || cx > 900000 || cy < 100000 || cy > 800000) throw new Error('to miejsce jest poza Polską, a Geoportal ma tylko Polskę');
    let w = size, h = size, x = cx, y = cy;
    if (p.bb) {
      const c = [[p.bb[2], p.bb[0]], [p.bb[3], p.bb[0]], [p.bb[2], p.bb[1]], [p.bb[3], p.bb[1]]].map(([lo, la]) => GEO.fwd(lo, la));
      const bw = Math.max(...c.map((v) => v[0])) - Math.min(...c.map((v) => v[0])), bh = Math.max(...c.map((v) => v[1])) - Math.min(...c.map((v) => v[1]));
      if (Math.max(bw, bh) > 300 && Math.max(bw, bh) < 11000) { w = Math.max(2500, bw + 1000); h = Math.max(2500, bh + 1000); x = (Math.max(...c.map((v) => v[0])) + Math.min(...c.map((v) => v[0]))) / 2; y = (Math.max(...c.map((v) => v[1])) + Math.min(...c.map((v) => v[1]))) / 2; }
    }
    return { x0: Math.round(x - w / 2), y0: Math.round(y - h / 2), w: Math.round(w), h: Math.round(h) };
  }
  // szerszy podgląd wokół punktu (x, y): × 1.7, najwyżej 12 km
  const widerArea = (a, x, y) => { const w = Math.min(12000, a.w * 1.7), h = Math.min(12000, a.h * 1.7); return { x0: Math.round(x - w / 2), y0: Math.round(y - h / 2), w: Math.round(w), h: Math.round(h) }; };
  // prostokąt ramki (piksele podglądu) -> metry PUWG
  const cropArea = (ov, R) => ({ x0: ov.minX + R.x * ov.f, y0: ov.maxY - (R.y + R.h) * ov.f, w: R.w * ov.f, h: R.h * ov.f });
  // pobierz teren dla ramki i zbuduj górę
  async function gpBuild(a, name, forest, onMsg) {
    const P = gpPlan(a.w, a.h, forest), say = (m) => { if (onMsg) onMsg(m); };
    const nmt = await gpGrids('nmt', a.x0, a.y0, a.w, a.h, P.rN, (k, n) => say(`Pobieram rzeźbę terenu z Geoportalu ${k}/${n}…`));
    let nmpt = [];
    if (forest) {
      try { nmpt = await gpGrids('nmpt', a.x0, a.y0, a.w, a.h, P.rP, (k, n) => say(`Pobieram las (NMPT) ${k}/${n}…`), sampler(nmt)); }
      catch (e) { say('Las się nie pobrał: ' + e.message); nmpt = []; }
    }
    say('Liczę teren i las…'); await sleep(30);
    return buildTerrain(nmt, nmpt, name, a.x0, a.y0, a.w, a.h, nmpt.length ? P.rP : 1);
  }
  // siatka NMT odtworzona z gotowej góry (żeby doliczyć las bez ponownego pobierania terenu)
  function demGrid(t) {
    const n = t.nx, m = t.ny, data = new Float32Array(n * m);
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) data[(m - 1 - j) * n + i] = t.zmin + t.dem[j * n + i] * t.zs;
    return { nc: n, nr: m, cs: t.step, x0: t.x0, y0: t.y0, data, name: 'teren' };
  }
  // las z NMPT dla istniejącej góry: ten sam teren, nowe drzewa
  async function gpForest(t, onMsg) {
    const P = gpPlan(t.w, t.h, true);
    const ref = [demGrid(t)], nmpt = await gpGrids('nmpt', t.x0, t.y0, t.w, t.h, P.rP, (k, n) => { if (onMsg) onMsg(`Pobieram las (NMPT) ${k}/${n}…`); }, sampler(ref));
    if (onMsg) onMsg('Liczę drzewa…'); await sleep(30);
    const t2 = buildTerrain(ref, nmpt, t.name, t.x0, t.y0, t.w, t.h, P.rP);
    return Object.assign({}, t, { trees: t2.trees, ts: t2.ts, th: t2.th });
  }
  // zjazdy z telefonu na górze: punkty GPS w czasie zjazdu, przeliczone na metry góry.
  // Zwraca [{ key, tsr, pts: [[x, y, sekunda, km/h], ...] }] tylko dla zjazdów, które są na tej górze.
  function runsOnMountain(t, reports, gps) {
    const runs = (reports || []).filter((r) => r.t === 'run' && r.tsr).sort((a, b) => a.tsr - b.tsr);
    const pts = (gps || []).filter((p) => p && p.lat != null && p.lon != null).sort((a, b) => a.t - b.t), out = [];
    for (const r of runs) {
      const t0 = r.tsr - 2000, t1 = r.tsr + (r.dur || 0) * 1000 + 2000, P = [];
      for (const p of pts) {
        if (p.t < t0) continue; if (p.t > t1) break;
        const xy = GEO.fwd(p.lon, p.lat), x = xy[0] - t.x0, y = xy[1] - t.y0;
        if (x < 0 || y < 0 || x > t.w || y > t.h) continue;
        const q = P[P.length - 1]; if (q && Math.hypot(x - q[0], y - q[1]) < 1.5) continue;
        P.push([x, y, (p.t - r.tsr) / 1000, p.spd != null ? p.spd * 3.6 : null]);
      }
      if (P.length < 3) continue;
      for (let i = 0; i < P.length; i++) {   // brak prędkości z GPS: liczymy z drogi i czasu
        if (P[i][3] != null) continue;
        const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)], dt = b[2] - a[2];
        P[i][3] = dt > 0 ? Math.hypot(b[0] - a[0], b[1] - a[1]) / dt * 3.6 : 0;
      }
      out.push({ key: r.key, tsr: r.tsr, pts: P });
    }
    return out;
  }
  // ośrodki narciarskie w okolicy punktu: nazwane obszary narciarskie z OSM i skupiska wyciągów, które do żadnego nie należą
  async function findResorts(lat, lon, R = 8000) {
    const q = `[out:json][timeout:25];\n(\n  way["landuse"="winter_sports"](around:${R},${lat},${lon});\n  relation["landuse"="winter_sports"](around:${R},${lat},${lon});\n  relation["site"="piste"](around:${R},${lat},${lon});\n  way["aerialway"~"^(chair_lift|drag_lift|t-bar|j-bar|platter|rope_tow|gondola|cable_car|mixed_lift|magic_carpet)$"](around:${R},${lat},${lon});\n);\nout tags bb;`;
    let d = null, last = null;
    for (const url of OVERPASS) {
      try { const r = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }); if (r.ok) { d = await r.json(); break; } last = new Error('OpenStreetMap odpowiedział ' + r.status); }
      catch (e) { last = new Error('brak połączenia z OpenStreetMap'); }
    }
    if (!d) throw last;
    return resortsFrom(d, lat, lon);
  }
  function resortsFrom(d, lat, lon) {
    const bbOf = (b) => [b.minlat, b.maxlat, b.minlon, b.maxlon], km = (la, lo) => Math.hypot((la - lat) * 111.2, (lo - lon) * 111.2 * Math.cos(lat * Math.PI / 180));
    const grow = (b, m) => { const dl = m / 111200, dn = dl / Math.cos(b[0] * Math.PI / 180); return [b[0] - dl, b[1] + dl, b[2] - dn, b[3] + dn]; };
    const inside = (b, la, lo) => la >= b[0] && la <= b[1] && lo >= b[2] && lo <= b[3], over = (a, b) => a[0] <= b[1] && b[0] <= a[1] && a[2] <= b[3] && b[2] <= a[3];
    const areas = [], lifts = [];
    for (const el of d.elements || []) {
      if (!el.bounds) continue; const t = el.tags || {}, b = bbOf(el.bounds);
      if (t.aerialway) lifts.push({ b, name: t.name || '' });
      else if (t.name && (t.landuse === 'winter_sports' || t.site === 'piste')) {
        const same = areas.find((a) => a.name === t.name); if (same) same.bb = [Math.min(same.bb[0], b[0]), Math.max(same.bb[1], b[1]), Math.min(same.bb[2], b[2]), Math.max(same.bb[3], b[3])]; else areas.push({ name: t.name, bb: b, n: 0, kind: 'resort' });
      }
    }
    const loose = [];
    for (const l of lifts) {
      const c = [(l.b[0] + l.b[1]) / 2, (l.b[2] + l.b[3]) / 2], a = areas.find((x) => inside(grow(x.bb, 200), c[0], c[1]));
      if (a) a.n++; else loose.push(l);
    }
    const groups = [];   // skupiska luźnych wyciągów (do 400 m od siebie)
    for (const l of loose) {
      const hit = groups.filter((g) => over(grow(g.bb, 400), l.b));
      const g = hit[0] || { bb: l.b.slice(), lifts: [], kind: 'lifts' }; if (!hit[0]) groups.push(g);
      for (const h of hit.slice(1)) { g.lifts.push(...h.lifts); g.bb = [Math.min(g.bb[0], h.bb[0]), Math.max(g.bb[1], h.bb[1]), Math.min(g.bb[2], h.bb[2]), Math.max(g.bb[3], h.bb[3])]; groups.splice(groups.indexOf(h), 1); }
      g.lifts.push(l); g.bb = [Math.min(g.bb[0], l.b[0]), Math.max(g.bb[1], l.b[1]), Math.min(g.bb[2], l.b[2]), Math.max(g.bb[3], l.b[3])];
    }
    const out = areas.concat(groups.map((g) => { const nm = g.lifts.map((l) => l.name).filter(Boolean); return { kind: 'lifts', bb: g.bb, n: g.lifts.length, name: nm.length ? nm[0] + (g.lifts.length > 1 ? ` i ${g.lifts.length - 1} inn${g.lifts.length === 2 ? 'y' : 'e'}` : '') : 'Wyciągi bez nazwy' }; }));
    for (const r of out) { r.lat = (r.bb[0] + r.bb[1]) / 2; r.lon = (r.bb[2] + r.bb[3]) / 2; r.km = km(r.lat, r.lon); }
    return out.filter((r) => r.kind === 'resort' || r.n > 0).sort((a, b) => (b.n - a.n) || (a.km - b.km));
  }
  // jeden obszar obejmujący kilka ośrodków
  const unionPlace = (list, name) => { const bb = [Math.min(...list.map((r) => r.bb[0])), Math.max(...list.map((r) => r.bb[1])), Math.min(...list.map((r) => r.bb[2])), Math.max(...list.map((r) => r.bb[3]))];
    return { name, bb, lat: (bb[0] + bb[1]) / 2, lon: (bb[2] + bb[3]) / 2, type: 'winter_sports' }; };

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
    parseAsc, sampler, extent, overview, gridStep, buildTerrain, LIFT, ROAD, roadKind, bboxWGS, overpassQuery, ovArea, fetchOSM, projOSM, clipRuns, joinLines, osmToObjects, freshOSM, drawOSM, fitSlope, cropUI, gpGrids, gpPlan, gpPreview, gpBuild, findPlace, placeArea, widerArea, cropArea, findResorts, resortsFrom, unionPlace, demGrid, gpForest, orientTile, gpOrient, gpProbe, runsOnMountain, GitHub, objectsDoc };
  (typeof window !== 'undefined' ? window : globalThis).SnowGory = api;
})();
