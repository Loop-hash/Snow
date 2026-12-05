// Testy wspólnego modułu gór: npm test
import assert from 'node:assert/strict';
globalThis.window = globalThis;
await import('../www/js/gory/core.js');
const G = globalThis.SnowGory;

// PUWG 1992: wartości z pyproj (EPSG:4326 -> EPSG:2180)
for (const [lon, lat, x, y] of [[19.84, 49.66, 560605.283, 199516.787], [19.03, 49.68, 502163.600, 201401.482], [14.2, 54.0, 185570.418, 692391.867]]) {
  const [X, Y] = G.GEO.fwd(lon, lat); assert.ok(Math.abs(X - x) < 0.01 && Math.abs(Y - y) < 0.01, `fwd ${lon},${lat}`);
  const [l2, b2] = G.GEO.inv(X, Y); assert.ok(Math.abs(l2 - lon) < 1e-6 && Math.abs(b2 - lat) < 1e-6, 'inv');
}

// sztuczny arkusz NMT/NMPT 1 m: stok w górę na północ, las w żlebie
const nc = 220, nr = 320, X0 = 600000, Y0 = 200000;
const zf = (i, j) => 700 + j * 0.22 + 10 * Math.sin(i / 50) - 25 * Math.exp(-(((i - 60) / 30) ** 2));
const tree = (i, j) => (Math.abs(i - 60) < 25 && (i % 6 < 3) && (j % 6 < 3) ? 18 : 0);
const asc = (f) => { let s = `ncols ${nc}\nnrows ${nr}\nxllcorner ${X0}\nyllcorner ${Y0}\ncellsize 1.0\nNODATA_value -9999\n`;
  for (let r = 0; r < nr; r++) { const j = nr - 1 - r, row = []; for (let i = 0; i < nc; i++) row.push((r === 5 && i === 7) ? '-9999' : f(i, j).toFixed(2)); s += row.join(' ') + '\r\n'; } return s; };
const nmt = G.parseAsc(asc(zf), 'nmt.asc'), nmpt = G.parseAsc(asc((i, j) => zf(i, j) + tree(i, j)), 'nmpt.asc');
assert.equal(nmt.nc, nc); assert.equal(nmt.x0, X0 + 0.5); assert.ok(Number.isNaN(nmt.data[5 * nc + 7]), 'nodata -> NaN');
assert.throws(() => G.parseAsc('to nie jest asc', 'x'), /ASC/);
const zs = G.sampler([nmt]); assert.ok(Math.abs(zs(X0 + 100.5, Y0 + 50.5) - zf(100, 50)) < 0.02, 'sampler');
const ov = G.overview([nmt], 200); assert.ok(ov.cw > 10 && ov.ch > 10 && ov.rgba.length === ov.cw * ov.ch * 4);

const t = G.buildTerrain([nmt], [nmpt], 'Test Góra Łącka', X0 + 10, Y0 + 10, 200, 300);
assert.equal(t.id, 'test-gora-lacka'); assert.equal(t.step, 1); assert.equal(t.nx, 201); assert.equal(t.ny, 301);
assert.ok(Math.abs(G.hAt(t, 50, 100) + t.zmin - zs(t.x0 + 50, t.y0 + 100)) < 0.02, 'wysokość terenu');
const nT = t.trees.length / 3; assert.ok(nT > 100 && nT < 3000, 'drzewa: ' + nT);
assert.ok(Math.abs(t.trees[2] * t.th - 18) < 2.5, 'wysokość drzewa');

// paczka: zapis i odczyt
const back = G.terenFrom(JSON.parse(JSON.stringify(G.terenToJSON(t))));
assert.deepEqual([...back.dem.slice(0, 50)], [...t.dem.slice(0, 50)]); assert.equal(back.trees.length, t.trees.length); assert.equal(back.zmax, t.zmax);
const pk = G.packFrom(JSON.parse(JSON.stringify(G.packJSON(t, [{ id: 'a', t: 'lamp', p: [1, 2], h: 9 }]))));
assert.equal(pk.objects.length, 1); assert.throws(() => G.packFrom({ format: 'x' }));
assert.equal(G.b64ToUtf8(G.utf8ToB64('Zażółć gęślą jaźń')), 'Zażółć gęślą jaźń');

// OpenStreetMap (odpowiedź Overpass)
const ll = (x, y) => { const [lon, lat] = G.GEO.inv(t.x0 + x, t.y0 + y); return { lon, lat }; };
const osm = { elements: [
  { type: 'way', tags: { aerialway: 't-bar', name: 'Orczyk A' }, geometry: [ll(150, 280), ll(140, 20)] },
  { type: 'way', tags: { 'piste:type': 'downhill', 'piste:difficulty': 'intermediate' }, geometry: [ll(100, 10), ll(110, 150), ll(90, 290)] },
  { type: 'way', tags: { building: 'yes', 'building:levels': '2' }, geometry: [ll(20, 20), ll(40, 30), ll(35, 40), ll(15, 30), ll(20, 20)] },
  { type: 'way', tags: { highway: 'path' }, geometry: [ll(0, 0), ll(10, 10)] },
  // droga pocięta w OSM na dwa odcinki, wychodzi poza teren z obu stron
  { type: 'way', tags: { highway: 'tertiary', name: 'Zakopiańska' }, geometry: [ll(-80, 50), ll(60, 60)] },
  { type: 'way', tags: { highway: 'tertiary', name: 'Zakopiańska' }, geometry: [ll(60, 60), ll(150, 70), ll(320, 80)] },
  { type: 'way', tags: { highway: 'track' }, geometry: [ll(30, 120), ll(60, 200), ll(120, 260)] },
  { type: 'way', tags: { highway: 'service' }, geometry: [ll(300, 10), ll(400, 10)] },
  { type: 'node', lat: ll(100, 150).lat, lon: ll(100, 150).lon, tags: { place: 'hamlet', name: 'Kowalówka' } },
  { type: 'node', lat: ll(180, 290).lat, lon: ll(180, 290).lon, tags: { natural: 'peak', name: 'Wierch', ele: '812.4' } }] };
const r = G.osmToObjects(osm, t, []);
assert.equal(r.objects.length, 7, r.text);
assert.match(r.text, /2 drogi\.$/);
const roads = r.objects.filter((o) => o.t === 'road'), zak = roads.find((o) => o.name === 'Zakopiańska');
assert.equal(roads.length, 2); assert.equal(zak.kind, 'glowna'); assert.equal(zak.w, 7);
assert.ok(Math.abs(zak.pts[0][0]) < 0.11 && Math.abs(zak.pts[zak.pts.length - 1][0] - 200) < 0.11, 'droga przycięta do krawędzi: ' + JSON.stringify(zak.pts));
assert.equal(zak.pts.length, 4, 'odcinki sklejone w jedną drogę');
assert.equal(roads.find((o) => o.kind === 'polna').pts.length, 3);
const lbl = r.objects.filter((o) => o.t === 'label').map((o) => o.text).sort(); assert.deepEqual(lbl, ['Kowalówka', '▲ Wierch 812 m']);
assert.equal(G.freshOSM(r.objects, G.osmToObjects(osm, t, r.objects).objects).length, 0, 'drugi import nic nie dubluje');
assert.deepEqual(G.clipRuns([[-10, 5], [5, 5], [5, -5], [8, -5], [8, 15], [30, 15]], 10, 10).map((q) => q.length), [3, 2]);
const ov2 = { minX: t.x0, maxY: t.y0 + 300, f: 1, cw: 200, ch: 300 }, fit = G.fitSlope(osm, ov2, 10);
assert.ok(fit && fit.y < 15 && fit.h > 270 && fit.x > 75 && fit.x < 85, 'kadr wokół stoku ' + JSON.stringify(fit));
const calls = []; const ctx = new Proxy({}, { get: (o, k) => (k in o ? o[k] : (...a) => calls.push(k)), set: (o, k, v) => { o[k] = v; return true; } });
G.drawOSM(ctx, osm, ov2); assert.ok(calls.filter((c) => c === 'stroke').length >= 6 && calls.includes('fillText'), 'rysowanie mapy');
const lift = r.objects.find((o) => o.t === 'lift'); assert.equal(lift.kind, 'orczyk'); assert.ok(lift.a[1] < lift.b[1], 'dolna stacja na dole');
const piste = r.objects.find((o) => o.t === 'piste'); assert.equal(piste.diff, 'czerwona'); assert.ok(piste.pts[0][1] > piste.pts[2][1], 'trasa od góry');
const b = r.objects.find((o) => o.t === 'building'); assert.equal(b.h, 6); assert.ok(Math.abs(b.rot - 26.6) < 1, 'obrót budynku ' + b.rot);
assert.match(G.overpassQuery(t), /aerialway/);
assert.deepEqual([1, 2, 5, 12, 22, 25, 1000].map((n) => G.ile(n, G.W.lift)), ['1 wyciąg', '2 wyciągi', '5 wyciągów', '12 wyciągów', '22 wyciągi', '25 wyciągów', '1000 wyciągów'].map((x) => x.replace('1000', (1000).toLocaleString('pl-PL'))));
console.log('gory: OK', { drzew: nT, krok: t.step });

// ---------- Geoportal (udawany WCS) ----------
{
  const Z = (x, y) => 500 + 0.05 * (x - 556000) + 0.08 * (y - 188000) + 6 * Math.sin(x / 70) * Math.cos(y / 90);
  const calls = [];
  globalThis.fetch = async (url) => {
    const u = new URL(url); calls.push(u.searchParams.get('REQUEST') + ' ' + (u.searchParams.get('COVERAGE') || ''));
    if (u.searchParams.get('REQUEST') === 'GetCapabilities') {
      const isN = /NMPT/.test(u.pathname);
      return { ok: true, status: 200, text: async () => `<WCS_Capabilities><Service><name>WCS</name></Service><ContentMetadata><CoverageOfferingBrief><name>${isN ? 'DSM_PL-KRON86-NH' : 'DTM_PL-EVRF2007-NH'}</name></CoverageOfferingBrief><CoverageOfferingBrief><name>${isN ? 'NMPT_PODGLAD' : 'DTM_PL-KRON86-NH_TIFF'}</name></CoverageOfferingBrief></ContentMetadata></WCS_Capabilities>` };
    }
    const [x0, y0, x1, y1] = u.searchParams.get('BBOX').split(',').map(Number), w = +u.searchParams.get('WIDTH'), h = +u.searchParams.get('HEIGHT'), cs = (x1 - x0) / w;
    assert.ok(Math.abs(cs - (y1 - y0) / h) < 1e-9, 'kwadratowe komórki'); assert.ok(w <= 1010 && h <= 1010, 'kafelek ≤ 1000 px: ' + w + '×' + h);
    const surf = /NMPT/.test(u.pathname), val = (x, y) => (Z(x, y) + (surf && (Math.round(x / 9) + Math.round(y / 9)) % 3 === 0 ? 15 : 0)).toFixed(2);
    let t;
    if (!surf) {
      t = `ncols ${w}\nnrows ${h}\nxllcorner ${x0}\nyllcorner ${y0}\ncellsize ${cs}\nNODATA_value -9999\n`;
      for (let r = 0; r < h; r++) { const row = []; for (let c = 0; c < w; c++) row.push(val(x0 + (c + 0.5) * cs, y1 - (r + 0.5) * cs)); t += row.join(' ') + '\n'; }
    } else {   // jak prawdziwe NMPT: na boku (kolumny = północ, wiersze = wschód od wschodu), xllcorner = northing
      t = `ncols ${h}\nnrows ${w}\nxllcorner ${y0}\nyllcorner ${x0}\ncellsize ${cs}\nNODATA_value -9999\n`;
      for (let r = 0; r < w; r++) { const row = []; for (let c = 0; c < h; c++) row.push(val(x0 + (w - 1 - r + 0.5) * cs, y0 + (c + 0.5) * cs)); t += row.join(' ') + '\n'; }
    }
    if (surf) t = `--wcs\r\nContent-Type: text/xml\r\nContent-ID: wcs.xml\r\n\r\n<gml:RectifiedGridCoverage><gml:name>x</gml:name></gml:RectifiedGridCoverage>\r\n--wcs\r\nContent-Type: image/x-aaigrid\r\nContent-Transfer-Encoding: binary\r\nContent-ID: coverage/out.asc\r\n\r\n${t.replace(/\n/g, '\r\n')}--wcs--\r\n`;
    return { ok: true, status: 200, text: async () => t };
  };
  const grids = await G.gpGrids('nmt', 556000, 188000, 2300, 1500, 1, () => {});
  assert.equal(grids.length, 6, 'kafelki 3×2');
  const zs = G.sampler(grids); let worst = 0;
  for (let k = 0; k < 4000; k++) { const x = 556000 + Math.random() * 2300, y = 188000 + Math.random() * 1500; worst = Math.max(worst, Math.abs(zs(x, y) - Z(x, y))); }
  for (const x of [556999.7, 557000, 557000.4, 558000.2]) { const v = zs(x, 188999.9); assert.ok(!isNaN(v), 'szew kafelków ' + x); }
  assert.ok(worst < 0.2, 'siatka z kafelków zgadza się z terenem, max błąd ' + worst.toFixed(3));
  assert.ok(calls.some((c) => c === 'GetCoverage DTM_PL-EVRF2007-NH'));
  const P = G.gpPlan(1610, 3260, true); assert.equal(P.rP, 2); assert.ok(P.mb >= 8 && P.mb <= 16, 'szacunek MB ' + P.mb);
  const msgs = [], t = await G.gpBuild({ x0: 556100, y0: 188100, w: 600, h: 400 }, 'Testowa', true, (m) => msgs.push(m));
  assert.ok(t.trees.length / 3 > 50, 'drzewa z NMPT: ' + t.trees.length / 3);
  assert.ok(calls.includes('GetCoverage DSM_PL-KRON86-NH'), 'NMPT: warstwa z GetCapabilities');
  assert.ok(msgs.some((m) => /rzeźbę terenu.*1\/1/.test(m)) && msgs.some((m) => /las/.test(m)), msgs.join(' | '));
  assert.ok(Math.abs((G.hAt(t, 300, 200) - G.hAt(t, 0, 0)) - (Z(556400, 188300) - Z(556100, 188100))) < 0.5, 'wysokość w środku góry');
  // las doliczony do gotowej góry bez lasu
  const bare = await G.gpBuild({ x0: 556100, y0: 188100, w: 600, h: 400 }, 'Bez lasu', false, () => {});
  assert.equal(bare.trees.length, 0);
  const g0 = G.demGrid(bare); assert.ok(Math.abs(G.sampler([g0])(556100 + 300, 188100 + 200) - Z(556400, 188300)) < 0.6, 'siatka z gotowej góry');
  const wf = await G.gpForest(bare, () => {});
  assert.ok(wf.trees.length / 3 > 50 && wf.dem === bare.dem, 'las doliczony: ' + wf.trees.length / 3);
  // błąd usługi
  globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => '<ServiceExceptionReport><ServiceException code="InvalidParameterValue">Coverage not found</ServiceException></ServiceExceptionReport>' });
  await assert.rejects(G.gpGrids('nmt', 600000, 200000, 500, 500, 5), /Coverage not found/);
  // miejsce -> obszar
  const a = G.placeArea({ lat: 49.567, lon: 19.79, bb: [49.560, 49.575, 19.780, 19.800] });
  assert.ok(a.w >= 2500 && a.w < 4000 && a.h >= 2500, JSON.stringify(a));
  assert.throws(() => G.placeArea({ lat: 48.2, lon: 16.37 }), /poza Polską/);
  const a2 = G.placeArea({ lat: 49.567, lon: 19.79 }); assert.equal(a2.w, 5000);
  assert.ok(G.gpOrient.some((x) => /^nmpt: na boku/.test(x)), 'NMPT obrócone: ' + G.gpOrient.join(' | '));
  assert.ok(G.gpOrient.some((x) => /^nmt: zwykłe/.test(x)));
  // bez terenu odniesienia: decyduje nagłówek (kafelek kwadratowy)
  { const g = { nc: 4, nr: 4, cs: 1, x0: 200.5, y0: 100.5, data: Float32Array.from({ length: 16 }, (_, k) => k), name: 't' };
    const o = G.orientTile(g, 100, 200, 104, 204, 1); assert.equal(o.how, 'na boku'); assert.equal(o.g.x0, 100.5);
    // komórka NW nowej siatki (wiersz 0, kol. 0) = wschód 0, północ 3 -> stary wiersz W-1-0=3, stara kolumna 3
    assert.equal(o.g.data[0], 15); assert.equal(o.g.data[3], 3); }
  console.log('geoportal: OK', { kafelki: grids.length, maxBlad: +worst.toFixed(3), drzew: t.trees.length / 3 });
}

// ---------- ośrodki w okolicy ----------
{
  const B = (s, n, w, e) => ({ minlat: s, maxlat: n, minlon: w, maxlon: e }), L = (la, lo, name) => ({ type: 'way', tags: { aerialway: 'chair_lift', name }, bounds: B(la, la + 0.004, lo, lo + 0.002) });
  const d = { elements: [
    { type: 'relation', tags: { landuse: 'winter_sports', name: 'Szczyrk Mountain Resort' }, bounds: B(49.68, 49.72, 19.00, 19.05) },
    { type: 'way', tags: { landuse: 'winter_sports', name: 'Szczyrk Mountain Resort' }, bounds: B(49.69, 49.725, 19.01, 19.04) },
    { type: 'way', tags: { landuse: 'winter_sports', name: 'Beskid Sport Arena' }, bounds: B(49.70, 49.71, 19.08, 19.10) },
    L(49.69, 19.01, 'Skrzyczne'), L(49.70, 19.02, 'Hala Skrzyczeńska'), L(49.695, 19.03, ''), L(49.71, 19.035, 'Golgota'), L(49.715, 19.02, 'Czyrna'),
    L(49.702, 19.085, 'BSA 1'), L(49.704, 19.09, 'BSA 2'),
    L(49.66, 19.12, 'Orczyk Zielony'), L(49.661, 19.123, ''),
    L(49.75, 18.95, '')] };
  const R = G.resortsFrom(d, 49.70, 19.04);
  assert.deepEqual(R.map((r) => [r.name, r.n]), [['Szczyrk Mountain Resort', 5], ['Beskid Sport Arena', 2], ['Orczyk Zielony i 1 inny', 2], ['Wyciągi bez nazwy', 1]]);
  assert.ok(R[0].bb[1] >= 49.725 && R[0].bb[0] <= 49.68, 'obszar SMR z relacji i drogi razem');
  const u = G.unionPlace(R.slice(0, 2), 'Szczyrk: wszystkie'), a = G.placeArea(u);
  assert.ok(a.w > 7000 && a.w < 10000, 'obszar dla dwóch ośrodków ' + JSON.stringify(a));
  // duży obszar: drzewa w oczku 3 m i skala ts > 0.1 dla ponad 6,5 km
  const Wm = 7000, Hm = 300, g1 = { nc: 702, nr: 32, cs: 10, x0: 0, y0: 0, data: new Float32Array(702 * 32).fill(500) }, g2 = { nc: 2335, nr: 102, cs: 3, x0: 0, y0: 0, data: new Float32Array(2335 * 102) };
  for (let r = 0; r < 102; r++) for (let c = 0; c < 2335; c++) g2.data[r * 2335 + c] = 500 + ((Math.round(c / 3) + Math.round(r / 3)) % 3 === 0 ? 15 : 0);
  const big = G.buildTerrain([g1], [g2], 'Duża', 0, 0, Wm, Hm, 3);
  assert.ok(big.ts >= 0.2, 'ts ' + big.ts);
  let mx = 0; for (let k = 0; k < big.trees.length; k += 3) mx = Math.max(mx, big.trees[k] * big.ts);
  assert.ok(mx > 6600 && mx <= Wm, 'drzewa aż do końca obszaru: ' + mx);
  console.log('ośrodki: OK', R.length, 'drzew na 7 km:', big.trees.length / 3);
}

// ---------- zjazdy z telefonu na modelu góry ----------
{
  const ll = (x, y) => { const [lon, lat] = G.GEO.inv(t.x0 + x, t.y0 + y); return { lon, lat }; };
  const T0 = 1764590000000, gps = [];
  for (let k = 0; k <= 40; k++) { const p = ll(50 + k * 2, 280 - k * 6); gps.push({ t: T0 + k * 1000, ...p, spd: k === 10 ? null : 6 }); }   // 6 m/s w dół stoku
  for (let k = 0; k < 10; k++) gps.push({ t: T0 + 100000 + k * 1000, ...ll(900, 900) });                                              // inny zjazd, poza górą
  const reps = [{ t: 'run', key: 'r1', tsr: T0, dur: 40 }, { t: 'run', key: 'r2', tsr: T0 + 100000, dur: 9 }, { t: 'jump', key: 'j1', tsr: T0 + 5000 }];
  const R = G.runsOnMountain(t, reps, gps);
  assert.equal(R.length, 1, 'tylko zjazd na tej górze'); assert.equal(R[0].key, 'r1');
  assert.ok(R[0].pts.length >= 35 && R[0].pts.every((p) => p[0] >= 0 && p[1] >= 0 && p[0] <= t.w && p[1] <= t.h));
  assert.ok(Math.abs(R[0].pts[0][0] - 50) < 0.5 && Math.abs(R[0].pts[0][1] - 280) < 0.5, 'położenie ' + R[0].pts[0]);
  const v = R[0].pts.map((p) => p[3]); assert.ok(v.every((x) => x > 18 && x < 26), 'prędkość km/h ' + v.slice(8, 12));
  console.log('zjazdy na górze: OK', R[0].pts.length, 'punktów');
}
