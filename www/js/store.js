// Pamięć apki: raporty ze Snowa i ślad GPS w IndexedDB, drobne ustawienia w localStorage.
import { dayKey, reportKey } from './logic.js';

const DB_NAME = 'snow';
const DB_VER = 2;   // 2: góry
let dbp = null;

function db() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('reports')) {
          const s = d.createObjectStore('reports', { keyPath: 'key' });
          s.createIndex('day', 'day');
        }
        if (!d.objectStoreNames.contains('gps')) d.createObjectStore('gps', { keyPath: 't' });
        if (!d.objectStoreNames.contains('gory')) d.createObjectStore('gory', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function all(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// Raport ze Snowa (run / jump / crash). tsr = czas rzeczywisty (ustalony wcześniej).
export async function putReport(rep) {
  const d = await db();
  const r = { ...rep, key: reportKey(rep), day: dayKey(rep.tsr) };
  const tx = d.transaction('reports', 'readwrite');
  tx.objectStore('reports').put(r);
  await done(tx);
  return r;
}

export async function reportsOfDay(day) {
  const d = await db();
  const tx = d.transaction('reports');
  return all(tx.objectStore('reports').index('day').getAll(day));
}

export async function allDays() {
  const d = await db();
  const idx = d.transaction('reports').objectStore('reports').index('day');
  return new Promise((resolve, reject) => {
    const days = [];   // od najnowszego
    const req = idx.openKeyCursor(null, 'prevunique');
    req.onsuccess = () => {
      const c = req.result;
      if (c) {
        days.push(c.key);
        c.continue();
      } else resolve(days);
    };
    req.onerror = () => reject(req.error);
  });
}

// usuwa raporty o podanych kluczach (zjazd razem z jego skokami i wywrotkami)
export async function deleteReports(keys) {
  if (!keys.length) return;
  const d = await db();
  const tx = d.transaction('reports', 'readwrite');
  const s = tx.objectStore('reports');
  for (const k of keys) s.delete(k);
  await done(tx);
}
export async function addGps(points) {
  if (!points.length) return;
  const d = await db();
  const tx = d.transaction('gps', 'readwrite');
  const s = tx.objectStore('gps');
  for (const p of points) s.put(p);
  await done(tx);
}

export async function gpsRange(t0, t1) {
  const d = await db();
  const tx = d.transaction('gps');
  return all(tx.objectStore('gps').getAll(IDBKeyRange.bound(t0, t1)));
}

export async function gpsOfDay(day) {
  const [y, m, dd] = day.split('-').map(Number);
  const t0 = new Date(y, m - 1, dd).getTime();
  return gpsRange(t0, t0 + 86400000 - 1);
}

// ---------- ustawienia ----------
const PREFIX = 'snow.';
export function getSetting(name, def) {
  try {
    const v = localStorage.getItem(PREFIX + name);
    return v == null ? def : JSON.parse(v);
  } catch (e) {
    return def;
  }
}

export function setSetting(name, value) {
  try {
    localStorage.setItem(PREFIX + name, JSON.stringify(value));
  } catch (e) { /* pełna pamięć - trudno */ }
}

// ---------- góry (teren jako JSON z base64, obiekty, stan synchronizacji z GitHubem) ----------
export async function putMountain(rec) {
  const d = await db();
  const tx = d.transaction('gory', 'readwrite');
  tx.objectStore('gory').put(rec);
  await done(tx);
  return rec;
}

export async function getMountain(id) {
  const d = await db();
  return all(d.transaction('gory').objectStore('gory').get(id));
}

export async function allMountains() {
  const d = await db();
  return all(d.transaction('gory').objectStore('gory').getAll());
}

export async function deleteMountain(id) {
  const d = await db();
  const tx = d.transaction('gory', 'readwrite');
  tx.objectStore('gory').delete(id);
  await done(tx);
}
