// Biblioteka tras na telefonie: które zjazdy to ta sama trasa, czasy przejazdów i rekordy.
// Trzymane w ustawieniach (localStorage), bo to kilka-kilkadziesiąt KB.
import * as store from './store.js';
import { track, matchRoute, newRoute, runOnRoute, canStartRoute, STEP } from './routes.js';

const KEY = 'routes';
const IDX = 'routeIdx';     // klucz zjazdu -> id trasy (0 = bez trasy, np. brak GPS)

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
    if (!route) {
      if (!canStartRoute(tr)) { idx[run.key] = 0; continue; }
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
