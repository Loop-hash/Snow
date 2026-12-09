import assert from 'node:assert/strict';
import { track, matchRoute, newRoute, runOnRoute, compare, LiveGhost, canStartRoute } from '../www/js/routes.js';

// Kręta trasa ok. 900 m, przejazdy z GPS co 1 s, szum 3 m
const LAT0 = 49.68; const LON0 = 19.03;
const kx = Math.cos(LAT0 * Math.PI / 180) * 111320; const ky = 111320;
function path(s, off = 0) {          // [x, y] w metrach dla dystansu s
  const x = s;
  const y = 60 * Math.sin(s / 90) + off;
  return [x, y];
}
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
function ride(v, t0, off = 0, noise = 3, from = -40, to = 900) {
  const pts = [];
  for (let t = 0; ; t += 1) {
    const s = from + v * t;
    if (s > to) break;
    const [x, y] = path(s, off);
    pts.push({ t: t0 + t * 1000, lat: LAT0 + (y + rnd() * 2 * noise) / ky, lon: LON0 + (x + rnd() * 2 * noise) / kx, acc: 5 });
  }
  return pts;
}

const A = ride(10, 1e12);                 // 10 m/s
const B = ride(11, 2e12);                 // szybciej
const C = ride(10, 3e12, 150);            // równoległa trasa 150 m obok
const tA = track(A, 0, 9e12); const tB = track(B, 0, 9e12); const tC = track(C, 0, 9e12);
assert.ok(canStartRoute(tA));
assert.ok(Math.abs(tA.len - 1060) < 120, 'długość śladu ' + tA.len);

const route = newRoute(tA, 'r1', 'Trasa 1');
const rA = runOnRoute(tA, route);
assert.ok(rA, 'pierwszy przejazd pasuje do własnej trasy');
route.best = { key: 'A', time: rA.time, tt: rA.tt };
const mB = matchRoute(tB, [route]);
assert.ok(mB, 'drugi przejazd rozpoznany');
assert.equal(matchRoute(tC, [route]), null, 'trasa obok to inna trasa');
// odcinek pomiarowy jest taki sam: B szybszy o ok. 10%
const ratio = rA.time / mB.res.time;
assert.ok(Math.abs(ratio - 1.1) < 0.03, `czasy ${rA.time} / ${mB.res.time}`);
const cmp = compare(mB.res.tt, rA.tt);
const end = cmp[cmp.length - 1][1];
assert.ok(end < -5, 'B przed A na końcu: ' + end);

// przejazd, który zjeżdża z trasy w połowie, nie liczy się
const half = track(ride(10, 4e12, 0, 3, -40, 450), 0, 9e12);
assert.equal(matchRoute(half, [route]), null);

// duch na żywo: B jedzie przeciw najlepszemu A
const g = new LiveGhost([route]);
let st = null;
for (const p of B) st = g.push(p) || st;
assert.ok(st && st.route.id === 'r1', 'duch rozpoznał trasę');
assert.ok(Math.abs(st.dt - end) < 1.5, `duch ${st.dt} vs porównanie ${end}`);
console.log('routes: OK', rA.time, mB.res.time, end, st.dt);
