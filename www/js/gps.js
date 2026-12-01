// Ślad GPS z telefonu przez cały dzień, także z wygaszonym ekranem.
// Android pozwala na to tylko z usługą w tle, która pokazuje stałe powiadomienie.
import { addGps } from './store.js';

const native = () => window.SnowNative;

export class GpsLogger {
  constructor({ onPoint, onLog, onFlush }) {
    this.onPoint = onPoint || (() => {});
    this.onFlush = onFlush || (() => {});
    this.onLog = onLog || (() => {});
    this.id = null;
    this.buf = [];
    this.last = null;
    this.timer = null;
  }

  get running() {
    return this.id != null;
  }

  async start() {
    const n = native();
    if (!n || !n.BackgroundGeolocation || this.id != null) return false;
    try {
      this.id = await n.BackgroundGeolocation.addWatcher({
        backgroundTitle: 'Snow nagrywa dzień',
        backgroundMessage: 'Zapisuję trasę na stoku. Wyłączysz w apce: Ustawienia → Trasa GPS.',
        requestPermissions: true,
        stale: false,
        distanceFilter: 0,
      }, (loc, err) => {
        if (err) {
          this.onLog('GPS: ' + (err.message || err.code || err));
          if (err.code === 'NOT_AUTHORIZED') this.onLog('GPS: brak zgody na lokalizację');
          return;
        }
        if (!loc) return;
        const p = {
          t: loc.time || Date.now(),
          lat: loc.latitude,
          lon: loc.longitude,
          alt: loc.altitude,
          spd: loc.speed,
          acc: loc.accuracy,
        };
        this.last = p;
        this.buf.push(p);
        this.onPoint(p);
      });
      this.timer = setInterval(() => this.flush(), 10000);
      this.onLog('GPS: start');
      return true;
    } catch (e) {
      this.onLog('GPS nie ruszył: ' + (e.message || e));
      this.id = null;
      return false;
    }
  }

  async flush() {
    if (!this.buf.length) return;
    const pts = this.buf;
    this.buf = [];
    try {
      await addGps(pts);
      this.onFlush(pts);
    } catch (e) {
      this.onLog('GPS zapis: ' + (e.message || e));
    }
  }

  async stop() {
    const n = native();
    clearInterval(this.timer);
    await this.flush();
    if (this.id != null && n) {
      try { await n.BackgroundGeolocation.removeWatcher({ id: this.id }); } catch (e) { /* */ }
    }
    this.id = null;
    this.onLog('GPS: stop');
  }

  // aktualna prędkość [km/h] albo null, jeśli ostatni punkt jest stary
  speedKmh() {
    const p = this.last;
    if (!p || Date.now() - p.t > 5000 || p.spd == null) return null;
    return p.spd * 3.6;
  }
}
