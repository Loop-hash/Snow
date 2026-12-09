// Biblioteka tras na telefonie: które zjazdy to ta sama trasa, czasy przejazdów i rekordy.
// Trzymane w ustawieniach (localStorage), bo to kilka-kilkadziesiąt KB.
import * as store from './store.js';
import { track, matchRoute, newRoute, runOnRoute, canStartRoute, partOf, fitRoute, STEP } from './routes.js';

const KEY = 'routes';
const IDX = 'routeIdx';
const DIRTY = 'routeDirty';   // trzeba przeliczyć trasy od nowa (np. pierwsza była tylko kawałkiem)     // klucz zjazdu -> id trasy (0 = bez trasy, np. brak GPS)

export function routes() {
  return store.getSetting(KEY, []);
}
function save(rs, idx) {
  store.setSetting(KEY, rs);
  if (idx) store.setSetting(IDX, idx);
}
export function routeOf(runKey) {
  const id = store.getSetting(IDX, {})[runKey];
  return id ? routes().find((r) => r.id === id) || null : null;
}

function pickBest(r) {
  const ok = r.runs.filter((x) => x.time > 0).sort((a, b) => a.time - b.time);
  r.best = ok[0] ? { key: ok[0].key, time: ok[0].time, tt: ok[0].tt, day: ok[0].day } : null;
}

// Przypisz zjazdy z dnia do tras. Zwraca listę zdarzeń {run, route, record, first} dla nowych przypisań.
export function indexRuns(runs, pts, day) {
  const rs = routes();
  const idx = store.getSetting(IDX, {});
  const events = [];
  let changed = false;
  for (const run of runs) {
    if (run.t !== 'run' || idx[run.key] !== undefined) continue;
    const t1 = run.tsr + (run.dur || 0) * 1000;
    if (Date.now() - t1 < 15000 && !pts.some((p) => p.t > t1)) continue;     // GPS jeszcze nie dojechał
    const tr = track(pts, run.tsr - 8000, t1 + 8000);
    changed = true;
    if (!tr) { idx[run.key] = 0; continue; }
    const m = matchRoute(tr, rs);
    let route = m && m.route;
    let res = m && m.res;
    let first = false;
    if (route && tr.len > 1.4 * routeLen(route)) store.setSetting(DIRTY, true);   // dłuższy przejazd: może trasa jest dłuższa
    if (!route) {
      if (rs.some((r) => partOf(tr, r))) { idx[run.key] = 0; continue; }      // kawałek znanej trasy: bez czasu
      if (!canStartRoute(tr)) { idx[run.key] = 0; continue; }
      if (rs.some((r) => partOf({ pts: r.ref.map((p) => [p[0], p[1], 0]), len: routeLen(r) }, newRoute(tr, '', '')))) store.setSetting(DIRTY, true);
      route = newRoute(tr, 'r' + Date.now().toString(36) + rs.length, `Trasa ${rs.length + 1}`);
      res = runOnRoute(tr, route);
      if (!res) { idx[run.key] = 0; continue; }
      rs.push(route);
      first = true;
    }
    const prevBest = route.best ? route.best.time : null;
    route.runs.push({ key: run.key, day, tsr: run.tsr, time: res.time, tt: res.tt });
    pickBest(route);
    idx[run.key] = route.id;
    events.push({ run, route, time: res.time, first, record: !first && prevBest != null && res.time < prevBest, prevBest });
  }
  if (changed) save(rs, idx);
  return events;
}

export function removeRuns(keys) {
  const rs = routes();
  const idx = store.getSetting(IDX, {});
  for (const k of keys) delete idx[k];
  for (const r of rs) {
    const n = r.runs.length;
    r.runs = r.runs.filter((x) => !keys.includes(x.key));
    if (r.runs.length !== n) pickBest(r);
  }
  save(rs.filter((r) => r.runs.length), idx);
}

export function rename(id, name) {
  const rs = routes();
  const r = rs.find((x) => x.id === id);
  if (r) { r.name = name.slice(0, 40); save(rs); }
}

export function rank(route, key) {
  const ok = route.runs.slice().sort((a, b) => a.time - b.time);
  return ok.findIndex((x) => x.key === key) + 1;
}

export const routeLen = (r) => (r.ref.length - 1) * STEP;

// Jednorazowo przejrzyj stare dni (zjazdy sprzed tej funkcji)
export async function backfill() {
  if (store.getSetting('routeBackfill', false)) return 0;
  let n = 0;
  for (const day of await store.allDays()) {
    const [reps, pts] = await Promise.all([store.reportsOfDay(day), store.gpsOfDay(day)]);
    n += indexRuns(reps.filter((r) => r.t === 'run').sort((a, b) => a.tsr - b.tsr), pts, day).length;
  }
  store.setSetting('routeBackfill', true);
  return n;
}

// Przelicz wszystkie trasy od nowa. Trasą zostaje przejazd, który najlepiej opisuje grupę zjazdów:
// pokrywa go wiele przejazdów i jest długi (wynik = liczba × długość²). Kawałki trasy (zjazd przerwany
// w połowie, dziura w GPS) nie tworzą własnych tras i nie dostają czasu. Własne nazwy tras zostają.
export async function rebuild(force) {
  if (!force && !store.getSetting(DIRTY, false) && store.getSetting('routeRebuild', 0) >= 1) return false;
  const old = routes();
  const oldIdx = store.getSetting(IDX, {});
  const items = [];
  for (const day of await store.allDays()) {
    const [reps, pts] = await Promise.all([store.reportsOfDay(day), store.gpsOfDay(day)]);
    for (const run of reps.filter((r) => r.t === 'run').sort((a, b) => a.tsr - b.tsr)) {
      const tr = track(pts, run.tsr - 8000, run.tsr + (run.dur || 0) * 1000 + 8000);
      items.push({ run, day, tr });
    }
  }
  const idx = {};
  const rs = [];
  let left = items.filter((x) => canStartRoute(x.tr));
  while (left.length) {
    let best = null;
    for (const c of left) {
      const r = newRoute(c.tr, '', '');
      const cov = left.filter((m) => fitRoute(m.tr, r));
      const sc = cov.length * c.tr.len * c.tr.len;
      if (cov.length && (!best || sc > best.sc)) best = { r, cov, sc, c };
    }
    if (!best) break;
    const r = best.r;
    for (const m of best.cov) {
      const res = fitRoute(m.tr, r);
      r.runs.push({ key: m.run.key, day: m.day, tsr: m.run.tsr, time: res.time, tt: res.tt });
      idx[m.run.key] = 'x';
    }
    left = left.filter((m) => !idx[m.run.key] && !partOf(m.tr, r));
    rs.push(r);
  }
  rs.sort((a, b) => Math.min(...a.runs.map((x) => x.tsr)) - Math.min(...b.runs.map((x) => x.tsr)));
  rs.forEach((r, k) => {
    r.runs.sort((a, b) => a.tsr - b.tsr);
    r.id = 'r' + Date.now().toString(36) + k;
    // nazwa: własna nazwa starej trasy, która miała najwięcej tych samych zjazdów
    const votes = {};
    for (const x of r.runs) { const o = oldIdx[x.key]; if (o) votes[o] = (votes[o] || 0) + 1; }
    const o = old.find((q) => q.id === Object.keys(votes).sort((a, b) => votes[b] - votes[a])[0]);
    r.name = o && !/^Trasa \d+$/.test(o.name) ? o.name : `Trasa ${k + 1}`;
    pickBest(r);
    for (const x of r.runs) idx[x.key] = r.id;
  });
  for (const it of items) if (!idx[it.run.key]) idx[it.run.key] = 0;
  save(rs, idx);
  store.setSetting(DIRTY, false);
  store.setSetting('routeRebuild', 1);
  store.setSetting('routeBackfill', true);
  return true;
}
