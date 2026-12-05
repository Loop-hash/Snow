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
