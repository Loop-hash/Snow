import assert from 'node:assert/strict';
import { parseTrack, parseFile, findRuns, runReport, freshRuns, imuStats } from '../www/js/importer.js';

// Sztuczny dzień w Szczyrku: GPS co 1 s, szum 3 m w poziomie i 4 m w pionie
const LAT0 = 49.70; const LON0 = 19.03;
const kx = Math.cos(LAT0 * Math.PI / 180) * 111320; const ky = 111320;
let seed = 11;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
const pts = [];
let t = Date.UTC(2026, 11, 12, 8, 0, 0); let x = 0; let y = 0; let z = 900; let nx = 0; let ny = 0; let nz = 0;
function go(sec, vx, vy, vz) {
  for (let i = 0; i < sec; i++) {
    x += vx; y += vy; z += vz; t += 1000;
    nx = 0.8 * nx + rnd() * 2; ny = 0.8 * ny + rnd() * 2; nz = 0.9 * nz + rnd() * 2;   // szum GPS jest skorelowany
    pts.push({ t, lat: LAT0 + (y + ny) / ky, lon: LON0 + (x + nx) / kx, alt: z + nz });
  }
}
go(60, 0.5, 0, 0);          // kolejka
go(420, 0, 2.4, 0.95);      // wyciąg krzesełkowy w górę (400 m)
go(90, 0.3, 0, 0);          // zapinanie
go(150, 1, -7, -2.6);       // zjazd 1 (~390 m w dół)
go(100, 0, 0, 0);           // postój na dole
go(420, 0, 2.4, 0.95);      // wyciąg
go(60, 0, 0, 0);
go(70, 2, -7, -2.7);        // zjazd 2, pierwsza część
go(20, 0, 0, 0);            // krótki postój na stoku (nie dzieli zjazdu)
go(80, -2, -7, -2.5);       // zjazd 2, druga część
go(120, 0.8, 0, 0);         // spacer do knajpy

const iso = (ms) => new Date(ms).toISOString();
const gpx = `<?xml version="1.0"?><gpx version="1.1" creator="test"><trk><name>Szczyrk</name><trkseg>
${pts.map((p) => `<trkpt lat="${p.lat.toFixed(7)}" lon="${p.lon.toFixed(7)}"><ele>${p.alt.toFixed(1)}</ele><time>${iso(p.t)}</time></trkpt>`).join('\n')}
</trkseg></trk></gpx>`;

const P = parseTrack(gpx);
assert.equal(P.length, pts.length);
assert.ok(P.every((p) => p.spd != null));
const runs = findRuns(P);
assert.equal(runs.length, 2, 'dwa zjazdy, bez wyciągów i spaceru: ' + JSON.stringify(runs));
assert.ok(Math.abs(runs[0].drop - 390) < 40, 'spadek 1: ' + runs[0].drop);
assert.ok(runs[1].dur > 150 && runs[1].dur < 185, 'zjazd 2 razem z krótkim postojem: ' + runs[1].dur);
assert.ok(runs[0].vmax > 22 && runs[0].vmax < 40, 'v max: ' + runs[0].vmax);

// TCX i KML z tymi samymi punktami
const tcx = `<?xml version="1.0"?><TrainingCenterDatabase><Activities><Activity><Lap><Track>
${pts.map((p) => `<Trackpoint><Time>${iso(p.t)}</Time><Position><LatitudeDegrees>${p.lat}</LatitudeDegrees><LongitudeDegrees>${p.lon}</LongitudeDegrees></Position><AltitudeMeters>${p.alt}</AltitudeMeters></Trackpoint>`).join('')}
</Track></Lap></Activity></Activities></TrainingCenterDatabase>`;
assert.equal(findRuns(parseTrack(tcx)).length, 2);
const kml = `<?xml version="1.0"?><kml xmlns:gx="http://www.google.com/kml/ext/2.2"><Document><Placemark><gx:Track>
${pts.map((p) => `<when>${iso(p.t)}</when>`).join('')}${pts.map((p) => `<gx:coord>${p.lon} ${p.lat} ${p.alt}</gx:coord>`).join('')}
</gx:Track></Placemark></Document></kml>`;
assert.equal(findRuns(parseTrack(kml)).length, 2);

// raporty i brak dubli
const reps = runs.map((r) => ({ ...runReport(r, 'gpx', 'a.gpx') }));
assert.equal(reps[0].t, 'run');
assert.equal(reps[0].src, 'gpx');
assert.equal(freshRuns(runs, reps).length, 0, 'drugi import tego samego pliku nic nie dodaje');
const snow = [{ t: 'run', tsr: runs[1].t0 + 3000, dur: runs[1].dur - 5 }];
assert.equal(freshRuns(runs, snow).length, 1, 'zjazd nagrany przez Snow nie jest dublowany');

// złe pliki
assert.throws(() => parseTrack('<html></html>'), /nie rozpoznaję/);
assert.throws(() => parseTrack('<gpx><trk><trkseg><trkpt lat="1" lon="2"></trkpt></trkseg></trk></gpx>'), /czasu/);

// CSV jak z phyphoxa (średnik, przecinek dziesiętny, czas od startu) i z metadanymi w ZIP-ie pominięty: czas z daty pliku
const t00 = pts[0].t - 1000;
const csv = '"Czas (s)";"Szerokość geograficzna (°)";"Długość geograficzna (°)";"Wysokość (m)";"Prędkość (m/s)";"Dokładność pozioma (m)"\n'
  + pts.map((p) => [(p.t - t00) / 1000, p.lat, p.lon, p.alt, '', 4].map((v) => String(v).replace('.', ',')).join(';')).join('\n');
const enc = new TextEncoder().encode(csv);
const res = await parseFile('Location.csv', enc.buffer, pts[pts.length - 1].t);
assert.equal(res.approx, true);
assert.ok(Math.abs(res.pts[0].t - pts[0].t) < 2000, 'czas z daty zapisu pliku');
assert.equal(findRuns(res.pts).length, 2, 'phyphox CSV: dwa zjazdy');
await assert.rejects(parseFile('x.csv', new TextEncoder().encode('a,b\n1,2').buffer, 0), /szerokością/);

// trudny ślad: skok wysokości z GPS o +25 m w połowie zjazdu i 70 s bez GPS w dolnej części - dalej jeden zjazd
{
  const hard = [];
  let tt = Date.UTC(2026, 11, 12, 12, 0, 0); let yy = 0; let zz = 900;
  const step = (n, vy, vz, f) => { for (let i = 0; i < n; i++) { yy += vy; zz += vz; tt += 1000; const p = { t: tt, lat: LAT0 + yy / ky, lon: LON0, alt: zz, spd: null }; if (!f || f(i, p)) hard.push(p); } };
  step(300, 2.4, 0.95);
  step(60, 0, 0);
  step(60, -7, -2.6, (i, p) => { if (i > 20 && i < 36) p.alt += 25; if (i >= 45) p.alt += 39; return true; });   // chwilowy skok i trwały uskok (jak w prawdziwym pliku z phyphoxa)
  step(70, -7, -2.6, () => false);
  step(40, -7, -2.6, (i, p) => { p.alt += 39 + 20 + i * 0.8; return true; });   // na dole wysokość z GPS jeszcze rośnie, choć jedziesz w dół
  step(60, 0, 0, (i, p) => { p.alt += 100; return true; });
  const hr = findRuns(fillSpeedHard(hard));
  assert.equal(hr.length, 1, 'jeden zjazd mimo szumu i dziury: ' + JSON.stringify(hr));
  assert.ok(hr[0].dur > 160, 'zjazd do samego dołu: ' + hr[0].dur);
}
function fillSpeedHard(p) { return parseTrack(`<gpx><trk><trkseg>${p.map((q) => `<trkpt lat="${q.lat}" lon="${q.lon}"><ele>${q.alt}</ele><time>${new Date(q.t).toISOString()}</time></trkpt>`).join('')}</trkseg></trk></gpx>`); }

// czujniki telefonu: 60 s jazdy, skręt co 1,5 s (obrót ±0,8 rad/s), szczyt 2,5 g przez sekundę, pojedyncze stuknięcie 6 g
{
  const bin = 0.05; const n = 70 / bin;
  const yaw = new Float32Array(n); const g = new Float32Array(n).fill(1);
  for (let i = 0; i < n; i++) { const t = i * bin; if (t > 5 && t < 65) yaw[i] = 0.8 * Math.sin(Math.PI * (t - 5) / 1.5); }
  for (let i = 30 / bin; i < 31 / bin; i++) g[i] = 2.5;
  g[40 / bin] = 6;
  const imu = { t0: 1e12, bin, g, yaw };
  const st = imuStats(imu, 1e12 + 5000, 1e12 + 65000, 'regular');
  assert.ok(Math.abs(st.turns - 40) <= 1, 'skręty: ' + st.turns);
  assert.ok(Math.abs(st.toe - st.heel) <= 1);
  assert.ok(st.gmax > 2.3 && st.gmax < 2.7, 'g max bez stuknięcia: ' + st.gmax);
  const first = st.tl[0][1];
  assert.equal(first, -1, 'regular: pierwszy skręt w lewo to pięta');
  assert.equal(imuStats(imu, 1e12 + 5000, 1e12 + 65000, 'goofy').tl[0][1], 1, 'goofy: w lewo to palce');
}

console.log('import: ok');
