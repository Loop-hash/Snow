// Trasy: te same zjazdy rozpoznane po śladzie GPS, rekordy, porównanie przejazdów i "duch" na żywo.
// Trasa = ślad wzorcowy (pierwszy przejazd) przepróbkowany co STEP m. Każdy kolejny przejazd rzutujemy
// na ten ślad: dostajemy czas od startu w funkcji przejechanego dystansu, więc dwa przejazdy można
// porównać metr po metrze (różnica czasu w każdym miejscu trasy).

export const STEP = 10;            // co ile metrów próbkujemy ślad
const ACC_MAX = 40;                // gorsze punkty GPS pomijamy
const GATE = 60;                   // start i koniec przejazdu muszą być tak blisko startu / końca trasy [m]
const MEAN_MAX = 25;               // średnia odległość śladu od trasy [m]
const MIN_LEN = 250;               // krótsze przejazdy nie tworzą tras
export const G0 = Math.ceil(GATE / STEP);   // czas mierzymy od punktu G0 trasy do punktu n-1-G0 (bramki),
                                            // żeby każdy przejazd miał ten sam odcinek pomiarowy

const R = 6371000;
const rad = Math.PI / 180;

function proj(lat0, lon0) {
  const kx = Math.cos(lat0 * rad) * R * rad;
  const ky = R * rad;
  return (lat, lon) => [(lon - lon0) * kx, (lat - lat0) * ky];
}

// Ślad przejazdu: punkty GPS z [t0, t1] przepróbkowane co STEP m. Zwraca {pts: [[lat, lon, t]], len} albo null.
export function track(points, t0, t1) {
  const ps = points.filter((p) => p.t >= t0 && p.t <= t1 && (p.acc == null || p.acc <= ACC_MAX) && p.lat != null)
    .sort((a, b) => a.t - b.t);
  if (ps.length < 5) return null;
  const P = proj(ps[0].lat, ps[0].lon);
  const out = [[ps[0].lat, ps[0].lon, ps[0].t]];
  let acc = 0;
  let prev = ps[0];
  let pxy = P(prev.lat, prev.lon);
  let len = 0;
  for (let i = 1; i < ps.length; i++) {
    const p = ps[i];
    const xy = P(p.lat, p.lon);
    const d = Math.hypot(xy[0] - pxy[0], xy[1] - pxy[1]);
    if (d > 150 || p.t - prev.t > 15000) {         // dziura w GPS: przerywamy płynne łączenie, ale idziemy dalej
      prev = p; pxy = xy; continue;
    }
    let need = STEP - acc;
    let used = 0;
    while (d - used >= need) {
      used += need;
      const f = used / d;
      out.push([prev.lat + (p.lat - prev.lat) * f, prev.lon + (p.lon - prev.lon) * f, prev.t + (p.t - prev.t) * f]);
      need = STEP;
    }
    acc = (acc + d) % STEP;
    len += d;
    prev = p; pxy = xy;
  }
  if (len < STEP * 3) return null;
  return { pts: out, len };
}

// Rzut śladu na trasę: dla każdego punktu (s wzdłuż trasy, t, odległość od trasy). Szukamy blisko
// poprzedniego dopasowania, żeby pętle i zakręty na sobie nie myliły kolejności.
export function align(tr, ref) {
  const P = proj(ref[0][0], ref[0][1]);
  const R2 = ref.map((p) => P(p[0], p[1]));
  let k = 0;
  const out = [];
  for (const p of tr.pts) {
    const xy = P(p[0], p[1]);
    let best = Infinity;
    let bs = 0;
    const lo = Math.max(0, k - 8);
    const hi = Math.min(R2.length - 1, k + 30);
    for (let i = lo; i < hi; i++) {
      const a = R2[i];
      const b = R2[i + 1];
      const vx = b[0] - a[0];
      const vy = b[1] - a[1];
      const L2 = vx * vx + vy * vy || 1;
      let f = ((xy[0] - a[0]) * vx + (xy[1] - a[1]) * vy) / L2;
      f = Math.max(0, Math.min(1, f));
      const d = Math.hypot(a[0] + vx * f - xy[0], a[1] + vy * f - xy[1]);
      if (d < best) { best = d; bs = (i + f) * STEP; k = i; }
    }
    out.push([bs, p[2], best]);
  }
  return out;
}

// Czas przejazdu na trasie: od przejścia startu do końca. Zwraca {time, t0, tt: czasy w punktach trasy, mean} albo null.
export function runOnRoute(tr, route) {
  const L = (route.ref.length - 1) * STEP;
  const a = align(tr, route.ref);
  // średnia tylko z punktów w obrębie trasy: dojazd przed startem i dalsza jazda za metą nie psują dopasowania
  const inner = a.filter((p) => p[0] > STEP && p[0] < L - STEP);
  if (inner.length < 3) return null;
  const mean = inner.reduce((x, p) => x + p[2], 0) / inner.length;
  if (mean > MEAN_MAX) return null;
  // czas, w którym przejazd mija dane miejsce trasy (pierwszy raz, interpolacja)
  const n = route.ref.length;
  const tt = new Array(n).fill(null);
  let j = 0;
  for (let i = 1; i < a.length; i++) {
    const [s0, t0] = a[i - 1];
    const [s1, t1] = a[i];
    if (s1 <= s0) continue;
    while (j < n && j * STEP <= s1) {
      if (j * STEP >= s0) tt[j] = t0 + ((t1 - t0) * (j * STEP - s0)) / (s1 - s0);
      j++;
    }
  }
  const first = tt.findIndex((x) => x != null);
  let last = n - 1;
  while (last >= 0 && tt[last] == null) last--;
  const g1 = n - 1 - G0;
  if (first < 0 || g1 <= G0 || first > G0 || last < g1) return null;     // nie przejechał obu bramek
  // dziury (np. chwilowy brak GPS) wypełniamy liniowo
  for (let i = first; i <= last; i++) {
    if (tt[i] != null) continue;
    let e = i;
    while (tt[e] == null) e++;
    for (let q = i; q < e; q++) tt[q] = tt[i - 1] + ((tt[e] - tt[i - 1]) * (q - i + 1)) / (e - i + 1);
    i = e;
  }
  const t0 = tt[G0];
  const rel = tt.map((x) => (x == null ? null : Math.round((x - t0) / 100) / 10));   // [s] od bramki startowej
  return { time: Math.round((tt[g1] - t0) / 100) / 10, t0, tt: rel, mean, len: L };
}

export function newRoute(tr, id, name) {
  return { id, name, ref: tr.pts.map((p) => [+p[0].toFixed(6), +p[1].toFixed(6)]), runs: [], best: null };
}

// Dopasuj przejazd do znanej trasy albo zwróć null (i wtedy może powstać nowa).
export function matchRoute(tr, routes) {
  if (!tr) return null;
  let best = null;
  for (const r of routes) {
    const res = fitRoute(tr, r);   // start w okolicy startu trasy; przejazd może zaczynać się wcześniej / kończyć później
    if (res && (!best || res.mean < best.res.mean)) best = { route: r, res };
  }
  return best;
}

// Przejazd to tylko kawałek tej trasy (np. zatrzymany w połowie albo z dziurą w GPS): prawie cały leży na niej
export function partOf(tr, route) {
  if (!tr) return false;
  const a = align(tr, route.ref);
  const on = a.filter((p) => p[2] < MEAN_MAX).length;
  return a.length >= 3 && on >= 0.8 * a.length;
}

// Dopasowanie przejazdu (może zaczynać się wcześniej) do trasy; null gdy nie przejechał jej od bramki do bramki
export function fitRoute(tr, r) {
  if (!tr) return null;
  const P = proj(r.ref[0][0], r.ref[0][1]);
  const r0 = P(r.ref[0][0], r.ref[0][1]);
  const L = (r.ref.length - 1) * STEP;
  if (tr.len < 0.6 * L || tr.len > 4 * L) return null;
  const near = tr.pts.findIndex((p) => { const q = P(p[0], p[1]); return Math.hypot(q[0] - r0[0], q[1] - r0[1]) < GATE; });
  if (near < 0) return null;
  return runOnRoute({ pts: tr.pts.slice(near), len: tr.len }, r);
}

export function canStartRoute(tr) {
  return !!tr && tr.len >= MIN_LEN;
}

// Porównanie dwóch przejazdów tej samej trasy: różnica czasu a − b w każdym punkcie [s]
export function compare(ttA, ttB) {
  const out = [];
  const n = Math.min(ttA.length, ttB.length);
  for (let i = G0; i < n - G0; i++) {          // odcinek pomiarowy: między bramkami, jak czasy przejazdów
    if (ttA[i] != null && ttB[i] != null) out.push([i * STEP, Math.round((ttA[i] - ttB[i]) * 10) / 10]);
  }
  return out;
}

// Duch na żywo: dostaje punkty GPS w trakcie zjazdu, rozpoznaje trasę po pierwszych metrach i podaje,
// o ile jesteś przed / za najlepszym przejazdem (ujemne = przed rekordem).
export class LiveGhost {
  constructor(routes) {
    this.routes = routes.filter((r) => r.best && r.best.tt);
    this.pts = [];
    this.route = null;
    this.k = 0;
    this.tg = null;           // kiedy minąłeś bramkę startową
    this.prev = null;
    this.dt = null;
    this.s = 0;
  }

  push(p) {
    if (p.acc != null && p.acc > ACC_MAX) return this.state();
    this.pts.push(p);
    if (!this.route) this._find();
    else this._step(p);
    return this.state();
  }

  state() {
    if (!this.route) return null;
    const L = (this.route.ref.length - 1) * STEP;
    return { route: this.route, dt: this.dt, s: this.s, L, best: this.route.best.time };
  }

  _find() {
    if (this.pts.length < 4) return;
    for (const r of this.routes) {
      const P = proj(r.ref[0][0], r.ref[0][1]);
      // start trasy minięty w tym zjeździe i kolejne punkty leżą na trasie
      const xy = this.pts.map((p) => P(p.lat, p.lon));
      const i0 = xy.findIndex((q) => Math.hypot(q[0], q[1]) < 30);
      if (i0 < 0 || xy.length - i0 < 3) continue;
      const a = align({ pts: this.pts.slice(i0).map((p) => [p.lat, p.lon, p.t]) }, r.ref);
      const far = a[a.length - 1][0];
      if (far < 40 || a.some((q) => q[2] > MEAN_MAX * 1.5)) continue;
      this.route = r;
      this.k = 0;
      for (const q of this.pts.slice(i0)) this._step(q);
      return;
    }
  }

  _step(p) {
    const r = this.route;
    const a = align({ pts: [[p.lat, p.lon, p.t]] }, r.ref.slice(this.k));
    const [s, , dist] = a[0];
    if (dist > 60) return;                       // zjechał z trasy: duch czeka
    const sAbs = this.k * STEP + s;
    this.k = Math.max(0, Math.floor(sAbs / STEP) - 2);
    this.s = sAbs;
    const sg = G0 * STEP;
    if (this.tg == null && sAbs >= sg) {
      const pv = this.prev;
      this.tg = pv && pv.s < sg && sAbs > pv.s ? pv.t + ((p.t - pv.t) * (sg - pv.s)) / (sAbs - pv.s) : p.t;
    }
    this.prev = { s: sAbs, t: p.t };
    if (this.tg == null) return;
    const i = Math.min(r.best.tt.length - 1, Math.floor(sAbs / STEP));
    const f = sAbs / STEP - i;
    const a0 = r.best.tt[i];
    const a1 = r.best.tt[Math.min(i + 1, r.best.tt.length - 1)];
    if (a0 == null || a1 == null) return;
    const ghost = a0 + (a1 - a0) * f;
    this.dt = Math.round(((p.t - this.tg) / 1000 - ghost) * 10) / 10;
  }
}
